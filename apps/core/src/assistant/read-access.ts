import { isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, membership } from '../security/identity.ts'
import { engineFor } from '../agents/aibo.ts'
import { modelName } from '../agents/choice.ts'
import { connection } from '../agents/connection.ts'
import { scrub } from '../secrets.ts'
import { preferencePath, profileDevice, readPreference, replacePreference } from './preferences.ts'
import { seat, type Emit } from './progress.ts'

const category = z.enum(['channel', 'file', 'calendar'])
export type Category = z.infer<typeof category>
const policy = z.enum(['ask', 'allow', 'deny'])
const update = z.strictObject({ binding: z.hash('sha256'), category, policy })
const decision = z.strictObject({ decision: z.enum(['once', 'skip', 'allow', 'deny']) })
const settings = z.strictObject({
  scope: z.hash('sha256'),
  revision: z.uuid(),
  controls: z.strictObject({ channel: policy, file: policy, calendar: policy })
})
type Controls = z.output<typeof settings>['controls']
const defaults = (): Controls => ({ channel: 'ask', file: 'ask', calendar: 'ask' })
const endpoint = '/api/workspaces/:workspaceId/assistant/read-access'
export type ReadFrame = {
  type: 'read-access'
  id: string
  category: Category
  provider: string
  subject: string
}
/** Something that is read only with the person's word. */
export type Closed = {
  id: string
  name: string
  /** What of it goes to the model, where the name alone does not say. */
  what?: string
  /** The room it was said in. Whoever is in there knows it already. */
  room?: string
  /** The model has not got it yet, but everybody in the project can see it. */
  shared?: boolean
}
export type ReadSession = {
  /** A yes for once holds for what is named here, as long as the request lasts. */
  permit: (scope: Category, things: Closed[]) => Promise<boolean>
  /** The person said no for good. Then the app doesn't open one to pass it on either. */
  barred: (scope: Category) => Promise<boolean>
  valid: () => Promise<boolean>
  destination: () => Promise<string | undefined>
  /** The same, called off by this signal as well. */
  until: (signal: AbortSignal) => ReadSession
}
/** What a question ends with. */
type Choice = 'once' | 'allow' | false
type Ticket = {
  owner: string
  /** Who asked. What is said for good goes into their settings, whichever device says it. */
  by: Actor
  /** Those settings. */
  settings: string
  category: Category
  /** The model the question named. A yes holds for that one only. */
  model: string
  finish: (choice: Choice) => void
}

type Target = { provider: string | null; key: string }
const modelKey = (p: { agent: string; model: string; host: string }) =>
  digest(JSON.stringify([p.host, p.agent, p.model]))
// Like every other question it is for the person: on their own PC it can be answered on the phone.
const principal = (a: Actor) => digest(JSON.stringify([a.workspaceId, a.user.id, seat(a)]))
const display = (name: string) =>
  scrub(name)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .slice(0, 180)

// Only a matching adapter can receive a grant. Never expose endpoint paths,
// access keys, workspace identifiers or the raw prompt in a consent event.
export function installReadAccess(ctx: Context, withdrawn: () => void) {
  const remote = connection()
  const waiting = new Map<string, Ticket>()
  ctx.app.addHook('onClose', async () => {
    for (const pending of waiting.values()) pending.finish(false)
  })
  async function target(a: Actor): Promise<Target> {
    if (remote?.url)
      return {
        // A normalized numeric host is already structured. Treating its digits as
        // a potential verification code would conceal the actual data recipient.
        provider:
          (isIP(remote.url.hostname.replace(/^\[|\]$/g, ''))
            ? remote.url.host
            : display(remote.url.host)) +
          ' · ' +
          display(remote.model || tr('Default model')),
        key: digest(JSON.stringify([remote.url.href, remote.model]))
      }
    const pc = await engineFor(ctx, a)
    if (!pc) return { provider: null, key: '' }
    const { agent, model, host } = pc
    const parts = [agent === 'agy' ? 'AGY' : 'Codex', modelName(model) || tr('Default model')]
    if (host !== 'local') parts.push(host.replace(/^wsl:(.*)/, '$1 (WSL)'))
    return { provider: display(parts.join(' · ')), key: modelKey(pc) }
  }
  async function state(
    a: Actor,
    change?: { category: Category; policy: z.output<typeof policy> } & (
      { binding: string } | { model: string }
    )
  ) {
    if (a.role === 'guest') fail(403, 'forbidden')
    const { provider, key } = await target(a)
    const scope = digest(JSON.stringify([a.workspaceId, a.user.id, await profileDevice(ctx, a), key]))
    return ctx.db.transaction(async (tx) => {
      if (change && tx.dialect === 'pg')
        await tx.one(
          sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId} AND user_id=${a.user.id} FOR UPDATE`
        )
      await membership(tx, a, a.workspaceId, true)
      const path = await preferencePath(ctx, 'read-access', scope)
      const current = await readPreference(path, scope, settings)
      const controls = current?.controls ?? defaults()
      let binding = digest(scope + '/' + (current?.revision ?? 'empty'))
      if (change) {
        // The settings screen changes what it showed. An answer to a question only has to be about
        // the model the question named: other answers may have been saved meanwhile.
        const stale = 'binding' in change ? change.binding !== binding : change.model !== key
        if (!provider || stale) fail(409, 'settings_changed')
        controls[change.category] = change.policy
        const revision = randomUUID()
        await replacePreference(path, { scope, revision, controls })
        binding = digest(scope + '/' + revision)
      }
      return { provider, binding, controls, key, scope }
    })
  }
  /** A choice for good answers the other questions of this kind as well. */
  function settle(settings: string, category: Category, allowed: boolean) {
    for (const ticket of waiting.values())
      if (ticket.settings === settings && ticket.category === category) ticket.finish(allowed && 'allow')
  }
  const params = z.object({ workspaceId: Id })
  ctx.app.route({
    method: ['GET', 'PUT'],
    url: endpoint,
    async handler(req, reply) {
      reply.header('Cache-Control', 'no-store')
      const { workspaceId } = params.parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      const changed = req.method === 'PUT' ? update.parse(req.body) : undefined
      const { provider, binding, controls, scope } = await state(a, changed)
      if (changed && changed.policy !== 'ask')
        settle(scope, changed.category, changed.policy === 'allow')
      if (changed && changed.policy !== 'allow') withdrawn()
      return { provider, binding, controls }
    }
  })
  ctx.app.post(endpoint + '/:id', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { workspaceId, id } = params.extend({ id: z.uuid() }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    const input = decision.parse(req.body)
    const ticket = waiting.get(id)
    if (!ticket || ticket.owner !== principal(a)) return fail(404, 'unknown_request')
    waiting.delete(id)
    try {
      if (input.decision === 'skip') {
        ticket.finish(false)
        return { ok: true }
      }
      const { by, category, model } = ticket
      if (input.decision === 'once') {
        if ((await state(by)).key !== model) fail(409, 'settings_changed')
        ticket.finish('once')
      } else {
        await state(by, { category, policy: input.decision, model })
        const allowed = input.decision === 'allow'
        ticket.finish(allowed && 'allow')
        settle(ticket.settings, category, allowed)
        if (!allowed) withdrawn()
      }
      return { ok: true }
    } catch (error) {
      ticket.finish(false)
      throw error
    }
  })

  // Decisions belong to the originating request. The agent never sees the
  // ticket id and cannot grant itself access via a tool call or its history.
  function turn(a: Actor, signal: AbortSignal, emit?: Emit): ReadSession {
    const always = new Set<Category>()
    const once = new Map<Category, Set<string>>()
    let destination: string | undefined
    /** Questions of this request that are open, so that one thing is asked about once. */
    const asking = new Map<string, Promise<Choice>>()
    const given = () => always.size + once.size > 0
    const at = (signal: AbortSignal): ReadSession => ({
      permit: (kind, things) => permit(signal, kind, things),
      barred: async (kind) => (await state(a)).controls[kind] === 'deny',
      valid: () => valid(signal),
      destination: async () => (given() ? destination : undefined),
      until: at
    })
    async function valid(signal: AbortSignal) {
      if (signal.aborted) return false
      if (!given()) return true
      const { provider, key, controls } = await state(a)
      return (
        !!provider &&
        key === destination &&
        [...always].every((kind) => controls[kind] === 'allow') &&
        [...once.keys()].every((kind) => controls[kind] !== 'deny')
      )
    }
    async function permit(signal: AbortSignal, kind: Category, things: Closed[]) {
      signal.throwIfAborted()
      if (!things.length) return false
      const agreed = once.get(kind) ?? new Set<string>()
      const open = things.filter(({ id, room }) => !agreed.has(id) && !agreed.has(room ?? id))
      if (always.has(kind) || !open.length) return valid(signal)
      const { provider, controls, key, scope } = await state(a)
      if (!provider || controls[kind] === 'deny' || (destination && destination !== key)) return false
      destination = key
      if (controls[kind] === 'allow') {
        always.add(kind)
        return true
      }
      const what = JSON.stringify([kind, open.map((thing) => thing.id).sort()])
      let question = asking.get(what)
      if (!question) {
        // One person's open questions must not use up the room for everybody's.
        const waits = [...waiting.values()].filter((ticket) => ticket.owner === principal(a))
        if (!emit || waits.length >= 100) return false
        signal.throwIfAborted()
        const id = randomUUID()
        question = new Promise<Choice>((resolve) => {
          const abort = () => finish(false)
          function finish(choice: Choice) {
            waiting.delete(id)
            asking.delete(what)
            signal.removeEventListener('abort', abort)
            emit?.({ type: 'answered', id })
            resolve(choice)
          }
          signal.addEventListener('abort', abort, { once: true })
          const owner = principal(a)
          waiting.set(id, { owner, by: a, settings: scope, category: kind, model: key, finish })
          emit({
            type: 'read-access',
            id,
            category: kind,
            subject: display([...new Set(open.map(({ name, what }) => what ?? name))].join(', ')),
            provider
          })
        })
        asking.set(what, question)
      }
      const choice = await question
      if (!choice) return false
      if (choice === 'allow') always.add(kind)
      else once.set(kind, new Set([...agreed, ...open.map((thing) => thing.id)]))
      return valid(signal)
    }
    return at(signal)
  }
  return turn
}

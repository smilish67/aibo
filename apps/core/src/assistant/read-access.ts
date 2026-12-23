import { isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, membership } from '../security/identity.ts'
import { localProvider } from '../desktop/index.ts'
import { connection, scrub, modelKey } from './model.ts'
import { preferencePath, profileDevice, readPreference, replacePreference } from './preferences.ts'
import type { Emit } from './progress.ts'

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
const subjects = {
  channel: '요청하신 비공개 채널이나 스레드에서 필요한 메시지',
  file: '요청하신 개인 자료의 본문 또는 Drive 파일 정보',
  calendar: '요청한 기간의 일정 제목과 시간'
}
export type ReadFrame = {
  type: 'read-access'
  id: string
  category: Category
  provider: string
  subject: string
  expiresAt: string
}
export type ReadSession = {
  /** `additional` asks once more, whatever was allowed. `about` only says what it is about. */
  permit: (scope: Category, additional?: string, about?: string) => Promise<boolean>
  enabled: () => Promise<boolean>
  valid: () => Promise<boolean>
  destination: () => Promise<string | undefined>
}
type Ticket = {
  owner: string
  category: Category
  binding: string
  expires: number
  finish: (allowed: boolean, binding?: string) => void
}

type Target = { provider: string | null; key: string }
const principal = (a: Actor) => digest(JSON.stringify([a.workspaceId, a.user.id, a.deviceId]))
const display = (name: string) =>
  scrub(name)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .slice(0, 180)

// Only a matching adapter can receive a grant. Never expose endpoint paths,
// access keys, workspace identifiers or the raw prompt in a consent event.
export function installReadAccess(ctx: Context) {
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
          display(remote.model || '기본 모델'),
        key: digest(JSON.stringify([remote.url.href, remote.model]))
      }
    if (remote) {
      const pc = await localProvider(ctx, a)
      if (pc)
        return {
          provider: display(
            [pc.agent === 'agy' ? 'AGY' : 'Codex', pc.model || '기본 모델', pc.host].join(' · ')
          ),
          key: modelKey(pc)
        }
    }
    return { provider: null, key: '' }
  }
  async function state(a: Actor, change?: z.output<typeof update>) {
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
        if (!provider || change.binding !== binding) fail(409, 'settings_changed')
        controls[change.category] = change.policy
        const revision = randomUUID()
        await replacePreference(path, { scope, revision, controls })
        binding = digest(scope + '/' + revision)
      }
      return { provider, binding, controls, key }
    })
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
      const { provider, binding, controls } = await state(a, changed)
      if (changed)
        for (const ticket of waiting.values()) {
          if (ticket.owner === principal(a) && ticket.category === changed.category) ticket.finish(false)
        }
      return { provider, binding, controls }
    }
  })
  ctx.app.post(endpoint + '/:id', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { workspaceId, id } = params.extend({ id: z.uuid() }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    const input = decision.parse(req.body)
    const ticket = waiting.get(id)
    if (!ticket || ticket.owner !== principal(a) || ticket.expires <= Date.now())
      return fail(404, 'unknown_request')
    waiting.delete(id)
    try {
      if (input.decision === 'skip') {
        ticket.finish(false)
        return { ok: true }
      }
      const record = await state(
        a,
        input.decision === 'once'
          ? undefined
          : {
              binding: ticket.binding,
              category: ticket.category,
              policy: input.decision
            }
      )
      if (input.decision === 'once' && record.binding !== ticket.binding) fail(409, 'settings_changed')
      ticket.finish(input.decision !== 'deny', record.binding)
      return { ok: true }
    } catch (error) {
      ticket.finish(false)
      throw error
    }
  })

  // Decisions belong to the originating request. The agent never sees the
  // ticket id and cannot grant itself access via a tool call or its history.
  function turn(a: Actor, signal: AbortSignal, emit?: Emit): ReadSession {
    const allowed = new Map<Category, 'once' | 'allow'>()
    let destination: string | undefined
    async function valid() {
      if (signal.aborted) return false
      if (!allowed.size) return true
      const s = await state(a)
      return (
        !!s.provider &&
        s.key === destination &&
        Array.from(allowed).every(
          ([kind, choice]) =>
            s.controls[kind] === 'allow' || (choice === 'once' && s.controls[kind] === 'ask')
        )
      )
    }
    async function permit(kind: Category, additional?: string, about?: string) {
      signal.throwIfAborted()
      if (!additional && allowed.has(kind)) return valid()
      const record = await state(a)
      const { binding, provider, controls, key } = record
      if (!provider || controls[kind] === 'deny' || (destination && destination !== key)) return false
      destination = key
      if (!additional && controls[kind] === 'allow') {
        allowed.set(kind, 'allow')
        return true
      }
      if (!emit || waiting.size >= 100) return false
      signal.throwIfAborted()
      const id = randomUUID()
      const expires = Date.now() + 90000
      const choice = await new Promise<'once' | 'allow' | false>((resolve) => {
        const abort = () => finish(false)
        const timer = setTimeout(abort, expires - Date.now())
        timer.unref()
        function finish(ok: boolean, next?: string) {
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          waiting.delete(id)
          resolve(ok ? (binding === next ? 'once' : 'allow') : false)
        }
        signal.addEventListener('abort', abort, { once: true })
        waiting.set(id, { owner: principal(a), binding, category: kind, expires, finish })
        emit({
          type: 'read-access',
          id,
          category: kind,
          subject: additional ?? (about ? display(about) : subjects[kind]),
          provider,
          expiresAt: new Date(expires).toISOString()
        })
      })
      if (!choice) return false
      allowed.set(kind, controls[kind] === 'allow' ? 'allow' : choice)
      return valid()
    }
    return {
      permit,
      valid,
      enabled: async () => !!(await target(a)).provider,
      destination: async () => (allowed.size ? destination : undefined)
    }
  }
  return Object.assign(turn, { settings: (actor: Actor) => state(actor) })
}

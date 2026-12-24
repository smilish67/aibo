import { randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { z } from 'zod'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { AssistantLink, Id, type InstructionResult } from '@aibo/protocol'
import { language, type Language } from '@aibo/words'
import { access, projectRoot } from '../desk/access.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { embedded } from '../desktop/host.ts'
import { inLanguage } from '../language.ts'
import { digest } from '../security/identity.ts'
import { limit, type Line } from './speech.ts'

/** On someone's own PC there is one Aibo for the PC and for the phone. On a server, one a login. */
export const seat = (a: Actor) => (embedded() ? 'pc' : a.deviceId)
export const conversationKey = (a: Actor, p: string) =>
  digest(JSON.stringify([a.workspaceId, a.user.id, seat(a), p, a.areaId ?? 'main']))
export type Progress =
  | import('./read-access.ts').ReadFrame
  | import('./asks.ts').AskFrame
  | { type: 'answered'; id: string }
  | import('./works.ts').WorkFrame
  | {
      type: 'speak'
      speechId: string
      text: string
      original?: string
      /** To be read and not said aloud, because its moment is over or the voice speaks another language. */
      quiet?: true
    }
  /** `made` came out of Aibo's work. Without it the person asked to see it, or with `awaited` asked to
   * see it as soon as it is there. */
  | { type: 'show'; link: AssistantLink; made?: true; awaited?: true }
  | { type: 'release' }
  | {
      type: 'tab'
      tabId: string
      title?: string
      startShell?: true
      session?: true
      made?: true
      awaited?: true
    }
  /** A tab that came or moved on in the background. The person stays where they are. */
  | { type: 'tab'; tabId: string; quiet: true; url: string; title: string }
  /** One Aibo only read, and nobody looked at. */
  | { type: 'tab'; tabId: string; quiet: true; closed: true }
  /** Aibo has a page or another program in hand. `/companion/sight` shows how it looks. */
  | { type: 'hand'; on: true; title: string; tabId?: string }
  | { type: 'hand'; on: false }
  /** Something was changed and can go back. The same id again replaces what was said before. */
  | { type: 'undo'; id: string; text: string }
export type Emit = (e: Progress) => void
const origin = '/api/workspaces/:workspaceId'
const receipt = z.strictObject({
  state: z.enum(['ended', 'interrupted', 'unavailable']),
  playedMs: z.number().int().min(0).max(3600000),
  durationMs: z.number().int().nonnegative().max(3600000).optional(),
  heardCharacters: z.number().int().min(0).max(350).optional()
})
type Heard = { state: string; playedMs: number; durationMs?: number; heardPrefixEstimate?: string }
type Ticket = { scope: string; text: string; expires: number }
export function feedback(ctx: Context) {
  const issued = new Map<string, Ticket>()
  const pending = new Map<string, Heard[]>()
  const expires = 180000
  const tidy = setInterval(() => {
    for (const [key, ticket] of issued) if (ticket.expires < Date.now()) issued.delete(key)
  }, 30000)
  tidy.unref()
  ctx.app.addHook('onClose', async () => {
    clearInterval(tidy)
    issued.clear()
    pending.clear()
  })
  function speak(scope: string, line: Line, emit?: Emit, quiet = false) {
    if (!emit) return
    const text = line.text.slice(0, limit)
    const original = line.original?.slice(0, limit)
    const speechId = randomUUID()
    if (issued.size >= 400) issued.delete(issued.keys().next().value!)
    issued.set(speechId, {
      scope,
      text: original ?? text,
      expires: Date.now() + expires
    })
    emit({
      type: 'speak',
      speechId,
      text,
      ...(original ? { original } : {}),
      ...(quiet ? { quiet } : {})
    })
  }
  /** What the app says in Aibo's place. `words` says it in the language it is called in. */
  function tell(scope: string, voice: Language, words: () => string, emit?: Emit) {
    const original = voice === language() ? undefined : inLanguage(voice, words)
    speak(scope, { text: words(), original }, emit)
  }
  function take(scope: string) {
    const rows = pending.get(scope)
    pending.delete(scope)
    return rows ?? []
  }
  function clear(scope: string) {
    pending.delete(scope)
    for (const [id, ticket] of issued) if (ticket.scope === scope) issued.delete(id)
  }
  for (const base of [origin, projectRoot]) {
    ctx.app.post(base + '/playback/:speechId', async (req, reply) => {
      const { workspaceId, speechId } = z
        .object({ workspaceId: Id, speechId: z.uuid() })
        .parse(req.params)
      const { actor, projectId } =
        base === origin
          ? { actor: await ctx.security.actor(req, workspaceId, true), projectId: '' }
          : await access(ctx, req)
      const scope = conversationKey(actor, projectId)
      const ticket = issued.get(speechId)
      if (actor.role === 'guest' || !ticket || ticket.scope !== scope || ticket.expires < Date.now())
        fail(404, 'unknown_playback')
      const { state, playedMs, durationMs, heardCharacters } = receipt.parse(req.body)
      issued.delete(speechId)
      if (state !== 'ended') {
        const items = pending.get(scope) ?? []
        // Trust only the position. Never pass client-supplied prose to the model.
        const heardPrefixEstimate =
          state === 'interrupted' && ticket.text.length > 0 && heardCharacters !== undefined
            ? Array.from(ticket.text).slice(0, heardCharacters).join('')
            : undefined
        items.push({ state, playedMs, durationMs, heardPrefixEstimate })
        if (pending.size >= 200) pending.delete(pending.keys().next().value!)
        pending.set(scope, items.slice(-6))
      }
      return reply.code(204).send()
    })
  }
  return { speak, tell, take, clear }
}
export type Feedback = ReturnType<typeof feedback>

// Existing clients receive the single JSON receipt. A foreground desktop can
// opt into the same authenticated response as newline-delimited progress.
// Do not re-run work on disconnect. The ordinary turn id still deduplicates retries.
export async function respond(
  req: FastifyRequest,
  reply: FastifyReply,
  run: (emit?: Emit) => Promise<InstructionResult>
) {
  if (req.headers.accept !== 'application/x-ndjson') return run()
  const stream = new PassThrough()
  const send = (e: object) => {
    if (!stream.destroyed && !stream.writableEnded) stream.write(JSON.stringify(e) + '\n')
  }
  reply
    .type('application/x-ndjson')
    .header('cache-control', 'no-store')
    .header('x-accel-buffering', 'no')
  void run((e) => {
    if (e.type === 'show') AssistantLink.parse(e.link)
    send(e)
  })
    .then(
      (result) => send({ type: 'result', result }),
      (err) => {
        const status = typeof err?.statusCode === 'number' ? err.statusCode : 500
        send({
          type: 'error',
          status,
          code: status < 500 && typeof err?.code === 'string' ? err.code : 'request_failed'
        })
      }
    )
    .finally(() => stream.end())
  return reply.send(stream)
}

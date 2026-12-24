import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { fail, type Actor, type Context } from '../contract.ts'
import { seat, type Emit } from './progress.ts'

export type AskFrame = {
  type: 'ask'
  id: string
  kind: 'permission' | 'question'
  title: string
  detail?: string
  /** The detail is a command, not words. */
  code?: true
  /** The detail is what others would read. */
  quote?: true
  /** The person does something themself on what Aibo has in hand, and says when they are done. */
  self?: true
  options: { id: string; label: string }[]
}
type Ticket = {
  owner: string
  kind: AskFrame['kind']
  options: Set<string>
  finish: (answer: string | null) => void
}
const owner = (a: Actor) => JSON.stringify([a.workspaceId, a.user.id, seat(a)])

// Only a click by the person who made the request can answer, on their PC or their phone. The
// agent sees the outcome and never the ticket, so nothing it reads can say yes for them.
export function installAsks(ctx: Context) {
  const waiting = new Map<string, Ticket>()
  ctx.app.addHook('onClose', async () => {
    for (const ticket of waiting.values()) ticket.finish(null)
  })
  ctx.app.post('/api/workspaces/:workspaceId/assistant/asks/:id', async (req, reply) => {
    const { workspaceId, id } = z.object({ workspaceId: Id, id: z.uuid() }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    const { answer } = z.strictObject({ answer: z.string().trim().min(1).max(500) }).parse(req.body)
    const ticket = waiting.get(id)
    if (!ticket || ticket.owner !== owner(a)) fail(404, 'unknown_request')
    ticket.finish(answer)
    return reply.code(204).send()
  })
  function ask(
    a: Actor,
    frame: Omit<AskFrame, 'type' | 'id'>,
    emit: Emit | undefined,
    signal: AbortSignal
  ) {
    return new Promise<string | null>((resolve) => {
      // One person's open questions must not use up the room for everybody's.
      const open = [...waiting.values()].filter((ticket) => ticket.owner === owner(a))
      if (!emit || signal.aborted || open.length >= 50) return resolve(null)
      const id = randomUUID()
      const cancel = () => finish(null)
      function finish(answer: string | null) {
        if (!waiting.delete(id)) return
        signal.removeEventListener('abort', cancel)
        // Whoever else shows the question can put it away.
        emit?.({ type: 'answered', id })
        resolve(answer)
      }
      signal.addEventListener('abort', cancel, { once: true })
      const options = new Set(frame.options.map((o) => o.id))
      waiting.set(id, { owner: owner(a), kind: frame.kind, options, finish })
      emit({ type: 'ask', id, ...frame })
    })
  }
  /** What the person says in the talk answers a question just as well. A permission takes a click. */
  function said(a: Actor, id: string, words: string) {
    const ticket = waiting.get(id)
    if (ticket?.kind !== 'question' || ticket.owner !== owner(a)) return false
    ticket.finish(words.trim().slice(0, 500))
    return true
  }
  return { ask, said }
}
type Asks = ReturnType<typeof installAsks>
export type Ask = Asks['ask']
export type Said = Asks['said']

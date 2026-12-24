import type { AskFrame } from '../assistant/asks.ts'
import type { ReadFrame } from '../assistant/read-access.ts'
import type { Actor, Context } from '../contract.ts'

// Somebody calls Aibo in a message. Everybody who reads along sees that it is at it. What it asks,
// how far it is, and the way back afterwards are for the one who called.

/** What only the one who called sees, and only where they can answer it. */
export type Own = { step?: string; question?: AskFrame | ReadFrame }
export type Call = {
  userId: string
  /** The project it was called in, if any. */
  p: string
  own: (viewer: Actor) => Own
  /** The one who called has had enough. */
  stop: () => void
  /** The message is gone, or says something else now. Nothing is answered to it any more. */
  drop: () => void
}
type Undo = { id: string; text: string }
type Calls = {
  /** By the message that calls. */
  running: Map<string, Call>
  /** What came of a call and can still be taken back, by the message that called. */
  undos: Map<string, (viewer: Actor) => Undo | undefined>
}
const installed = new WeakMap<Context, Calls>()

export function calls(ctx: Context): Calls {
  const known: Calls = installed.get(ctx) ?? { running: new Map(), undos: new Map() }
  installed.set(ctx, known)
  return known
}

/** The same messages, with what is going on below them as far as this reader may see it. */
export function withCalls<T extends { id: string; authorType: string; clientMsgId?: string | null }>(
  ctx: Context,
  viewer: Actor,
  rows: T[]
): (T & { answering?: { mine?: true } & Own; undo?: Undo })[] {
  const { running, undos } = calls(ctx)
  return rows.map((row) => {
    const call = running.get(row.id)
    // An answer of Aibo carries the id of the message it answers.
    const undo =
      row.authorType === 'aibo' && row.clientMsgId ? undos.get(row.clientMsgId)?.(viewer) : undefined
    if (!call && !undo) return row
    const mine = call?.userId === viewer.user.id
    return {
      ...row,
      ...(call ? { answering: mine ? { mine, ...call.own(viewer) } : {} } : {}),
      ...(undo ? { undo } : {})
    }
  })
}

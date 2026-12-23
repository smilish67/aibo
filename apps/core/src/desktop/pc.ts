import type { Context } from '../contract.ts'

// Terminals, the pages of the browser and the other programs of this PC belong to the process that
// has the windows. Core asks for them over one private channel, and hears of them there.
type Reply = { reply: number; value?: unknown; error?: string; detail?: string }
type Heard = Record<string, unknown>
type Native = {
  send(message: object): void
  receive(message: Heard): void | Promise<void>
  /** Windows lets it into the windows of other programs. */
  programs?: boolean
}
/** The other side could not do it. `message` is its reason in one word. */
export class PcError extends Error {
  readonly detail?: string
  constructor(reason: string, detail?: string) {
    super(reason)
    this.detail = detail
  }
}

function open(native: Native) {
  let asked = 0
  const waiting = new Map<number, (reply: Omit<Reply, 'reply'>) => void>()
  const listeners: ((message: Heard) => unknown)[] = []
  native.receive = async (message) => {
    if (typeof message.reply === 'number') return waiting.get(message.reply)?.(message as Reply)
    for (const listener of listeners) await listener(message)
  }
  return {
    programs: !!native.programs,
    send: (message: object) => native.send(message),
    on: (listener: (message: Heard) => unknown) => void listeners.push(listener),
    ask<T = unknown>(op: string, message: object = {}, ms = 8000) {
      const id = ++asked
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => answered({ error: 'unavailable' }), ms)
        function answered({ value, error, detail }: Omit<Reply, 'reply'>) {
          clearTimeout(timer)
          waiting.delete(id)
          if (error === undefined) resolve(value as T)
          else reject(new PcError(error, detail))
        }
        waiting.set(id, answered)
        native.send({ ask: id, op, ...message })
      })
    }
  }
}
export type Pc = ReturnType<typeof open>
const channels = new WeakMap<Context['app'], Pc>()
/** Absent outside the PC app. */
export function pcOf({ app }: Context): Pc | undefined {
  if (!app.hasDecorator('pcTerminals')) return
  let pc = channels.get(app)
  if (!pc) channels.set(app, (pc = open(app.getDecorator<Native>('pcTerminals'))))
  return pc
}

import { fail } from '../contract.ts'

export type TurnControl = {
  signal: AbortSignal
  overlapping: boolean
  /** The person has pressed stop since they asked. */
  stopped: () => boolean
  current: () => boolean
}

type Turn = { controller: AbortController; stopped?: true }
type Queue = {
  foreground: number
  waiting: Array<() => void>
  turns: Set<Turn>
  latest?: Turn
}

export function conversationTurns() {
  const queues = new Map<string, Queue>()
  let closed = false
  function clear(scope: string) {
    const queue = queues.get(scope)
    if (!queue) return
    queues.delete(scope)
    for (const { controller } of queue.turns) controller.abort()
    for (const wake of queue.waiting.splice(0)) wake()
  }
  /** One that has not begun yet begins all the same, so that it can say that it was stopped. */
  function stop(scope: string) {
    for (const turn of queues.get(scope)?.turns ?? []) turn.stopped = true
  }
  async function run<T>(scope: string, work: (turn: TurnControl) => Promise<T>) {
    if (closed) fail(503, 'assistant_closed')
    const queue: Queue = queues.get(scope) ?? { foreground: 0, waiting: [], turns: new Set() }
    if (queue.waiting.length >= 8) fail(429, 'conversation_busy')
    queues.set(scope, queue)
    const turn: Turn = { controller: new AbortController() }
    const { signal } = turn.controller
    const overlapping = queue.foreground > 0
    queue.latest = turn
    queue.turns.add(turn)
    // Transfer the slot directly to the oldest waiter.
    function release() {
      if (signal.aborted) return
      const next = queue.waiting.shift()
      if (next) next()
      else queue.foreground--
    }
    try {
      await new Promise<void>((wake) => {
        if (queue.foreground === 2) queue.waiting.push(wake)
        else {
          queue.foreground++
          wake()
        }
      })
      signal.throwIfAborted()
      const control = {
        signal,
        overlapping,
        stopped: () => !!turn.stopped,
        current: () => queue.latest === turn && !signal.aborted
      }
      const result = await work(control)
      signal.throwIfAborted()
      return result
    } finally {
      release()
      queue.turns.delete(turn)
      if (!queue.turns.size && queues.get(scope) === queue) queues.delete(scope)
    }
  }
  function close() {
    closed = true
    for (const key of queues.keys()) clear(key)
  }
  return { run, clear, stop, close }
}

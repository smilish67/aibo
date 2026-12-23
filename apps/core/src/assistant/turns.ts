import { fail } from '../contract.ts'

export type TurnControl = {
  signal: AbortSignal
  overlapping: boolean
  release: () => void
  current: () => boolean
}

// The planner receives this same signal even if provider setup and tool
// preparation finish out of order. Its arrival order is not the user's order.
const controls = new WeakMap<AbortSignal, TurnControl>()
export const turnFor = (signal?: AbortSignal) => signal && controls.get(signal)

type Queue = {
  foreground: number
  waiting: Array<() => void>
  running: Set<AbortController>
  latest?: AbortController
}

export function conversationTurns() {
  const queues = new Map<string, Queue>()
  let closed = false
  function clear(scope: string) {
    const queue = queues.get(scope)
    if (!queue) return
    queues.delete(scope)
    for (const controller of queue.running) controller.abort()
    for (const wake of queue.waiting.splice(0)) wake()
  }
  async function run<T>(scope: string, work: (turn: TurnControl) => Promise<T>) {
    if (closed) fail(503, 'assistant_closed')
    const queue: Queue = queues.get(scope) ?? { foreground: 0, waiting: [], running: new Set() }
    if (queue.waiting.length >= 8) fail(429, 'conversation_busy')
    queues.set(scope, queue)
    const controller = new AbortController()
    const { signal } = controller
    const overlapping = queue.foreground > 0
    queue.latest = controller
    queue.running.add(controller)
    // Transfer the slot directly to the oldest waiter. A delegated review
    // remains cancellable but can release its slot before the work finishes.
    let released = false
    function release() {
      if (released || signal.aborted) return
      released = true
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
        release,
        current: () => queue.latest === controller && !signal.aborted
      }
      controls.set(signal, control)
      const result = await work(control)
      signal.throwIfAborted()
      return result
    } finally {
      release()
      controls.delete(signal)
      queue.running.delete(controller)
      if (!queue.running.size && queues.get(scope) === queue) queues.delete(scope)
    }
  }
  function close() {
    closed = true
    for (const key of queues.keys()) clear(key)
  }
  return { run, clear, close }
}

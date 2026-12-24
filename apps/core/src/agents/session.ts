import { AgentChoice } from '@aibo/protocol'
import { agy } from './agy.ts'
import { codex } from './codex.ts'
import { endpoint } from './endpoint.ts'
import {
  UsageLimit,
  type AgentEvents,
  type AgentFile,
  type AgentKind,
  type AgentOptions,
  type AgentUsage,
  type Way
} from './way.ts'

export * from './way.ts'

// The agent that plays Aibo can be one of several. What is true of every one of them stands here:
// one conversation, one thing at a time, and how long silence is borne. How a kind of agent is
// started and spoken to is its own file next to this one.

export const ways: Record<AgentKind, Way> = { agy, codex, endpoint }

/** `unsent`: it was called off before the agent got to hear any of it. */
export type Ended = 'done' | 'cancelled' | 'unsent'
type Turn = {
  events: AgentEvents
  resolve: (reason: Ended) => void
  reject: (error: Error) => void
  running: Set<string>
  asked: Set<string>
}

const quiet = 180_000
const working = 20 * 60_000
const idle = 30 * 60_000

// One conversation, one process, one folder. The process stays open between
// turns, so the agent keeps what it saw and answers without starting again.
export function createAgentSession(options: AgentOptions) {
  const lifetime = new AbortController()
  let turn: Turn | undefined
  let timer: NodeJS.Timeout | undefined
  let started = false
  let asking = 0
  let usage: AgentUsage | undefined

  function stop(error: Error) {
    if (lifetime.signal.aborted) return
    clearTimeout(timer)
    lifetime.abort(error)
    turn?.reject(error)
    turn = undefined
  }
  const close = () => stop(Error('agent_closed'))

  // A long build is silent for minutes, a dead connection is silent forever.
  // Nothing expires while the user is deciding.
  function watch() {
    clearTimeout(timer)
    if (lifetime.signal.aborted || asking) return
    const limit = !turn ? idle : turn.running.size ? working : quiet
    timer = setTimeout(() => (turn ? stop(Error('agent_timeout')) : close()), limit)
    timer.unref()
  }
  /** Nobody can do anything with an answer once the agent is gone. */
  const gone = new Promise<never>((_, reject) =>
    lifetime.signal.addEventListener('abort', () => reject(lifetime.signal.reason as Error))
  )
  gone.catch(() => {})
  /** Somebody is asked, by the agent or by a tool the app lends it. They may take their time. */
  async function during<T>(answer: Promise<T>) {
    asking++
    watch()
    try {
      return await Promise.race([answer, gone])
    } finally {
      asking--
      watch()
    }
  }

  const connection = ways[options.agent].connect(options, {
    signal: lifetime.signal,
    alive: watch,
    stop,
    text: (chunk) => turn?.events.text(chunk),
    step(step) {
      if (!turn) return
      if (step.done) turn.running.delete(step.id)
      else turn.running.add(step.id)
      watch()
      // The gate lives in the agent's own process. If it ever stops asking,
      // do not let a second command through unnoticed.
      if (step.ran && !turn.asked.has(step.id)) return stop(Error('agent_unguarded'))
      turn.events.step(step)
    },
    async permission(step, request) {
      if (!turn) return false
      turn.asked.add(step)
      return during(turn.events.permission(request)).catch(() => false)
    },
    usage: (value) => (usage = value)
  })

  let opening: Promise<void> | undefined
  /** Starting early hides the few seconds a process needs before its first word. */
  function ready() {
    if (lifetime.signal.aborted) return Promise.reject(Error('agent_closed'))
    opening ??= (async () => {
      if (options.model && !AgentChoice.shape.model.safeParse(options.model).success)
        throw Error('unsupported_model')
      const starting = setTimeout(() => stop(Error('agent_timeout')), 45_000).unref()
      try {
        await connection.open()
      } finally {
        clearTimeout(starting)
      }
      started = true
      watch()
    })().catch((error) => {
      stop(error instanceof Error ? error : Error('agent_unavailable'))
      throw error
    })
    return opening
  }

  async function prompt(input: string, events: AgentEvents, files: AgentFile[] = []) {
    if (turn) throw Error('agent_busy')
    if (Buffer.byteLength(input) > 256 * 1024) throw Error('input_too_large')
    const result = new Promise<Ended>((resolve, reject) => {
      turn = { events, resolve, reject, running: new Set(), asked: new Set() }
    })
    const current = turn!
    void ready()
      .then(() => {
        if (turn !== current) return
        watch()
        return connection.prompt(input, files)
      })
      .then(
        (reason) => {
          if (turn !== current || !reason) return
          turn = undefined
          watch()
          current.resolve(reason)
        },
        (error) => {
          if (turn !== current) return
          turn = undefined
          current.reject(error)
        }
      )
    return result
  }

  /** The user spoke again. Stop talking, but remember everything so far. */
  function interrupt() {
    if (!turn) return
    const current = turn
    if (!started) {
      turn = undefined
      return current.resolve('unsent')
    }
    connection.cancel()
    setTimeout(() => {
      if (turn === current) stop(Error('agent_unavailable'))
    }, 8000).unref()
  }

  return {
    ready,
    prompt,
    interrupt,
    during,
    close,
    get usage() {
      return usage
    },
    get busy() {
      return !!turn
    },
    get closed() {
      return lifetime.signal.aborted
    }
  }
}
export type AgentSession = ReturnType<typeof createAgentSession>

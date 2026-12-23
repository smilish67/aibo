import { AgentChoice, type BrainChoice } from '@aibo/protocol'
import { agy } from './agy.ts'
import { codex } from './codex.ts'
import { endpoint } from './endpoint.ts'

// The agent that plays Aibo can be one of several. What is true of every one of them stands here:
// one conversation, one thing at a time, and how long silence is borne. How a kind of agent is
// started and spoken to is its own file next to this one.

/** What an agent does while it works, told the same way whichever agent it is. */
export type AgentStep = {
  id: string
  kind: 'search' | 'page' | 'edit' | 'run' | 'read' | 'tool' | 'other'
  /** The agent's own words for it. Empty when it has none. */
  label: string
  query?: string
  url?: string
  path?: string
  command?: string
  /** Addresses of pages it had to do with. */
  pages: string[]
  /** Files it wrote, with the number of lines that came and went. */
  changes: { path: string; added: number; removed: number }[]
  /** The app has to be asked before it happens. */
  gated?: boolean
  done: boolean
  failed?: boolean
}
export type AgentPermission = {
  title: string
  /** It wants to run a command, also when it does not say which. */
  runs?: boolean
  command?: string
  /** A tool of a server that was connected to the agent, such as the ones this app lends it. */
  tool?: { server: string; name: string }
}
/** What one turn cost, as far as the agent says. Input that was still known to it counts apart. */
export type AgentUsage = Partial<
  Record<'inputTokens' | 'outputTokens' | 'cachedReadTokens' | 'thoughtTokens' | 'totalTokens', number>
>
/** A picture or a page that is looked at as it is. */
export type AgentFile = { name: string; type: string; data: Buffer }
export type AgentEvents = {
  text: (chunk: string) => void
  step: (step: AgentStep) => void
  /** Whether it may. What cannot be undone is the user's own decision. */
  permission: (request: AgentPermission) => Promise<boolean>
}

/** The allowance of the model is used up. `until` is when it is free again, as far as that is known. */
export class UsageLimit extends Error {
  constructor(readonly until?: Date) {
    super('usage_limit')
  }
}

/** The agents that can be Aibo: one that runs on a PC, or the model of a server. */
export type AgentKind = Exclude<BrainChoice['agent'], 'off'> | 'endpoint'
/** Which agent, on which system of this PC, with which model. A server's model names neither. */
export type Engine = {
  agent: AgentKind
  host: string
  /** Empty for the one the agent takes by itself. */
  model: string
  /** Where the app keeps what belongs to it. */
  data: string
}
export type AgentOptions = Engine & {
  /** The working folder of the project the user has open. */
  folder: string
  /** Without these the session has only the tools of the agent itself. */
  tools?: { url: string; token: string }
  /** It is only asked something. It changes, runs and looks up nothing. */
  answers?: true
  instructions: string
}
/** What a connection has to tell about the conversation it carries. */
export type Link = {
  signal: AbortSignal
  /** Something was heard, whatever it was. */
  alive: () => void
  /** The conversation is over, for this reason. */
  stop: (error: Error) => void
  text: AgentEvents['text']
  step: AgentEvents['step']
  /** `step` is the id of the step that waits for the answer. */
  permission: (step: string, request: AgentPermission) => Promise<boolean>
  usage: (usage: AgentUsage) => void
}
export type Connection = {
  /** Starts the agent and leaves it ready for the first thing it is told. */
  open: () => Promise<void>
  prompt: (input: string, files: AgentFile[]) => Promise<'done' | 'cancelled'>
  /** Stops what it is doing. It remembers everything so far. */
  cancel: () => void
}
/** One kind of agent. */
export type Way = {
  /** What only this kind has to be told, about how it is connected to the app. */
  notes: () => string[]
  /** Its mark on a tool that should be ready to be called from the first word on. */
  atHand?: Record<string, unknown>
  /** The kinds of files it can look at as they are. */
  sees: readonly string[]
  /** It searches the web, works in the folder and runs commands by itself. */
  own: boolean
  connect: (options: AgentOptions, link: Link) => Connection
}
export const ways: Record<AgentKind, Way> = { agy, codex, endpoint }

type Turn = {
  events: AgentEvents
  resolve: (reason: 'done' | 'cancelled') => void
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
      if (step.gated && step.done && !step.failed && !turn.asked.has(step.id))
        return stop(Error('agent_unguarded'))
      turn.events.step(step)
    },
    async permission(step, request) {
      if (!turn) return false
      turn.asked.add(step)
      asking++
      watch()
      const allowed = await turn.events.permission(request).catch(() => false)
      asking--
      watch()
      return allowed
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
    const result = new Promise<'done' | 'cancelled'>((resolve, reject) => {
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
      return current.resolve('cancelled')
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

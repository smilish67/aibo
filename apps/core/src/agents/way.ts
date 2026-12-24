import type { BrainChoice } from '@aibo/protocol'

// What every kind of agent has in common, as far as the rest of the app can see. It stands apart from
// the kinds themselves, which are all in the list of session.ts.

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
  /** It is a command that ran, so the app must have been asked about it before. */
  ran?: true
  done: boolean
  failed?: boolean
}
export type AgentPermission = {
  title: string
  /** It wants to run a command, also when it does not say which. */
  runs?: boolean
  command?: string
  /** The folder the command runs in, when it is told. */
  at?: string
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
/** What a conversation that split off does not take over from the one it comes from. */
export type Own = Pick<AgentOptions, 'tools' | 'instructions'>
export type Connection = {
  /** Starts the agent and leaves it ready for the first thing it is told. */
  open: () => Promise<void>
  prompt: (input: string, files: AgentFile[]) => Promise<'done' | 'cancelled'>
  /** Stops what it is doing. It remembers everything so far. */
  cancel: () => void
  /** A second conversation that begins with all this one has heard and said by now, also in the middle
   * of an answer. It has tools and instructions of its own, and the two don't hear each other. */
  split?: (own: Own, link: Link) => Connection
}
/** One kind of agent. */
export type Way = {
  /** What only this kind has to be told, about how it is connected to the app. `heard`: all it writes is
   * said aloud. */
  notes: (heard: boolean) => string[]
  /** Its mark on a tool that should be ready to be called from the first word on. */
  atHand?: Record<string, unknown>
  /** What it writes into the arguments of any tool by itself, to show it. No tool may stumble over it. */
  adds?: readonly string[]
  /** The kinds of files it can look at as they are. */
  sees: readonly string[]
  /** It searches the web, works in the folder and runs commands by itself. */
  own: boolean
  /** Longer than this, in milliseconds, it does not wait for one tool. Without it there is no end. */
  waits?: number
  connect: (options: AgentOptions, link: Link) => Connection
}

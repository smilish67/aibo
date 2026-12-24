import type { AssistantLink, AssistantSubject } from '@aibo/protocol'
import type { Language } from '@aibo/words'
import type { Actor } from '../contract.ts'
import { ways, type AgentSession, type Engine } from '../agents/session.ts'
import type { Ask } from './asks.ts'
import type { Answer } from './answer.ts'
import type { Confided } from './confided.ts'
import type { HandTurn } from './hands.ts'
import type { Handed } from './materials.ts'
import type { Emit, Feedback } from './progress.ts'
import type { ReadSession } from './read-access.ts'
import type { OpenTerminal } from './terminal.ts'
import type { Change } from './undo.ts'
import type { Trail, Work } from './works.ts'

/** One turn of an earlier conversation. */
export type Said = { role: 'user' | 'assistant'; content: string }

/** What a tool answers the agent. */
export type Observation = {
  status: 'result' | 'refused' | 'displayed'
  message?: string
  data?: unknown
  /** A longer reading. It reaches the agent as it is, not inside JSON. */
  text?: string
}

/** Something the app has to say to Aibo, or to the person through it. */
export type News = {
  /** What it leads to. */
  links?: AssistantLink[]
  /** How it is said when no model can say it. */
  plain?: Answer
  /** On a server: it rests on something private, so it is kept nowhere. */
  secret?: true
  /** The person gets to hear it. */
  told?: () => void
}

/** News that was fetched, so that nobody else tells it as well. */
export type ToTell = Omit<News, 'told'> & {
  /** What the app says to Aibo. */
  text: string
  /** It was told, or somebody has to tell it another time. */
  over: (told: boolean) => Promise<void>
}

/** One request of the person, or something the app has to tell Aibo. */
export type LiveInput = {
  id: string
  scope: string
  text: string
  /** What the person is looking at. */
  subject?: AssistantSubject
  /** Cards they chose for this request. */
  blockIds: string[]
  /** What the last answer led to. */
  last?: AssistantLink
  terminal?: OpenTerminal
  reading: ReadSession
  history: Said[]
  signal: AbortSignal
  emit?: Emit
  feedback: Feedback
  ask: Ask
  /** Saved conversation from before this process started. */
  recall: () => Promise<Said[]>
  /** Questions to this person that nobody has answered, whichever project they came up in. */
  asked: () => { title: string; projectId: string }[]
  /** The app speaks. The person said nothing. */
  news?: News
  /** Aibo works by itself at a time the person set (scheduled.ts). What a yes was missing for is
   * noted here, and what it changes is taken back in the conversation the person has with it. */
  alone?: { held: string[]; conversation: string }
  /** Handed over with the button on an issue or a thread. */
  handed?: boolean
}
export type LiveOutcome = {
  answer: Answer
  link?: AssistantLink
  trail?: Trail
  /** Documents and views it made or changed. */
  made?: AssistantLink[]
  /** Why there is no answer but only an excuse. */
  failed?: unknown
}

/** A request while Aibo is at it: what its tools may know, and what they leave behind. */
export type Running = {
  entry: Entry
  /** When the person asked for it. The journal and what is remembered from it carry this time. */
  at: Date
  a: Actor
  p: string
  input: LiveInput
  work: Work
  /** The folder of the project, as this app reaches it. */
  folder: string
  /** The latest thing that was made, changed or opened. */
  last?: AssistantLink
  /** What this request made or changed, and everything it came across. */
  touched: AssistantLink[]
  met: AssistantLink[]
  undoable: (change: Change) => void
  /** Views it built or changed, with the last version of each. */
  views: Map<string, number>
  /** What the user picked when Aibo asked. */
  chosen: string[]
  /** The skills it worked by. */
  skills: Set<string>
  /** Pictures and pages it asked to see. They go along with the answer of the tool. */
  wanted: Handed[]
  /** The web pages and programs it has in hand. */
  hand?: HandTurn
  /** From here on it speaks like this, because the person wants another language. */
  speakAnew: (spoken?: Language) => string
  /** The pages that are open are still in the old language. */
  outdated?: boolean
  /** The language of the app this answer is written for. */
  shown: Language
  /** Sessions this request has started. */
  sessions: string[]
  /** Who does not get to see what it writes in this request, because the person said no. */
  withheld: Set<string>
  count: number
  pending: Promise<unknown>
  segment: (tool: boolean) => void
}

/** A conversation with the agent that plays Aibo. */
export type Entry = {
  scope: string
  identity: string
  /** The name of the character, as it stands on its hand. */
  name: string
  session: AgentSession
  engine: Engine
  token: Buffer
  connected: boolean
  running?: Running
  settled: Promise<unknown>
  /** Ends the wait of a request that only watches research. */
  leave?: () => void
  /** Calls off what the request at work still does or waits for. */
  halt?: AbortController
  used: number
  /** Documents of this conversation, latest first. A next request may carry them on. */
  pages: { id: string; title: string }[]
  /** The memories it goes by, by title, as it last knew them. */
  known: Map<string, string>
  /** What it was told about the project, line by line. */
  glance: Map<string, string>
  told: boolean
  /** Pictures and pages it has looked at already. */
  seen: Set<string>
  /** The state of each document as it last read it, so that it never writes over what it does not know. */
  read: Map<string, number>
  /** What the person took back since it last spoke. */
  undone: string[]
  /** What it was let in to read although others cannot see it. */
  confided: Map<string, Confided>
}

/** What the agent behind this request can do by itself. */
export const wayOf = (run: Running) => ways[run.entry.engine.agent]

import type { AssistantLink, AssistantSubject } from '@aibo/protocol'
import type { Language } from '@aibo/words'
import { ways, type AgentSession, type Engine } from '../agents/session.ts'
import type { InFront } from '../work/common.ts'
import type { Ask } from './asks.ts'
import type { Answer } from './answer.ts'
import type { Confided, Source } from './confided.ts'
import type { HandTurn } from './hands.ts'
import type { Handed } from './materials.ts'
import type { Desk, Makings } from './makings.ts'
import type { Emit, Feedback, Progress } from './progress.ts'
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
  /** What is left to say about it. */
  say?: string
  /** It is there, and not as it should be. */
  flawed?: true
  data?: unknown
  /** A longer reading. It reaches the agent as it is, not inside JSON. */
  text?: string
}

/** Words that are meant to be heard, as they were written for the voice. */
export type Aloud = { words: string; spoken: Language; shown: Language }

/** Something the app has to say to Aibo, or to the person through it. */
export type News = {
  /** What it leads to. */
  links?: AssistantLink[]
  /** How it is said when no model can say it. */
  plain?: Answer
  /** Aibo has found the words for it already. They are `plain`, as they are said, and no model has to
   * think about them again. */
  aloud?: Aloud
  /** What it did for it. */
  trail?: Trail
  /** On a server: it rests on something private, so it is kept nowhere. These are its sources. */
  secret?: Source[]
  /** What they had asked to see as soon as it is there. */
  awaited?: Progress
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

/** Aibo works beside the conversation the person has with it: at a time they set (scheduled.ts), where
 * they called it in a channel (mentions.ts), or at something that takes longer than a moment while it
 * goes on talking with them (makings.ts). Nobody hears what it says on the way. */
export type Apart = {
  /** That conversation. What Aibo changes can be taken back there too. */
  conversation: string
  /** What a yes was missing for, because nobody was there to give it. */
  held: string[]
  /** What it makes. The person is there, and hears its last words. */
  making?: Desk
  /** What it does because the time for it has come, as it was noted down. Nobody is there at all. */
  task?: string
  called?: {
    /** The room, as the app writes it. */
    room: string
    /** Where it is, who reads along and what was said before, for the model. */
    place: (run: Running) => Promise<string>
    /** What it changed was taken back. */
    gone: () => void
  }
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
  /** They pressed stop before it could begin. */
  stopped?: () => boolean
  emit?: Emit
  feedback: Feedback
  ask: Ask
  /** Saved conversation from before this process started. */
  recall: () => Promise<Said[]>
  /** Questions to this person that nobody has answered, whichever project they came up in. */
  asked: () => { title: string; projectId: string }[]
  /** The app speaks. The person said nothing. */
  news?: News
  apart?: Apart
  /** Handed over with the button on an issue or a thread. */
  handed?: boolean
  /** Where what takes longer than a moment goes. Only while Aibo talks with the person. */
  makings?: Makings
}
export type LiveOutcome = {
  answer: Answer
  /** The same for the voice. */
  aloud?: Aloud
  link?: AssistantLink
  trail?: Trail
  /** Documents and views it made or changed. */
  made?: AssistantLink[]
  /** On a server: something private was read for it, or is still in mind from before, so its words
   * are kept nowhere. Named is what others could not see. */
  secret?: Source[]
  /** Why there is no answer but only an excuse. */
  failed?: unknown
}

/** A request while Aibo is at it: what its tools may know, and what they leave behind. */
export type Running = {
  entry: Entry
  /** When the person asked for it. The journal and what is remembered from it carry this time. */
  at: Date
  a: InFront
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
  /** Tools that took longer than the agent waits for one. It still has to hear how they ended. */
  late: { name: string; over: Promise<Observation> }[]
  segment: (tool: boolean) => void
}

/** To the person there is one Aibo. Behind it one talks with them, others make what takes longer, and
 * one works alone where nobody talks to it: at a set time, or called in a channel. */
export type Role = 'talk' | 'make' | 'alone'
export const roleOf = ({ apart }: Partial<Pick<LiveInput, 'apart'>> = {}): Role =>
  !apart ? 'talk' : apart.making ? 'make' : 'alone'

/** A conversation with the agent that plays Aibo. */
export type Entry = {
  scope: string
  role: Role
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
  /** Those of them that it was told in full, not only by title. */
  minded: Set<string>
  /** What it was told about the project, line by line. */
  glance: Map<string, string>
  told: boolean
  /** What was said to it and has not reached it yet, because more was said before it could begin. */
  unsent?: { text: string; files: Handed[] }
  /** Pictures and pages it has looked at already. */
  seen: Set<string>
  /** The state of each document as it last read it, so that it never writes over what it does not know. */
  read: Map<string, number>
  /** When something was last entered in each view, as far as it knows of it. */
  entered: Map<string, number>
  /** What the person took back since it last spoke. */
  undone: string[]
  /** Where its last request collects what it changes. */
  undoable?: Running['undoable']
  /** What it did beside this conversation since then, a sentence for each. */
  elsewhere: string[]
  /** It has read what belongs to the thing it makes. */
  taught?: true
  /** What it was let in to read although others cannot see it. */
  confided: Map<string, Confided>
}

/** The conversation in which the person can take back what a request changes. */
export const besides = ({ apart, scope }: LiveInput) => apart?.conversation ?? scope

/** What the agent behind this request can do by itself. */
export const wayOf = (run: Running) => ways[run.entry.engine.agent]

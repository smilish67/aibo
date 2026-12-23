import { locale, tr } from '@aibo/words'

// What Core says about the memory, and how the screens of the PC and of the phone name it.

export type MemoryKind = 'decision' | 'preference' | 'fact' | 'lesson'
export type Memory = {
  id: string
  title: string
  kind: MemoryKind
  project?: string
  /** The situation it counts for. Without one it always does. */
  when?: string
  /** The kind of work it belongs to. */
  skill?: string
  updated: string
  /** Nobody said this. Aibo concluded it from what it has seen. */
  guess: boolean
  /** The entries of the journal it rests on, oldest first. */
  seen: string[]
  /** In how many different things it showed. */
  times: number
  /** How many of those a guess needs before it counts. */
  enough?: number
  body: string
  links: string[]
}
export type MemoryChange = {
  op: 'save' | 'archive'
  title: string
  /** Lines of the journal, or a few words why. */
  because: string
  before?: string
  after?: string
  guess?: boolean
}
export type MemoryNight = { date: string; digest: string; changes: MemoryChange[] }
export type MemoryVault = {
  memories: Memory[]
  dreams: MemoryNight[]
  days: string[]
  dreaming: boolean
  /** Until when the model has nothing left to give. */
  resting?: string
}
/** Empty while there is nothing to ask. */
export type MorningQuestion = {
  date?: string
  text?: string
  body?: string
  /** What is remembered so far, where a yes would change it. */
  was?: string
  seen?: string[]
}

export const memoryKinds: Record<MemoryKind, [name: string, colour: string]> = {
  decision: [tr('Decisions'), '#8fb2f2'],
  preference: [tr('Tastes'), '#e79dc2'],
  lesson: [tr('Lessons'), '#e3b96a'],
  fact: [tr('Facts'), '#76c9ab']
}
const skills: Record<string, string> = {
  aibo: tr('Using the app'),
  delegate: tr('Handing over work'),
  operate: tr('Web and programs'),
  research: tr('Research'),
  views: tr('Views')
}
export const skillName = (skill: string) => skills[skill] ?? skill

/** A link to another memory reads as its words. */
export const memoryText = (body: string) =>
  body.replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_, title, label) => label || title)

export const dayName = (value: string) =>
  new Date(value.length === 10 ? value + 'T00:00' : value).toLocaleDateString(locale(), {
    month: 'long',
    day: 'numeric'
  })

export type Evidence = { line: string; day?: string; time?: string; words: string }
/** Lines of the journal, the newest first. A few words why have no day and come last. */
export function evidenceOf(lines: string[]): Evidence[] {
  return lines
    .filter(Boolean)
    .map((line) => {
      const [, day, time, words = line] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d) (.*)$/.exec(line) ?? []
      return { line, day, time, words: words.replace(/“#+ /g, '“') }
    })
    .sort((a, b) => (b.day ? b.day + b.time : '').localeCompare(a.day ? a.day + a.time : ''))
}

export function restingLine(until: string) {
  const at = new Date(until)
  const today = at.toDateString() === new Date().toDateString()
  return tr("The model's allowance is used up until {time}. Sorting goes on by itself then.", {
    time: at.toLocaleString(locale(), {
      ...(today ? {} : { month: 'long', day: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit'
    })
  })
}

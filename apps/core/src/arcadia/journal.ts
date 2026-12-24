import { everyWay, tr, word } from '@aibo/words'
import { grams } from './search.ts'

// Every request leaves an entry in the journal of its day, and so does everything the person changes
// or throws away of what Aibo made. The journal is what really happened. A memory is only as good as
// the entries it can point at.

export type Entry = {
  day: string
  time: string
  /** The name of the project it belongs to. */
  project: string
  text: string
}
/** A day is a list of entries that begin with a time and a project: ## 09:05 Moon */
export const entriesOf = (text: string) =>
  text
    // Some editors begin a file with a mark of its encoding.
    .replace(/^\uFEFF/, '')
    .split(/^(?=## \d\d:\d\d )/m)
    .filter((e) => e.trim())
export const entriesIn = (day: string, text: string): Entry[] =>
  entriesOf(text).flatMap((entry) => {
    const [, time, project] = /^## (\d\d:\d\d) (.*)$/m.exec(entry) ?? []
    return time ? [{ day, time, project: project.trim(), text: entry.trim() }] : []
  })

/** What a line of the journal is about. It is read back in whatever language it was written. */
export const marks = {
  asked: word('Asked'),
  chose: word('Chose'),
  did: word('Did'),
  name: word('Name'),
  changed: word('Changed text'),
  removed: word('Removed text'),
  added: word('Added text'),
  /** What Aibo made and nobody touched supports a guess, but cannot make one. */
  untouched: word('Left as it was')
}
export type Mark = keyof typeof marks
export const noted = (mark: Mark, text: string) => `- ${tr(marks[mark])}: ${text}`
const names = new Map(
  (Object.keys(marks) as Mark[]).flatMap((mark) => everyWay(marks[mark]).map((name) => [name, mark]))
)
/** The mark at the start of a line, and what follows it. */
export function marked(line: string): [Mark, string] | undefined {
  const end = line.startsWith('- ') ? line.indexOf(': ') : -1
  const mark = names.get(line.slice(2, end))
  return end > 0 && mark ? [mark, line.slice(end + 2)] : undefined
}

const cut = (text: string, size: number) => Array.from(text).slice(0, size).join('')
const own = ({ text }: Entry) =>
  text.split('\n').flatMap((line) => {
    const found = marked(line)
    return found ? [found] : []
  })
/** The words of the person themself: what they asked for and what they chose. */
export const said = (entry: Entry) =>
  own(entry).flatMap(([mark, text]) => (mark === 'asked' || mark === 'chose' ? [text] : []))
/** What Aibo asked, and what they chose from: “question → answer (the others: a / b)”. The arrow stands
 * there once, so that nothing of the question is ever taken for their answer. */
export function choiceMade(question: string, answer: string, others: string[]) {
  const plain = (text: string) => text.replaceAll(' → ', ' -> ')
  const left = others.length ? ` (the others: ${others.join(' / ')})` : ''
  return `${plain(question)} → ${plain(answer)}${left}`
}
/** Only the answer of it is what they said. */
export function answerIn(choice: string) {
  const from = choice.indexOf(' → ')
  if (from < 0) return choice
  const [head] = choice.slice(from).split(' (the others: ')
  // In older entries the question may hold an arrow of its own.
  return head.slice(head.lastIndexOf(' → ') + 3)
}
/** What they said in so many words: none of what Aibo asked them or what they turned down. */
export const theirs = (entry: Entry) =>
  own(entry).flatMap(([mark, text]) =>
    mark === 'asked' ? [text] : mark === 'chose' ? [answerIn(text)] : []
  )
/** Where something stands in the journal, and what it says there. Evidence is kept like this. */
export const evidence = ({ day, time }: Pick<Entry, 'day' | 'time'>, text: string) =>
  `${day} ${time} ${cut(text, 260)}`
export const quoteOf = (words: string) => `“${cut(words.replace(/\s+/g, ' ').trim(), 160)}”`
/** What the person said or did in an entry, on one line. Undefined if they did nothing in it. */
export function witness(entry: Entry) {
  const parts = own(entry).map(([mark, text]) =>
    mark === 'asked'
      ? `“${cut(text, 110)}”`
      : mark === 'did'
        ? cut(text, 110)
        : tr(marks[mark]) + ' ' + cut(text, 110)
  )
  return parts.length ? evidence(entry, parts.join(' · ')) : undefined
}
/** Whether the person did something in it that they did not say. */
export const deed = (entry: Entry) =>
  own(entry).some(([mark]) => mark !== 'asked' && mark !== 'chose' && mark !== 'untouched')

const about = (seen: string) => /^\S+ \S+ [^‘“]*(‘[^’]+’)/.exec(seen)?.[1] ?? seen
const idle = (seen: string) => {
  const text = seen.replace(/^\S+ \S+ /, '')
  return everyWay(marks.untouched).some((name) => text.startsWith(name + ' '))
}
/** In how many different things something was seen. */
export const strength = (seen: string[]) => new Set(seen.filter((s) => !idle(s)).map(about)).size

const bare = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })
/** A letter of Chinese, Japanese or Korean says about as much as two others. */
const weight = (text: string) =>
  Array.from(text).reduce(
    (sum, letter) => sum + (/[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u.test(letter) ? 2 : 1),
    0
  )
/** Whether these words really stand in one of the texts: a whole utterance or sentence, or enough of
 * one to be no chance. A slip in copying is forgiven, a paraphrase is not. */
export function quoted(quote: string, texts: string[]) {
  const wanted = bare(quote)
  if (!wanted) return false
  const pairs = grams(quote)
  return texts.some((text) => {
    const whole = [text, ...Array.from(sentences.segment(text), ({ segment }) => segment)]
    if (whole.some((one) => bare(one) === wanted)) return true
    if (weight(wanted) < 8) return false
    if (bare(text).includes(wanted)) return true
    const there = new Set(grams(text))
    return pairs.length >= 6 && pairs.filter((pair) => there.has(pair)).length >= pairs.length * 0.85
  })
}

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { strength } from './journal.ts'

// A memory is a page of Markdown with front matter and [[links]]. The same folder opens in Obsidian
// as it is, and an edit made there is read back here.

export const Kind = z.enum(['decision', 'preference', 'fact', 'lesson'])
export type Kind = z.infer<typeof Kind>
export const NoteInput = z.strictObject({
  title: z.string().trim().min(1).max(80),
  kind: Kind,
  body: z.string().trim().min(1).max(6000),
  when: z.string().trim().min(1).max(80).optional(),
  everywhere: z.boolean().optional()
})
export type NoteInput = z.infer<typeof NoteInput>
export type Memory = {
  id: string
  title: string
  /** The name of the file it stands in, without the ending. A page keeps it, whoever changes it. */
  file?: string
  kind: Kind
  project?: string
  projectId?: string
  /** The situation it counts for. Without one it always does. */
  when?: string
  /** The skill it belongs to. It is read together with it. */
  skill?: string
  created: string
  updated: string
  /** The person wrote it or said yes to it. */
  confirmed: boolean
  /** Nobody said this. It was concluded from what they did. */
  guess: boolean
  /** It was held against its evidence by somebody who had not written it. */
  checked: boolean
  /** The entries of the journal it rests on, oldest first. */
  seen: string[]
  body: string
  links: string[]
}

/** A guess is followed once it was seen in this many different things. */
export const enough = 3
/** Whether Aibo goes by it. */
export const followed = (m: Memory) => !m.guess || strength(m.seen) >= enough

/** A title as it is kept. The same words can be spelled in more than one way. */
export const filename = (title: string) =>
  title
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 80)
    // Cut off there, it may end in what a name must not end in.
    .replace(/[. ]+$/, '') || tr('Memory')
/** The title of a page that is there, which may be as long as the name of a file. */
export const PageTitle = z.string().trim().min(1).max(255)
/** Titles that could not both stand as files are one title, whatever their capitals. */
const fold = (title: string) => filename(title).toLowerCase()
export const sameTitle = (a: string, b: string) => fold(a) === fold(b)
/** The page that is called this: letter for letter if there is one. */
export function pageOf<T extends { title: string }>(pages: T[], title: string): T | undefined {
  const exact = title.normalize('NFC')
  const wanted = fold(exact)
  return pages.find((page) => page.title === exact) ?? pages.find((page) => fold(page.title) === wanted)
}
/** Which page a link leads to, for all links of a vault at once. */
export function leadsTo(pages: { title: string }[]) {
  const exact = new Set(pages.map((page) => page.title))
  const others = new Map(pages.toReversed().map((page) => [fold(page.title), page.title]))
  return (link: string) => (exact.has(link) ? link : (others.get(fold(link)) ?? link))
}
type Page = { title: string; projectId?: string }
type Project = { id: string; name: string }
/** The title a memory gets that counts for `owner`. A title another project has is taken, and both
 * stay. What is to count everywhere takes over the page of the project it was said in, or of any
 * project where no `from` limits what the writer saw. */
export function titleFor(
  pages: Page[],
  title: string,
  owner: Project | undefined,
  from?: Project | null
) {
  const takes = ({ projectId }: Page) =>
    projectId === owner?.id || (!owner && (from === undefined || projectId === from?.id))
  const name = (owner ?? from)?.name.slice(0, 30)
  for (let n = 0; ; n++) {
    const mark = !n ? '' : ` (${name ? name + (n > 1 ? ' ' + n : '') : n + 1})`
    const next = filename(filename(title).slice(0, 80 - mark.length) + mark)
    const held = pages.filter((page) => sameTitle(page.title, next))
    if (!held.length) return next
    const mine = held.filter(takes)
    // The words as they were given count before the ones a new file would be called.
    const page = (!n ? pageOf(mine, title) : undefined) ?? pageOf(mine, next)
    if (page) return page.title
  }
}
export const linksIn = (body: string) => [
  ...new Set([...body.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map((m) => m[1].trim()))
]
const line = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()

/** Of the words the app wrote into a page, so that a change made in an editor shows. Spacing, line
 * ends and the spelling of letters may differ from one editor to the next. */
function printOf(body: string, when = '') {
  const words = [body, when].map((text) => text.normalize('NFC').replace(/\s+/g, ' ').trim())
  return 'p' + createHash('sha256').update(JSON.stringify(words)).digest('hex').slice(0, 12)
}
export function encode(m: Memory) {
  return [
    '---',
    'id: ' + m.id,
    'title: ' + line(m.title),
    'kind: ' + m.kind,
    ...(m.project ? ['project: ' + line(m.project)] : []),
    ...(m.projectId ? ['projectId: ' + m.projectId] : []),
    ...(m.when ? ['when: ' + line(m.when)] : []),
    ...(m.skill ? ['skill: ' + line(m.skill)] : []),
    'created: ' + m.created,
    'updated: ' + m.updated,
    'print: ' + printOf(m.body, m.when && line(m.when).slice(0, 80)),
    'confirmed: ' + m.confirmed,
    ...(m.guess ? ['guess: true'] : []),
    ...(m.checked ? ['checked: true'] : []),
    ...(m.seen.length ? ['seen:', ...m.seen.map((s) => '  - ' + JSON.stringify(line(s)))] : []),
    '---',
    '',
    m.body.trim(),
    ''
  ].join('\n')
}
function unquote(text: string) {
  try {
    return text.startsWith('"') ? String(JSON.parse(text)) : text
  } catch {
    return text
  }
}
export function decode(title: string, text: string, modified: string): Memory {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  const rows = (match?.[1] ?? '').split(/\r?\n/)
  const seen: string[] = []
  for (const row of rows.slice(rows.indexOf('seen:') + 1 || rows.length)) {
    const item = /^\s+- (.*)$/.exec(row)
    if (!item) break
    seen.push(unquote(item[1].trim()))
  }
  const fields = new Map(
    rows.flatMap((row): [string, string][] => {
      const at = row.indexOf(':')
      return at > 0 ? [[row.slice(0, at).trim(), row.slice(at + 1).trim()]] : []
    })
  )
  const body = text.slice(match?.[0].length ?? 0).trim()
  const time = (key: string) => {
    const value = fields.get(key)
    return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : modified
  }
  const when = fields.get('when')?.slice(0, 80) || undefined
  const print = fields.get('print')
  // Written or changed by hand, it is the person's own.
  const own = match ? !!print && print !== printOf(body, when) : !!body
  return {
    id: Id.safeParse(fields.get('id')).data ?? title,
    title,
    kind: Kind.safeParse(fields.get('kind')).data ?? 'fact',
    project: fields.get('project') || undefined,
    projectId: Id.safeParse(fields.get('projectId')).data,
    when,
    skill: fields.get('skill') || undefined,
    created: time('created'),
    updated: time('updated'),
    confirmed: own || fields.get('confirmed') === 'true',
    guess: !own && fields.get('guess') === 'true',
    checked: fields.get('checked') === 'true',
    seen,
    body,
    links: linksIn(body)
  }
}

// Only the model reads these.
const names = { preference: 'taste', lesson: 'lesson', decision: 'decision', fact: 'fact' }
/** One memory in one line, as Aibo has it in front of itself. */
export function brief(m: Memory) {
  const text = Array.from(line(m.body)).slice(0, 160).join('')
  return `- [${names[m.kind]}${m.guess ? ', a guess' : ''}] ${m.title}${m.when ? ` (${m.when})` : ''}: ${text}`
}
/** One memory as it goes along with something that is made, under a name to say afterwards which. */
export function labelled(m: Memory, label: string) {
  const text = Array.from(line(m.body)).slice(0, 300).join('')
  return `[${label}${m.guess ? ', a guess' : ''}] ${m.title}${m.when ? ` (${m.when})` : ''}: ${text}`
}
/** How many there is room for in full when a conversation begins. */
export function roomFor(rows: Memory[], room = 6000) {
  const end = rows.findIndex((m) => (room -= brief(m).length) < 0)
  return end < 0 ? rows.length : end
}
/** What stands in front of Aibo when a conversation begins: in full as far as there is room, and the
 * rest by title, so that it knows what there is to look up. */
export function inFront(rows: Memory[]) {
  const [full, rest] = [rows.slice(0, roomFor(rows)), rows.slice(roomFor(rows))]
  return [
    ...full.map(brief),
    ...(rest.length
      ? [
          'More, by title: ' +
            rest
              .slice(0, 300)
              .map((m) => m.title)
              .join(' · ')
        ]
      : [])
  ].join('\n')
}

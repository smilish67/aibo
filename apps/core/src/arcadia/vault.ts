import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { everyWay, tr, word } from '@aibo/words'
import { holdsSecret } from '../secrets.ts'
import type { Actor, Context } from '../contract.ts'
import type { Scope } from './files.ts'

export const Kind = z.enum(['decision', 'preference', 'fact', 'lesson'])
export type Kind = z.infer<typeof Kind>
export const NoteInput = z.strictObject({
  title: z.string().trim().min(1).max(80),
  kind: Kind,
  body: z.string().trim().min(1).max(6000),
  everywhere: z.boolean().optional()
})
export type NoteInput = z.infer<typeof NoteInput>
export type Memory = {
  id: string
  title: string
  kind: Kind
  project?: string
  projectId?: string
  created: string
  updated: string
  uses: number
  confirmed: boolean
  /** Nobody said this. It was concluded from what they did. */
  guess: boolean
  /** The entries of the journal that speak for it. */
  seen: string[]
  body: string
  links: string[]
}
export type Change = {
  op: 'save' | 'archive'
  title: string
  because: string
  before?: string
  after?: string
  kind?: Kind
  project?: string
  projectId?: string
  /** For a guess, the evidence it had before this night. */
  seen?: string[]
  /** What it was and where it counted before this night. */
  was?: { kind: Kind; home: { id: string; name: string } | null }
}
export const Dream = z.object({
  date: z.iso.date(),
  digest: z.string(),
  changes: z.array(
    z.object({
      op: z.enum(['save', 'archive']),
      title: z.string(),
      because: z.string(),
      before: z.string().optional(),
      after: z.string().optional(),
      kind: Kind.optional(),
      project: z.string().optional(),
      projectId: Id.optional(),
      seen: z.array(z.string()).optional(),
      was: z.object({ kind: Kind, home: z.object({ id: Id, name: z.string() }).nullable() }).optional()
    })
  ),
  question: z
    .object({
      text: z.string(),
      note: NoteInput,
      projectId: Id.optional(),
      project: z.string().optional(),
      status: z.enum(['pending', 'accepted', 'dismissed'])
    })
    .optional()
})
export type Dream = z.infer<typeof Dream>

// The folders of a vault are named in the language of the day it was made, and keep that name.
const folders = {
  notes: word('Memory'),
  past: word('Past memories'),
  journal: word('Journal'),
  dreams: word('Dreams')
}
type Folder = keyof typeof folders
const limit = 64 * 1024
/** Passwords and keys are never remembered, whoever asks. */
export const forbidden = holdsSecret

/** A day is a list of entries that begin with a time and a project: ## 09:05 달맞이 */
export const entriesOf = (text: string) => text.split(/^(?=## \d\d:\d\d )/m).filter((e) => e.trim())

/** A title as it is kept. The same words can be spelled in more than one way. */
export const filename = (title: string) =>
  title
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 80) || tr('Memory')
export const linksIn = (body: string) => [
  ...new Set([...body.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map((m) => m[1].trim()))
]
const bare = (body: string) => body.normalize('NFKC').replace(/\s+/g, ' ').trim()
const line = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()

/** A guess is followed once it was seen in this many different things. */
export const enough = 3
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
/** The mark at the start of a line, and what follows it. */
export function marked(line: string): [Mark, string] | undefined {
  for (const mark of Object.keys(marks) as Mark[])
    for (const name of everyWay(marks[mark]))
      if (line.startsWith(`- ${name}: `)) return [mark, line.slice(name.length + 4)]
}
const about = (seen: string) => /^\S+ \S+ [^‘“]*(‘[^’]+’)/.exec(seen)?.[1] ?? seen
const idle = (seen: string) => {
  const text = seen.replace(/^\S+ \S+ /, '')
  return everyWay(marks.untouched).some((name) => text.startsWith(name + ' '))
}
export const strength = (seen: string[]) => new Set(seen.filter((s) => !idle(s)).map(about)).size
/** Whether Aibo goes by it. */
export const followed = (m: Memory) => !m.guess || strength(m.seen) >= enough

// Plain Markdown with front matter and [[links]]. The same folder opens in
// Obsidian as it is, and an edit made there is read back here.
function encode(m: Memory) {
  return [
    '---',
    'id: ' + m.id,
    'title: ' + line(m.title),
    'kind: ' + m.kind,
    ...(m.project ? ['project: ' + line(m.project)] : []),
    ...(m.projectId ? ['projectId: ' + m.projectId] : []),
    'created: ' + m.created,
    'updated: ' + m.updated,
    'uses: ' + m.uses,
    'confirmed: ' + m.confirmed,
    ...(m.guess ? ['guess: true'] : []),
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
function decode(title: string, text: string, modified: string): Memory {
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
  return {
    id: Id.safeParse(fields.get('id')).data ?? title,
    title,
    kind: Kind.safeParse(fields.get('kind')).data ?? 'fact',
    project: fields.get('project') || undefined,
    projectId: Id.safeParse(fields.get('projectId')).data,
    created: time('created'),
    updated: time('updated'),
    uses: Math.max(0, Number(fields.get('uses')) || 0),
    confirmed: fields.get('confirmed') === 'true',
    guess: fields.get('guess') === 'true',
    seen,
    body,
    links: linksIn(body)
  }
}
async function replace(path: string, text: string) {
  const tmp = path + '.' + randomUUID().slice(0, 8) + '.tmp'
  await writeFile(tmp, text, { mode: 0o600, flag: 'wx' })
  await rename(tmp, path)
}
async function load(path: string) {
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => undefined)
  if (!fd) return
  try {
    const info = await fd.stat()
    if (!info.isFile() || info.size > limit) return
    return { text: await fd.readFile('utf8'), modified: info.mtime.toISOString() }
  } finally {
    await fd.close()
  }
}

// Bigrams match Korean stems without a dictionary: 결정했던 still finds 결정.
function grams(text: string) {
  const out = new Set<string>()
  for (const word of text
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/^[a-z0-9]+$/.test(word)) out.add(word)
    else for (let i = 0; i < Math.max(1, word.length - 1); i++) out.add(word.slice(i, i + 2))
  }
  return out
}

const queues = new Map<string, Promise<unknown>>()
export function vault(dataRoot: string, scope: Scope) {
  const root = join(resolve(dataRoot), 'arcadia', scope.workspaceId, scope.userId, 'vault')
  const at = (folder: Folder, ...rest: string[]) => {
    const known = everyWay(folders[folder]).find((name) => existsSync(join(root, name)))
    return join(root, known ?? tr(folders[folder]), ...rest)
  }
  const ready = async () => {
    for (const folder of Object.keys(folders) as Folder[])
      await mkdir(at(folder), { recursive: true, mode: 0o700 })
  }
  function exclusive<T>(job: () => Promise<T>): Promise<T> {
    const next = (queues.get(root) ?? Promise.resolve()).then(ready).then(job)
    queues.set(
      root,
      next.catch(() => {})
    )
    return next
  }
  async function all(): Promise<Memory[]> {
    const names = await readdir(at('notes')).catch(() => [] as string[])
    const rows = await Promise.all(
      names
        .filter((name) => name.endsWith('.md'))
        .slice(0, 2000)
        .map(async (name) => {
          const file = await load(at('notes', name))
          return file && decode(name.slice(0, -3), file.text, file.modified)
        })
    )
    return rows.filter((row): row is Memory => !!row)
  }
  async function retire(title: string, refused = false) {
    const path = at('notes', filename(title) + '.md')
    const file = await load(path)
    if (!file) return
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = filename(title).slice(0, 48).trim() + ' · ' + stamp + '.md'
    if (refused) await replace(path, file.text.replace(/^---\r?\n/, '---\nrefused: true\n'))
    await rename(path, at('past', name))
    return { name, text: file.text }
  }
  type Home = { id: string; name: string }
  /** With evidence it is a guess. Without, somebody said or wrote it. */
  async function put(input: NoteInput, project?: Home, confirmed = false, evidence?: string[]) {
    if (forbidden([input.title, input.body, ...(evidence ?? [])].join('\n'))) return
    const now = new Date().toISOString()
    const title = filename(input.title)
    const existing = (await all()).find((m) => m.title === title)
    if (existing && !evidence) await retire(existing.title)
    const owner = input.everywhere ? undefined : project
    const memory: Memory = {
      id: existing?.id ?? 'm-' + randomUUID(),
      title,
      kind: input.kind,
      project: owner?.name,
      projectId: owner?.id,
      created: existing?.created ?? now,
      updated: now,
      uses: existing?.uses ?? 0,
      confirmed: confirmed || !!existing?.confirmed,
      guess: !!evidence,
      seen: evidence ?? existing?.seen ?? [],
      body: input.body.trim(),
      links: linksIn(input.body)
    }
    await replace(at('notes', title + '.md'), encode(memory))
    return { memory, previous: existing }
  }
  const relevant = (rows: Memory[], projectId?: string) =>
    rows.filter((m) => !m.projectId || m.projectId === projectId)
  const weight = { preference: 3, lesson: 2.5, decision: 2, fact: 1 }
  // Only the model reads these.
  const names = { preference: 'taste', lesson: 'lesson', decision: 'decision', fact: 'fact' }
  /** What Aibo goes by, the most useful first. */
  async function lines(projectId?: string, max = 40) {
    const now = Date.now()
    const score = (m: Memory) =>
      weight[m.kind] +
      (m.confirmed ? 2 : 0) +
      (m.projectId ? 1.5 : 0) +
      Math.min(2, Math.log1p(m.uses)) +
      2 * Math.exp(-(now - Date.parse(m.updated)) / (30 * 86400000))
    const rows = relevant(await all(), projectId).filter(followed)
    return new Map(
      rows
        .sort((x, y) => score(y) - score(x))
        .slice(0, max)
        .map((m) => {
          const kind = names[m.kind] + (m.guess ? ', a guess' : '')
          return [m.title, `- [${kind}] ${m.title}: ${Array.from(line(m.body)).slice(0, 110).join('')}`]
        })
    )
  }
  return {
    root,
    list: () => ready().then(all),
    save: (input: NoteInput, project?: Home, confirmed?: boolean) =>
      exclusive(() => put(input, project, confirmed)),
    /** Something nobody said. What was seen again makes it stronger. */
    guess: (input: NoteInput, project: Home | undefined, seen: string[], instead = false) =>
      exclusive(async () => {
        const known = (await all()).find((m) => m.title === filename(input.title))
        if (known && !known.guess) return
        const evidence = instead ? seen : [...new Set([...(known?.seen ?? []), ...seen])].slice(-12)
        if (known?.body === input.body.trim() && evidence.join('\n') === known.seen.join('\n')) return
        return put(input, project, false, evidence)
      }),
    /** The person says whether a guess is right. A wrong one is not made again. With a body, the
     * answer is only about the guess that says just that. */
    settle: (title: string, right: boolean, about?: string) =>
      exclusive(async () => {
        const known = (await all()).find((m) => m.title === filename(title))
        if (!known?.guess || (about !== undefined && bare(known.body) !== bare(about))) return
        const { kind, body, project = '', projectId } = known
        if (!right) return retire(title, true)
        await put(
          { title, kind, body, everywhere: !projectId },
          projectId ? { id: projectId, name: project } : undefined,
          true
        )
        return {}
      }),
    /** What the person turned down or had forgotten, latest first. */
    async refused(max = 40) {
      const names = (await readdir(at('past')).catch(() => [] as string[]))
        .filter((n) => n.endsWith('.md'))
        .sort((a, b) => b.slice(b.lastIndexOf(' · ')).localeCompare(a.slice(a.lastIndexOf(' · '))))
      const out: { title: string; body: string }[] = []
      for (const name of names.slice(0, 400)) {
        const file = await load(at('past', name))
        if (!file || !/^---\r?\nrefused: true\r?\n/.test(file.text)) continue
        const { body } = decode(name, file.text, file.modified)
        out.push({ title: /^title: (.+)$/m.exec(file.text)?.[1] ?? name, body })
        if (out.length >= max) break
      }
      return out
    },
    archive: (title: string) => exclusive(() => retire(title)),
    /** The person wants it gone. A copy under another title goes too, and no night brings it back. */
    forget: (title: string) =>
      exclusive(async () => {
        const known = await all()
        const wanted = known.find((m) => m.title === filename(title))
        if (!wanted) return
        const gone = await retire(wanted.title, true)
        for (const m of known)
          if (m !== wanted && bare(m.body) === bare(wanted.body)) await retire(m.title, true)
        return gone
      }),
    /** Whether anything was ever kept here. */
    used: () =>
      ready().then(async () => {
        for (const folder of ['notes', 'past', 'dreams'] as const)
          if ((await readdir(at(folder)).catch(() => [])).length) return true
        return false
      }),
    /** Undo for a removed note. The archived copy is moved back. */
    restore: (name: string) =>
      exclusive(async () => {
        const from = at('past', filename(name.replace(/\.md$/, '')) + '.md')
        const text = (await load(from))?.text
        if (!text) return false
        const title = /^title: (.+)$/m.exec(text)?.[1] ?? name.replace(/ · [\dTZ-]+\.md$/, '')
        // What was saved under this title since then is newer.
        if (await load(at('notes', filename(title) + '.md'))) return 'taken' as const
        const kept = text.replace(/^(---\r?\n)refused: true\r?\n/, '$1')
        await replace(at('notes', filename(title) + '.md'), kept)
        await rm(from)
        return true
      }),
    lines,
    /** One line per memory. The full text is read only when it is needed. */
    brief: async (projectId?: string) => [...(await lines(projectId)).values()].join('\n'),
    async recall(query: string, projectId?: string, max = 5) {
      const rows = relevant(await all(), projectId)
      const wanted = grams(query)
      if (!wanted.size) return []
      const seen = new Map<string, number>()
      const index = rows.map((m) => ({ m, title: grams(m.title), body: grams(m.body) }))
      for (const row of index)
        for (const g of new Set([...row.title, ...row.body])) seen.set(g, (seen.get(g) ?? 0) + 1)
      const scored = index
        .map(({ m, title, body }) => {
          let score = 0
          for (const g of wanted) {
            const rare = Math.log(1 + rows.length / (seen.get(g) ?? rows.length + 1))
            if (title.has(g)) score += 3 * rare
            else if (body.has(g)) score += rare
          }
          return { m, score }
        })
        .filter((r) => r.score > 0)
        .sort((x, y) => y.score - x.score)
        .slice(0, max)
        .map((r) => r.m)
      // Follow links one step: a decision often explains the note it points at.
      for (const title of scored.flatMap((m) => m.links)) {
        const linked = rows.find((m) => m.title === title)
        if (linked && !scored.includes(linked) && scored.length < max + 3) scored.push(linked)
      }
      if (scored.length)
        await exclusive(async () => {
          for (const m of scored) {
            const current = await load(at('notes', m.title + '.md'))
            if (!current) continue
            const fresh = decode(m.title, current.text, current.modified)
            await replace(at('notes', m.title + '.md'), encode({ ...fresh, uses: fresh.uses + 1 }))
          }
        })
      return scored
    },
    journal: (day: string, entry: string) =>
      exclusive(async () => {
        if (forbidden(entry)) return
        const path = at('journal', day + '.md')
        if (((await stat(path).catch(() => null))?.size ?? 0) > 512 * 1024) return
        // Some things are found out later than they happened.
        const earlier = entriesOf(await readFile(path, 'utf8').catch(() => ''))
        const time = (e: string) => /^## (\d\d:\d\d) /.exec(e)?.[1] ?? ''
        const next = earlier.findIndex((e) => time(e) > time(entry))
        if (next < 0) return appendFile(path, entry.trim() + '\n\n', { mode: 0o600 })
        await replace(path, earlier.toSpliced(next, 0, entry.trim() + '\n\n').join(''))
      }),
    async days() {
      const names = await readdir(at('journal')).catch(() => [] as string[])
      return names
        .filter((n) => /^\d{4}-\d\d-\d\d\.md$/.test(n))
        .map((n) => n.slice(0, 10))
        .sort()
    },
    day: async (day: string) =>
      (await readFile(at('journal', z.iso.date().parse(day) + '.md'), 'utf8').catch(() => '')).slice(
        -60000
      ),
    async dreams(): Promise<Dream[]> {
      const names = (await readdir(at('dreams')).catch(() => [] as string[]))
        .filter((n) => n.endsWith('.json'))
        .sort()
        .slice(-30)
      const rows = await Promise.all(
        names.map(async (n) => {
          const file = await load(at('dreams', n))
          try {
            return file && Dream.parse(JSON.parse(file.text))
          } catch {
            return undefined
          }
        })
      )
      return rows.filter((d): d is Dream => !!d)
    },
    saveDream: (dream: Dream) =>
      exclusive(() => replace(at('dreams', dream.date + '.json'), JSON.stringify(dream, null, 1)))
  }
}
export type Vault = ReturnType<typeof vault>

/** What Aibo keeps about the person it talks to. */
export const memoryOf = (ctx: Context, { workspaceId, user }: Actor): Vault =>
  vault(ctx.dataRoot, { workspaceId, userId: user.id })

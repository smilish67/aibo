import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import {
  appendFile,
  lstat,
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
import { everyWay, tr, word } from '@aibo/words'
import { holdsSecret } from '../secrets.ts'
import type { Actor, Context } from '../contract.ts'
import { entriesIn, entriesOf, said, strength, type Entry } from './journal.ts'
import {
  decode,
  encode,
  filename,
  followed,
  linksIn,
  titleFor,
  type Memory,
  type NoteInput
} from './note.ts'
import { Dream, type Change } from './report.ts'
import { search } from './search.ts'

// The folders of a vault are named in the language of the day it was made, and keep that name.
const folders = {
  notes: word('Memory'),
  past: word('Past memories'),
  journal: word('Journal'),
  dreams: word('Dreams')
}
type Folder = keyof typeof folders
const limit = 64 * 1024
/** The report of a night holds every page as it was before. */
const reportLimit = 16 * 1024 * 1024
/** The entries a memory points at. Older ones are still in the journal. */
const kept = 12
/** Passwords and keys are never remembered, whoever asks. */
export const forbidden = holdsSecret

const bare = (body: string) => body.normalize('NFKC').replace(/\s+/g, ' ').trim()
const print = (entry: Entry) => createHash('sha256').update(entry.text).digest('hex').slice(0, 12)
const address = (seen: string) => seen.slice(0, 16)

async function replace(path: string, text: string) {
  const tmp = path + '.' + randomUUID().slice(0, 8) + '.tmp'
  await writeFile(tmp, text, { mode: 0o600, flag: 'wx' })
  await rename(tmp, path)
}
/** Something stands there, whether or not it can be read. */
const taken = async (path: string) => !!(await lstat(path).catch(() => null))
async function load(path: string, most = limit) {
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => undefined)
  if (!fd) return
  try {
    const info = await fd.stat()
    if (!info.isFile() || info.size > most) return
    const all = await fd.readFile('utf8')
    // Some editors begin a file with a mark of its encoding, which is no part of the page.
    const mark = all.startsWith('\uFEFF') ? '\uFEFF' : ''
    return { text: all.slice(mark.length), mark, modified: info.mtime.toISOString() }
  } finally {
    await fd.close()
  }
}

/** Everybody has a memory of their own in every workspace. */
export type Scope = { workspaceId: string; userId: string }
export type Home = { id: string; name: string }
/** What is known about a memory besides its words. */
export type Backing = {
  /** The entries it rests on. They join the ones it already had. */
  seen?: string[]
  confirmed?: boolean
  checked?: boolean
  skill?: string
}
/** Which entries a night has read, by the day they stand under. */
type Progress = { from: string; read: Record<string, string[]> }

const queues = new Map<string, Promise<unknown>>()
/** A past page never changes, so each is read once. Null where nobody refused it. */
const pastPages = new Map<string, Memory | null>()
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
  const named = async (title: string) => (await all()).find((m) => m.title === filename(title))
  /** Whether it would say something else, or count somewhere else. */
  const changes = (known: Memory, input: NoteInput, projectId?: string) =>
    bare(known.body) !== bare(input.body) ||
    known.kind !== input.kind ||
    (known.when ?? '') !== (input.when ?? '') ||
    known.projectId !== projectId
  function pastName(title: string) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    return filename(title).slice(0, 48).trim() + ' · ' + stamp + '.md'
  }
  /** The same, under the title it can have. */
  const titled = async (input: NoteInput, project?: Home, from?: Home | null) => ({
    ...input,
    title: titleFor(await all(), input.title, input.everywhere ? undefined : project, from)
  })
  /** An open question about what was taken away must not bring it back. */
  async function withdraw({ title, body }: Memory) {
    for (const night of await dreams()) {
      const { question } = night
      if (question?.status !== 'pending') continue
      const { note } = question
      if (filename(note.title) !== title && bare(note.body) !== bare(body)) continue
      await keepDream({ ...night, question: { ...question, status: 'dismissed' } })
    }
  }
  async function retire(title: string, refused = false) {
    const path = at('notes', filename(title) + '.md')
    const file = await load(path)
    if (!file) return
    const name = pastName(title)
    if (refused) await replace(path, file.mark + file.text.replace(/^---\r?\n/, '---\nrefused: true\n'))
    await rename(path, at('past', name))
    const page = decode(filename(title), file.text, file.modified)
    if (refused || page.guess) await withdraw(page)
    return { name, text: file.text }
  }
  async function put(
    wish: NoteInput,
    project: Home | undefined,
    { seen = [], confirmed, checked, skill, guess = false }: Backing & { guess?: boolean }
  ) {
    const input = await titled(wish, project)
    if (forbidden([input.title, input.body, input.when ?? '', ...seen].join('\n'))) return
    const now = new Date().toISOString()
    const { title } = input
    const path = at('notes', title + '.md')
    const previous = await named(title)
    const was = previous && (await load(path))?.text
    if (previous && !guess) await retire(title)
    // What can't be read as a memory is put away as it is, not written over.
    if (!previous && (await taken(path))) await rename(path, at('past', pastName(title)))
    const owner = input.everywhere ? undefined : project
    const memory: Memory = {
      id: previous?.id ?? 'm-' + randomUUID(),
      title,
      kind: input.kind,
      project: owner?.name,
      projectId: owner?.id,
      when: input.when,
      skill: skill ?? previous?.skill,
      created: previous?.created ?? now,
      updated: now,
      // Their yes was for what it said then.
      confirmed:
        !guess && (!!confirmed || (!!previous?.confirmed && !changes(previous, input, owner?.id))),
      guess,
      checked: !!confirmed || !!checked,
      seen: [...new Set([...(previous?.seen ?? []), ...seen])].sort().slice(-kept),
      body: input.body.trim(),
      links: linksIn(input.body)
    }
    await replace(path, encode(memory))
    return { memory, previous, was }
  }
  /** The pages a person turned down or had forgotten, latest first. */
  async function* turnedDown() {
    const names = (await readdir(at('past')).catch(() => [] as string[]))
      .filter((n) => n.endsWith('.md'))
      .sort((a, b) => b.slice(b.lastIndexOf(' · ')).localeCompare(a.slice(a.lastIndexOf(' · '))))
    for (const name of names) {
      const path = at('past', name)
      let page = pastPages.get(path)
      if (page === undefined) {
        const file = await load(path)
        if (!file) continue
        const title = /^title: (.+)$/m.exec(file.text)?.[1] ?? name
        page = /^---\r?\nrefused: true\r?\n/.test(file.text)
          ? decode(title, file.text, file.modified)
          : null
        pastPages.set(path, page)
      }
      if (page) yield page
    }
  }
  const relevant = (rows: Memory[], projectId?: string) =>
    rows.filter((m) => !m.projectId || m.projectId === projectId)
  const weight = { preference: 3, lesson: 2.5, decision: 2, fact: 1 }
  function useful(m: Memory, now: number) {
    return (
      weight[m.kind] +
      (m.confirmed ? 2 : 0) +
      (m.projectId ? 1.5 : 0) +
      Math.min(1.5, strength(m.seen) / 2) +
      2 * Math.exp(-(now - Date.parse(m.updated)) / (30 * 86400000))
    )
  }
  const dayFile = (day: string) => at('journal', z.iso.date().parse(day) + '.md')
  const written = async (day: string) =>
    entriesIn(day, await readFile(dayFile(day), 'utf8').catch(() => ''))
  async function days() {
    const names = await readdir(at('journal')).catch(() => [] as string[])
    return names
      .filter((n) => /^\d{4}-\d\d-\d\d\.md$/.test(n))
      .map((n) => n.slice(0, 10))
      .sort()
  }
  async function dreams(): Promise<Dream[]> {
    const names = (await readdir(at('dreams')).catch(() => [] as string[]))
      .filter((n) => n.endsWith('.json'))
      .sort()
      .slice(-30)
    const rows = await Promise.all(
      names.map(async (n) => {
        const file = await load(at('dreams', n), reportLimit)
        try {
          return file && Dream.parse(JSON.parse(file.text))
        } catch {
          return undefined
        }
      })
    )
    return rows.filter((d): d is Dream => !!d)
  }
  const progressFile = join(root, '..', 'read.json')
  const keepDream = (dream: Dream) =>
    replace(at('dreams', dream.date + '.json'), JSON.stringify(dream, null, 1))
  /** Set once the rules of an earlier version came in. */
  const moved = join(root, '..', 'moved')
  async function progress(): Promise<Progress> {
    try {
      return JSON.parse(await readFile(progressFile, 'utf8'))
    } catch {
      // Before there was this list, a night read whole days. It has to be settled where the reading
      // stood before this night leaves its own report.
      const start: Progress = { from: (await dreams()).at(-1)?.date ?? '', read: {} }
      await replace(progressFile, JSON.stringify(start))
      return start
    }
  }
  return {
    root,
    list: () => ready().then(all),
    /** Somebody said or wrote this. */
    save: (input: NoteInput, project?: Home, backing: Backing = {}) =>
      exclusive(() => put(input, project, backing)),
    /** Aibo keeps something during a conversation. What the person confirmed changes only where their
     * own words say so. */
    remember: (input: NoteInput, project: Home | undefined, seen: string[], theirs: boolean) =>
      exclusive(async () => {
        const page = await titled(input, project, project ?? null)
        const known = await named(page.title)
        const projectId = page.everywhere ? undefined : project?.id
        if (!theirs && known?.confirmed && changes(known, page, projectId)) return 'confirmed' as const
        return put(page, project, { seen })
      }),
    /** Something nobody said. What was seen again makes it stronger. */
    guess: (input: NoteInput, project: Home | undefined, seen: string[], backing: Backing = {}) =>
      exclusive(async () => {
        const page = await titled(input, project)
        const known = await named(page.title)
        if (known && !known.guess) return
        const nothingNew = seen.every((entry) => known?.seen.includes(entry))
        if (known?.body === input.body.trim() && known.when === input.when && nothingNew) return
        return put(page, project, { ...backing, seen, guess: true })
      }),
    /** The person says whether a guess is right. A wrong one is not made again. With a body, the
     * answer is only about the guess that says just that. */
    settle: (title: string, right: boolean, about?: string) =>
      exclusive(async () => {
        const known = await named(title)
        if (!known?.guess || (about !== undefined && bare(known.body) !== bare(about))) return
        const { kind, body, when, project = '', projectId } = known
        if (!right) return retire(title, true)
        await put(
          { title, kind, body, when, everywhere: !projectId },
          projectId ? { id: projectId, name: project } : undefined,
          { confirmed: true }
        )
        return {}
      }),
    /** It says what its evidence says. */
    check: (title: string) =>
      exclusive(async () => {
        const known = await named(title)
        if (known) await replace(at('notes', known.title + '.md'), encode({ ...known, checked: true }))
      }),
    /** The evidence of a page that said the same. */
    join: (title: string, seen: string[]) =>
      exclusive(async () => {
        const known = await named(title)
        if (!known) return false
        const all = [...new Set([...known.seen, ...seen])].sort().slice(-kept)
        await replace(at('notes', known.title + '.md'), encode({ ...known, seen: all }))
        return true
      }),
    async refused(max = 40) {
      const out: { title: string; body: string }[] = []
      for await (const { title, body } of turnedDown()) if (out.push({ title, body }) >= max) break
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
    /** Whether anybody has ever used it. Looking does not begin one. */
    begun: () => existsSync(root),
    moved: () => existsSync(moved),
    /** Rules the person had confirmed before there was this memory. They come in once, and what the
     * person has changed or thrown away since stays that way. */
    moveIn: (rules: { body: string; project?: Home }[]) =>
      exclusive(async () => {
        const names = (await readdir(at('past'))).filter((n) => n.endsWith('.md'))
        const past = await Promise.all(names.map((name) => load(at('past', name))))
        const known = [...(await all()), ...past.map((page) => decode('', page?.text ?? '', ''))]
        for (const { body, project } of rules) {
          const title = filename(body.slice(0, 60))
          if (known.some((m) => bare(m.body) === bare(body)) || (await named(title))) continue
          const note = { title, kind: 'preference' as const, body, everywhere: !project }
          await put(note, project, { confirmed: true })
        }
        await writeFile(moved, '', { mode: 0o600 })
      }),
    /** Undo for a removed note. The archived copy is moved back. */
    restore: (name: string) =>
      exclusive(async () => {
        const from = at('past', filename(name.replace(/\.md$/, '')) + '.md')
        const text = (await load(from))?.text
        if (!text) return false
        const title = /^title: (.+)$/m.exec(text)?.[1] ?? name.replace(/ · [\dTZ-]+\.md$/, '')
        // What was saved under this title since then is newer.
        if (await taken(at('notes', filename(title) + '.md'))) return 'taken' as const
        const page = text.replace(/^(---\r?\n)refused: true\r?\n/, '$1')
        await replace(at('notes', filename(title) + '.md'), page)
        await rm(from)
        return true
      }),
    /** Takes back one change of a night, unless the page was changed again or confirmed since. Says
     * whether it did. */
    revert: (change: Change) =>
      exclusive(async () => {
        const known = await named(change.title)
        const path = at('notes', filename(change.title) + '.md')
        const since = known?.confirmed || known?.body !== change.after?.trim()
        if (change.op === 'archive' ? await taken(path) : since) return false
        if (change.was !== undefined) await replace(path, change.was)
        else await retire(change.title)
        return true
      }),
    /** What Aibo goes by in a project, the most useful first. */
    async standing(projectId?: string) {
      const now = Date.now()
      return relevant(await all(), projectId)
        .filter(followed)
        .sort((x, y) => useful(y, now) - useful(x, now))
    },
    /** The memories that fit these words best. */
    async recall(query: string, projectId?: string, max = 5) {
      const rows = relevant(await all(), projectId)
      const found = search(
        rows.map((item) => ({ item, title: item.title + ' ' + (item.when ?? ''), text: item.body })),
        query
      )
        .slice(0, max)
        .map(({ item }) => item)
      // Follow links one step: a decision often explains the note it points at.
      for (const title of found.flatMap((m) => m.links)) {
        const linked = rows.find((m) => m.title === title)
        if (linked && !found.includes(linked) && found.length < max + 3) found.push(linked)
      }
      return found
    },
    /** What happened, straight from the journal: the entries that fit best, or a stretch of days. */
    async history({ query, from, to }: { query?: string; from?: string; to?: string }, max = 6) {
      const stretch = (await days()).filter((d) => (!from || d >= from) && (!to || d <= to)).slice(-400)
      // What the person had forgotten is not dug up again.
      const buried = new Set<string>()
      for await (const { seen } of turnedDown()) for (const entry of seen) buried.add(address(entry))
      const entries = (await Promise.all(stretch.map(written)))
        .flat()
        .filter(({ day, time }) => !buried.has(day + ' ' + time))
      if (!query) return entries
      return search(
        entries.map((item) => ({ item, title: said(item).join(' '), text: item.text })),
        query
      )
        .slice(0, max)
        .map(({ item }) => item)
    },
    journal: (day: string, entry: string) =>
      exclusive(async () => {
        if (forbidden(entry)) return
        const path = dayFile(day)
        if (((await stat(path).catch(() => null))?.size ?? 0) > 512 * 1024) return
        // Some things are found out later than they happened.
        const earlier = entriesOf(await readFile(path, 'utf8').catch(() => ''))
        const time = (e: string) => /^## (\d\d:\d\d) /.exec(e)?.[1] ?? ''
        const next = earlier.findIndex((e) => time(e) > time(entry))
        if (next < 0) return appendFile(path, entry.trim() + '\n\n', { mode: 0o600 })
        await replace(path, earlier.toSpliced(next, 0, entry.trim() + '\n\n').join(''))
      }),
    days,
    day: async (day: string) => (await readFile(dayFile(day), 'utf8').catch(() => '')).slice(-60000),
    /** The entries behind these lines of evidence. */
    async behind(seen: string[]) {
      const places = new Set(seen.map(address))
      const dates = [...new Set(seen.map((entry) => entry.slice(0, 10)))]
      const entries = await Promise.all(
        dates.filter((day) => z.iso.date().safeParse(day).success).map(written)
      )
      return entries.flat().filter(({ day, time }) => places.has(day + ' ' + time))
    },
    /** What no night has read yet and what one has, of the days from the one to before the other. */
    pages: (from: string, before: string) =>
      exclusive(async () => {
        const done = await progress()
        const entries = await Promise.all(
          (await days()).filter((day) => day >= from && day < before).map(written)
        )
        const read = (e: Entry) => e.day < done.from || !!done.read[e.day]?.includes(print(e))
        const rows = entries.flat()
        return { unread: rows.filter((e) => !read(e)), read: rows.filter(read) }
      }),
    /** These were read. Days before the first one count as done. */
    markRead: (entries: Entry[], from: string) =>
      exclusive(async () => {
        const done = await progress()
        for (const entry of entries)
          done.read[entry.day] = [...new Set([...(done.read[entry.day] ?? []), print(entry)])]
        const read = Object.fromEntries(Object.entries(done.read).filter(([day]) => day >= from))
        await replace(
          progressFile,
          JSON.stringify({ from: from > done.from ? from : done.from, read } satisfies Progress)
        )
      }),
    dreams,
    saveDream: (dream: Dream) => exclusive(() => keepDream(dream)),
    /** What the person says to the question of a morning. It counts once, and it is about the words that
     * were shown: whatever they wrote under this title since is newer. */
    answer: (date: string, yes: boolean) =>
      exclusive(async () => {
        const night = (await dreams()).find((d) => d.date === date)
        const question = night?.question
        if (!night || question?.status !== 'pending') return false
        const { note, project = '', projectId, seen, was } = question
        const known = await named(note.title)
        const says = (body?: string) => body !== undefined && bare(known?.body ?? '') === bare(body)
        if (!yes) {
          if (known?.guess && says(note.body)) await retire(note.title, true)
        } else if (known && !known.guess && known.confirmed && !says(note.body) && !says(was))
          return false
        else
          await put(note, projectId ? { id: projectId, name: project } : undefined, {
            confirmed: true,
            seen
          })
        await keepDream({
          ...night,
          question: { ...question, status: yes ? 'accepted' : 'dismissed' }
        })
        return true
      })
  }
}
export type Vault = ReturnType<typeof vault>

/** What Aibo keeps about the person it talks to. */
export const memoryOf = (ctx: Context, { workspaceId, user }: Actor): Vault =>
  vault(ctx.dataRoot, { workspaceId, userId: user.id })

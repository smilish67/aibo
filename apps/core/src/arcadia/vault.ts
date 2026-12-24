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
import { basename, dirname, join, resolve } from 'node:path'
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
  labelled,
  linksIn,
  pageOf,
  sameTitle,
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

export async function replace(path: string, text: string) {
  // A name of its own, since the one of the page may be as long as a name can be.
  const tmp = join(dirname(path), randomUUID() + '.tmp')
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

// A page that was turned down says so at its head, with the name of its file, until it is restored.
// One that had no header gets one that is taken off again as a whole.
const added = /^---\nrefused: true\nfile: (.*)\ntitle: .*\nbare: true\n---\n/
const marking = /^---(\r?\n)refused: true\r?\n(?:file: (.*)\r?\n)?/
function turnDown(text: string, file: string) {
  const name = file.replace(/[\r\n]+/g, ' ')
  if (/^---\r?\n[\s\S]*?\r?\n---\r?\n?/.test(text))
    return text.replace(/^---(\r?\n)/, (_, end) => `---${end}refused: true${end}file: ${name}${end}`)
  return `---\nrefused: true\nfile: ${name}\ntitle: ${name}\nbare: true\n---\n` + text
}
/** The page as it was before it was turned down, and the name its file had. */
function takenBack(text: string) {
  const bare = added.exec(text)
  if (bare) return { page: text.slice(bare[0].length), file: bare[1] }
  const head = marking.exec(text)
  return head
    ? { page: '---' + head[1] + text.slice(head[0].length), file: head[2] }
    : { page: text, file: undefined }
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
        .map(async (name): Promise<Memory | undefined> => {
          const file = await load(at('notes', name))
          const stem = name.slice(0, -3)
          return file && { ...decode(stem.normalize('NFC'), file.text, file.modified), file: stem }
        })
    )
    return rows.filter((row): row is Memory => !!row)
  }
  const named = async (title: string) => pageOf(await all(), title)
  const pathOf = (page: Memory) => at('notes', (page.file ?? filename(page.title)) + '.md')
  /** The name in a folder that is this one, however its letters are put together. */
  async function listed(folder: Folder, name: string) {
    const wanted = name.normalize('NFC')
    const names = await readdir(at(folder)).catch(() => [] as string[])
    return names.find((n) => n === name) ?? names.find((n) => n.normalize('NFC') === wanted)
  }
  /** Whether it would say something else, or count somewhere else. */
  const changes = (known: Memory, input: NoteInput, projectId?: string) =>
    bare(known.body) !== bare(input.body) ||
    known.kind !== input.kind ||
    (known.when ?? '') !== (input.when ?? '') ||
    known.projectId !== projectId
  function pastName(file: string) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    return Array.from(file).slice(0, 48).join('').trim() + ' · ' + stamp + '.md'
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
      if (!sameTitle(note.title, title) && bare(note.body) !== bare(body)) continue
      await keepDream({ ...night, question: { ...question, status: 'dismissed' } })
    }
  }
  async function retire(page: Memory, refused = false) {
    const path = pathOf(page)
    const file = await load(path)
    if (!file) return
    const stem = page.file ?? filename(page.title)
    const name = pastName(stem)
    if (refused) await replace(path, file.mark + turnDown(file.text, stem))
    await rename(path, at('past', name))
    if (refused || page.guess) await withdraw(page)
    return { name, text: file.text, file: stem }
  }
  async function put(
    wish: NoteInput,
    project: Home | undefined,
    { seen = [], confirmed, checked, skill, guess = false }: Backing & { guess?: boolean }
  ) {
    const input = await titled(wish, project)
    if (forbidden([input.title, input.body, input.when ?? '', ...seen].join('\n'))) return
    const now = new Date().toISOString()
    const previous = await named(input.title)
    const title = previous?.title ?? filename(input.title)
    const file = previous?.file ?? title
    const path = at('notes', file + '.md')
    const was = previous && (await load(path))?.text
    if (previous && !guess) await retire(previous)
    // What can't be read as a memory is put away as it is, not written over.
    if (!previous && (await taken(path))) await rename(path, at('past', pastName(file)))
    const owner = input.everywhere ? undefined : project
    const memory: Memory = {
      id: previous?.id ?? 'm-' + randomUUID(),
      title,
      file,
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
        const turned = added.test(file.text) || marking.test(file.text)
        const title = takenBack(file.text).file ?? /^title: (.+)$/m.exec(file.text)?.[1] ?? name
        page = turned ? decode(title.normalize('NFC'), file.text, file.modified) : null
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
  /** What Aibo goes by in a project, the most useful first. */
  async function standing(projectId?: string) {
    const now = Date.now()
    return relevant(await all(), projectId)
      .filter(followed)
      .sort((x, y) => useful(y, now) - useful(x, now))
  }
  const fitting = (rows: Memory[], query: string) =>
    search(
      rows.map((item) => ({ item, title: item.title + ' ' + (item.when ?? ''), text: item.body })),
      query
    ).map(({ item }) => item)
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
        if (!right) return retire(known, true)
        await put(
          { title: known.title, kind, body, when, everywhere: !projectId },
          projectId ? { id: projectId, name: project } : undefined,
          { confirmed: true }
        )
        return {}
      }),
    /** It says what its evidence says. */
    check: (title: string) =>
      exclusive(async () => {
        const known = await named(title)
        if (known) await replace(pathOf(known), encode({ ...known, checked: true }))
      }),
    /** The evidence of a page that said the same. */
    join: (title: string, seen: string[]) =>
      exclusive(async () => {
        const known = await named(title)
        if (!known) return false
        const all = [...new Set([...known.seen, ...seen])].sort().slice(-kept)
        await replace(pathOf(known), encode({ ...known, seen: all }))
        return true
      }),
    async refused(max = 40) {
      const out: { title: string; body: string; projectId?: string }[] = []
      for await (const { title, body, projectId } of turnedDown())
        if (out.push({ title, body, projectId }) >= max) break
      return out
    },
    archive: (title: string) =>
      exclusive(async () => {
        const page = await named(title)
        return page && retire(page)
      }),
    /** The person wants it gone. A copy under another title goes too, and no night brings it back. */
    forget: (title: string) =>
      exclusive(async () => {
        const known = await all()
        const wanted = pageOf(known, title)
        if (!wanted) return
        const gone = await retire(wanted, true)
        for (const m of known)
          if (m !== wanted && bare(m.body) === bare(wanted.body)) await retire(m, true)
        return gone && { ...gone, title: wanted.title }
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
        const found = await listed('past', name.endsWith('.md') ? name : name + '.md')
        if (!found) return false
        const from = at('past', found)
        const file = await load(from)
        if (!file?.text) return false
        const back = takenBack(file.text)
        const title =
          back.file ?? /^title: (.+)$/m.exec(file.text)?.[1] ?? found.replace(/ · [\dTZ-]+\.md$/, '')
        const stem = back.file && basename(back.file) === back.file ? back.file : filename(title)
        const path = at('notes', stem + '.md')
        // What was saved under this title since then is newer.
        if ((await named(title)) || (await taken(path))) return 'taken' as const
        await replace(path, file.mark + back.page)
        await rm(from)
        return true
      }),
    /** Takes back one change of a night, unless the page was changed again or confirmed since. Says
     * whether it did. */
    revert: (change: Change) =>
      exclusive(async () => {
        const pages = await all()
        if (change.op === 'archive') {
          // Letter for letter: one of two that differ in capitals only was folded into the other.
          const stem = change.file && basename(change.file) === change.file ? change.file : undefined
          const path = at('notes', (stem ?? filename(change.title)) + '.md')
          if (pages.some((m) => m.title === change.title) || (await taken(path))) return false
          if (change.was !== undefined) await replace(path, change.was)
          return true
        }
        const known = pageOf(pages, change.title)
        if (!known || known.confirmed || known.body !== change.after?.trim()) return false
        if (change.was !== undefined) await replace(pathOf(known), change.was)
        else await retire(known)
        return true
      }),
    standing,
    /** Those of them that these words touch, the likeliest first. */
    fitting,
    /** What goes along when something is made: of what Aibo goes by, the likely ones first, as many as
     * there is room for. */
    async along(words: string, projectId: string | undefined, skills: string[], room = 1500) {
      const rows = await standing(projectId)
      const fit = new Set(fitting(rows, words).slice(0, 6))
      const rank = (m: Memory) => {
        if (m.skill && skills.includes(m.skill)) return 0
        if (fit.has(m)) return 1
        if (m.kind === 'preference' || m.kind === 'lesson') return m.when ? 3 : 2
      }
      const chosen = rows.filter((m) => rank(m) !== undefined).sort((x, y) => rank(x)! - rank(y)!)
      const end = chosen.findIndex((m, i) => (room -= labelled(m, 'm' + (i + 1)).length) < 0)
      return end < 0 ? chosen : chosen.slice(0, end)
    },
    /** The memories that fit these words best. */
    async recall(query: string, projectId?: string, max = 5) {
      const rows = relevant(await all(), projectId)
      const found = fitting(rows, query).slice(0, max)
      // Follow links one step: a decision often explains the note it points at.
      for (const title of found.flatMap((m) => m.links)) {
        const linked = pageOf(rows, title)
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
          if (known?.guess && says(note.body)) await retire(known, true)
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

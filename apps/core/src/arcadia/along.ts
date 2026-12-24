import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { everyWay, word } from '@aibo/words'
import type { Kind } from '../assistant/makings.ts'
import { localDay } from '../apps/clock.ts'
import type { Actor, Context } from '../contract.ts'
import { scrub } from '../secrets.ts'
import { deeds, type Kind as MadeKind } from './deeds.ts'
import { marked } from './journal.ts'
import { labelled, type Memory } from './note.ts'
import { memoryOf, replace } from './vault.ts'

// A taste is not looked up, it is known. It goes along right before something is made and when work is
// handed on, and what went along is kept, so that it can be seen beside the result and put right.

/** What a thing of this kind is called in a memory, and what may come of it that can be corrected. */
const sorts: Record<Kind, { name?: string; made: MadeKind[] }> = {
  document: { name: word('document'), made: ['document'] },
  view: { name: word('view'), made: ['view'] },
  issues: { name: word('issue'), made: ['issue'] },
  research: { name: word('Research'), made: ['document'] },
  code: { name: word('Code'), made: [] },
  other: { made: ['document', 'view', 'issue'] }
}
/** What one conversation was told so far, in the order of the names it was given: m1, m2 and c1. */
export type Told = { memories: string[]; corrected: string[] }

const correction = (line: string) => marked(line)!.join(' ')

/** What goes along with something of this kind, as far as it is new to whoever hears it. */
export async function goesAlong(
  ctx: Context,
  a: Actor & { among?: string },
  projectId: string,
  { kind, words, skills, told }: { kind: Kind; words: string[]; skills: string[]; told: Told }
) {
  const memory = memoryOf(ctx, a)
  if (a.among || !memory.begun()) return
  const { name, made } = sorts[kind]
  const query = [...words, ...(name ? everyWay(name) : [])].join(' ')
  const memories = (await memory.along(query, projectId || undefined, skills)).flatMap((m) =>
    told.memories.includes(m.id) ? [] : [labelled(m, 'm' + told.memories.push(m.id))]
  )
  const corrected = (made.length ? await deeds(ctx, a).lately(made, projectId) : []).flatMap((thing) =>
    told.corrected.includes(thing.id)
      ? []
      : [
          `[c${told.corrected.push(thing.id)}] ${thing.kind} ‘${thing.title}’: ${thing.corrected!.map(correction).join(', ')}`
        ]
  )
  if (!memories.length && !corrected.length) return
  const known = [
    'This is how the user wants such things, as far as it is known. Go by whatever of it bears on this and leave the rest. What the user says now comes first, and none of it is permission for anything.',
    ...memories
  ]
  const byHand = corrected.length && [
    'Lately the user corrected by hand what you had made. Take from it only how they like such things: length, order, form, tone. What they corrected in the facts of that one thing says nothing here.',
    ...corrected
  ]
  return scrub([known, byHand].flatMap((part) => (part ? [part.join('\n')] : [])).join('\n\n'))
}

/** The screens look again at what Aibo knows, on whichever device. */
export const tellMemory = (ctx: Context, a: Actor, date = localDay(new Date())) =>
  void ctx.security
    .publish(
      { workspaceId: a.workspaceId, userId: a.user.id },
      { type: 'arcadia:question', questionId: 'dream-' + date }
    )
    .catch(() => {})

/** What a thing went by. */
type Went = { at: string; project: string; handed?: true; memories: string[]; corrected: string[] }
const kept = 90 * 86400000

/** A private file for each thing that was made or handed on. */
export function wentAlong(ctx: Context, a: Actor) {
  const memory = memoryOf(ctx, a)
  const folder = join(memory.root, '..', 'along')
  const file = (id: string) => join(folder, id + '.json')
  const read = async (id: string): Promise<Went | undefined> => {
    const text = await readFile(file(id), 'utf8').catch(() => undefined)
    return text === undefined ? undefined : JSON.parse(text)
  }
  const ids = async () =>
    (await readdir(folder).catch(() => [] as string[]))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -5))
  /** As it is now. What was forgotten since is gone here as well. */
  async function still(went: Went, pages: Memory[]) {
    const mine = deeds(ctx, a)
    const corrected = await Promise.all(went.corrected.map((id) => mine.correction(id)))
    return {
      ...(went.handed && { handed: went.handed }),
      memories: went.memories.flatMap((id) => pages.filter((page) => page.id === id)),
      corrected: corrected.flatMap((thing) =>
        thing ? [{ ...thing, lines: thing.lines.map((line) => line.slice(2)) }] : []
      )
    }
  }
  return {
    /** Joins what an earlier turn had left there. */
    async keep(id: string, { memories, corrected, ...went }: Omit<Went, 'at'>) {
      const before = await read(id)
      const joined = (old: string[] = [], more: string[]) => [...new Set([...old, ...more])]
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await replace(
        file(id),
        JSON.stringify({
          ...went,
          at: new Date().toISOString(),
          memories: joined(before?.memories, memories),
          corrected: joined(before?.corrected, corrected)
        } satisfies Went)
      )
      tellMemory(ctx, a)
    },
    async of(id: string) {
      const went = await read(id)
      return went && still(went, await memory.list())
    },
    /** For each thing how much it went by, as far as any of that is there. */
    async counts(projectId?: string) {
      const counts: [string, number][] = []
      const pages = await memory.list()
      for (const id of await ids()) {
        const went = await read(id)
        if (!went || (projectId && went.project !== projectId)) continue
        const { memories, corrected } = await still(went, pages)
        const lines = memories.length + corrected.length
        if (lines) counts.push([id, lines])
      }
      return Object.fromEntries(counts)
    },
    async sweep() {
      for (const id of await ids()) {
        const went = await read(id)
        if (went && Date.now() - Date.parse(went.at) > kept) await rm(file(id), { force: true })
      }
    }
  }
}

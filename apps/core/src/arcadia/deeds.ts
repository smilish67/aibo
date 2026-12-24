import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { locale, tr, word } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { localDay, localTime } from '../apps/clock.ts'
import type { Actor, Context } from '../contract.ts'
import { readSnapshot } from '../desk/snapshots.ts'
import { embedded } from '../desktop/host.ts'
import { noted, type Mark } from './journal.ts'
import { memoryOf } from './vault.ts'

// People seldom say what they like. They show it: they delete a page, shorten a heading, keep the
// one with the table. Core remembers how Aibo left a thing and compares. What the person did goes
// into the journal of the day in plain words, next to what they said, and is read again at night.

const kinds = {
  document: word('document'),
  note: word('note'),
  view: word('view'),
  issue: word('issue')
}
export type Kind = keyof typeof kinds
type Thing = {
  id: string
  kind: Kind
  project: { id: string; name: string }
  title: string
  text: string
  changed: string
  gone?: string
}
type Made = Omit<Thing, 'changed' | 'gone'> & {
  /** When Aibo made it, and when it last left it to the person. */
  made: string
  left: string
  kept?: boolean
  /** The last lines of what the person changed in it, and when they last did. */
  corrected?: string[]
  correctedAt?: string
}
const day = 86400000

const cut = (text: string, size: number) => {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length > size ? chars.slice(0, size - 1).join('') + '…' : chars.join('')
}
const quote = (text: string) => '“' + cut(text, 120) + '”'
// The night finds a thing again by its title in these marks, whatever the language.
const names = (thing: { title: string; kind: Kind }) =>
  tr('{kind} ‘{title}’', {
    kind: tr(kinds[thing.kind]),
    title: cut(thing.title || tr('Untitled'), 60).replaceAll('’', "'")
  })

/** What kind of writing it was, for whoever wonders why it went or stayed. */
function shape(text: string) {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
  const parts: [string, number][] = [
    [tr('Table'), count(/^\|[\s:|-]+\|$/gm)],
    [tr('Heading'), count(/^#{1,6} /gm)],
    [tr('To-do'), count(/^\s*- \[[ x]\] /gim)],
    [tr('Link'), count(/\]\(https?:/g)]
  ]
  const size = text.replace(/\]\([^)]*\)/g, ']').match(/[\p{L}\p{N}]/gu)?.length ?? 0
  return [
    size ? tr('{size} characters', { size: size.toLocaleString(locale()) }) : '',
    ...parts.map(([name, n]) => (n ? tr('{name} ×{n}', { name, n }) : ''))
  ].filter(Boolean)
}
function age(from: string, to: string) {
  const minutes = Math.max(0, Date.parse(to) - Date.parse(from)) / 60000
  if (minutes < 60) return tr('{max} min', { max: Math.max(1, Math.round(minutes)) })
  return minutes < 1440
    ? tr('{round} h', { round: Math.round(minutes / 60) })
    : tr('{round} {round/day/days}', { round: Math.round(minutes / 1440) })
}

/** Ticking a box is work, not a correction. */
const rows = (text: string) =>
  text
    .split('\n')
    .map((row) =>
      row
        .replace(/^(\s*- )\[[ x]\]/i, '$1[ ]')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
function narrow(before: string, after: string) {
  const [a, b] = [Array.from(before), Array.from(after)]
  const short = Math.min(a.length, b.length)
  let from = 0
  while (from < short && a[from] === b[from]) from++
  let to = 0
  while (to < short - from && a.at(-1 - to) === b.at(-1 - to)) to++
  if (from + to < short / 2) return
  const part = (x: string[]) => x.slice(Math.max(0, from - 12), x.length - Math.max(0, to - 12)).join('')
  return quote(part(a)) + ' → ' + quote(part(b))
}
/** The lines that went, came and changed. Nothing if it still says the same. */
export function difference(before: string, after: string) {
  const old = new Map<string, number>()
  for (const row of rows(before)) old.set(row, (old.get(row) ?? 0) + 1)
  const added = rows(after).filter((row) => {
    const left = old.get(row) ?? 0
    if (left) old.set(row, left - 1)
    return !left
  })
  const removed = [...old].flatMap(([row, left]) => Array<string>(left).fill(row))
  const changed: string[] = []
  for (const row of [...removed])
    for (const other of added) {
      const pair = narrow(row, other)
      if (!pair) continue
      changed.push(pair)
      removed.splice(removed.indexOf(row), 1)
      added.splice(added.indexOf(other), 1)
      break
    }
  const list = (mark: Mark, items: string[]) =>
    items.length
      ? [
          noted(mark, items.slice(0, 5).join(' / ')) +
            (items.length > 5 ? ' ' + tr('and {note} more', { note: items.length - 5 }) : '')
        ]
      : []
  return [
    ...list('changed', changed),
    ...list('removed', removed.map(quote)),
    ...list('added', added.map(quote))
  ]
}

/** How a thing is right now. */
async function find(ctx: Context, a: Actor, id: string, since = ''): Promise<Thing | undefined> {
  const issue = await ctx.db.one<{
    title: string
    text: string
    changed: string
    gone: string | null
    projectId: string
    project: string
  }>(sql`SELECT i.title,i.description_md AS text,i.updated_at AS changed,t.deleted_at AS gone,
    p.id AS "projectId",p.name AS project FROM issues i JOIN projects p ON p.id=i.project_id
    LEFT JOIN work_trash t ON t.id=i.trash_id WHERE i.id=${id} AND p.workspace_id=${a.workspaceId}`)
  if (issue)
    return {
      id,
      kind: 'issue',
      project: { id: issue.projectId, name: issue.project },
      title: issue.title,
      text: issue.text,
      changed: issue.changed,
      gone: issue.gone ?? undefined
    }
  const card = await ctx.db.one<{
    payload: string
    moved: string
    removed: string | null
    projectId: string
    project: string
    title: string | null
    snapshot: string | null
    plain: string | null
    written: string | null
    archived: string | null
  }>(sql`SELECT b.payload_json AS payload,b.updated_at AS moved,b.removed_at AS removed,
    p.id AS "projectId",p.name AS project,d.title,d.snapshot_b64 AS snapshot,d.plain_text AS plain,
    d.updated_at AS written,d.archived_at AS archived FROM board_cards b
    JOIN projects p ON p.id=b.project_id LEFT JOIN project_documents d ON d.card_id=b.id
    WHERE b.id=${id} AND p.workspace_id=${a.workspaceId}`)
  if (!card) return
  const payload = JSON.parse(card.payload)
  if (payload.window) return
  const base = {
    id,
    project: { id: card.projectId, name: card.project },
    title: card.title ?? String(payload.title ?? ''),
    gone: card.archived ?? card.removed ?? undefined
  }
  if (card.written !== null) {
    // Reading an editor's document takes a moment. One nobody wrote in since has not changed.
    const text =
      since && Date.parse(card.written) <= Date.parse(since)
        ? ''
        : (card.snapshot && (await readSnapshot(ctx, card.snapshot, Infinity))) || card.plain || ''
    return { ...base, kind: 'document', text, changed: card.written }
  }
  if (payload.artifactType === 'view') return { ...base, kind: 'view', text: '', changed: card.moved }
  return typeof payload.text === 'string'
    ? { ...base, kind: 'note', text: payload.text, changed: card.moved }
    : undefined
}

const queues = new Map<string, Promise<unknown>>()
export function deeds(ctx: Context, a: Actor) {
  const memory = memoryOf(ctx, a)
  const folder = join(memory.root, '..', 'made')
  const file = (id: string) => join(folder, id + '.json')
  /** What others changed says nothing about this person, and nobody writes down whose change it was. So
   * on a server only somebody who works by themself is learned from in this way. */
  async function alone() {
    if (embedded()) return true
    const others = await ctx.db.one(sql`SELECT 1 AS yes FROM workspace_members
      WHERE workspace_id=${a.workspaceId} AND user_id<>${a.user.id} AND role<>'guest' LIMIT 1`)
    return !others
  }
  function queued<T>(job: () => Promise<T>): Promise<T | undefined> {
    const next = (queues.get(folder) ?? Promise.resolve())
      .then(job)
      .catch(() => void ctx.app.log.warn({ worker: 'arcadia' }, 'A deed was not noted'))
    queues.set(folder, next)
    return next as Promise<T | undefined>
  }
  const inTurn = <T>(job: () => Promise<T>) => queued(async () => ((await alone()) ? job() : undefined))
  const ids = async () =>
    (await readdir(folder).catch(() => [] as string[]))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -5))
  const known = async (id: string) => {
    const text = await readFile(file(id), 'utf8').catch(() => undefined)
    if (text === undefined) return
    const made = JSON.parse(text) as Made
    // Earlier versions kept the word for it, in Korean.
    const old = { 문서: 'document', 메모: 'note', 뷰: 'view', 이슈: 'issue' } as Record<string, Kind>
    return { ...made, kind: old[made.kind] ?? made.kind }
  }
  async function keep(made: Made) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeFile(file(made.id) + '.tmp', JSON.stringify(made), { mode: 0o600 })
    await rename(file(made.id) + '.tmp', file(made.id))
  }
  const write = (when: string, project: string, lines: string[]) => {
    const time = new Date(when)
    return memory.journal(
      localDay(time),
      [`## ${localTime(time)} ${project || tr('No project')}`, ...lines].join('\n')
    )
  }
  /** Writes down what the person did since Aibo left it. Returns it if it is still there. */
  async function compare(id: string) {
    const made = await known(id)
    if (!made) return
    const now = await find(ctx, a, id, made.left)
    if (!now || now.gone) {
      if (now?.gone)
        await write(now.gone, now.project.name, [
          noted(
            'did',
            tr('deleted {names} ({value})', {
              names: names(made),
              value: [tr('made {age} ago', { age: age(made.made, now.gone) }), ...shape(made.text)].join(
                ' · '
              )
            })
          )
        ])
      await rm(file(id), { force: true })
      return
    }
    if (Date.parse(now.changed) <= Date.parse(made.left)) return made
    const lines = difference(made.text, now.text)
    if (now.title !== made.title)
      lines.unshift(noted('name', quote(made.title) + ' → ' + quote(now.title)))
    if (lines.length)
      await write(now.changed, now.project.name, [
        noted('did', tr('changed {names}', { names: names(made) })),
        ...lines
      ])
    const next = {
      ...made,
      title: now.title,
      text: now.text,
      left: now.changed,
      ...(lines.length && {
        corrected: [...(made.corrected ?? []), ...lines].slice(-6),
        correctedAt: now.changed
      })
    }
    await keep(next)
    return next
  }
  return {
    /** Aibo made or wrote in this, and hands it over. */
    leave: (id: string) =>
      inTurn(async () => {
        const [now, made] = [await find(ctx, a, id), await known(id)]
        if (!now || now.gone || (now.kind === 'document' && !now.text)) return
        const { changed: _, gone: __, ...thing } = now
        const time = new Date().toISOString()
        await keep({ ...made, ...thing, made: made?.made ?? time, left: time })
      }),
    /** What the person corrected by hand in the last month, in things of these kinds: first those of this
     * project, and always the latest first. */
    lately: async (kinds: Kind[], projectId: string) =>
      (await inTurn(async () => {
        const found: Made[] = []
        for (const id of await ids()) {
          const made = await known(id)
          if (!made || !kinds.includes(made.kind)) continue
          if (Date.now() - Date.parse(made.made) > 30 * day) continue
          const now = await compare(id)
          if (now?.corrected) found.push(now)
        }
        const here = ({ project }: Made) => Number(project.id === projectId)
        return found
          .sort((x, y) => here(y) - here(x) || y.correctedAt!.localeCompare(x.correctedAt!))
          .slice(0, 3)
      })) ?? [],
    /** What was corrected in one thing, as far as that still counts. */
    correction: async (id: string) => {
      const made = await known(id)
      if (made?.corrected) return { id, kind: made.kind, title: made.title, lines: made.corrected }
    },
    /** The person did not mean it like that. */
    disown: (id: string) =>
      queued(async () => {
        const made = await known(id)
        if (!made?.corrected) return false
        const { corrected: _, correctedAt: __, ...rest } = made
        await keep(rest)
        return true
      }),
    /** Before Aibo writes in it again, or its own words would pass for the person's. */
    look: (id: string) => inTurn(() => compare(id)),
    /** Aibo took it away itself. That says nothing about the person. */
    drop: (id: string) => inTurn(() => rm(file(id), { force: true })),
    /** The person took back what Aibo did. */
    undone: (summary: string, projectId: string) =>
      inTurn(async () => {
        const project = await ctx.db.one<{ name: string }>(
          sql`SELECT name FROM projects WHERE id=${projectId}`
        )
        await write(new Date().toISOString(), project?.name ?? '', [
          noted('did', tr('took back what Aibo had done ({summary})', { summary }))
        ])
      }),
    /** Everything Aibo made lately, once a day. */
    collect: () =>
      inTurn(async () => {
        const stayed = new Map<string, string[]>()
        const now = new Date().toISOString()
        for (const id of await ids()) {
          const made = await compare(id)
          if (!made) continue
          const old = Date.parse(now) - Date.parse(made.made)
          if (old > 30 * day) await rm(file(made.id), { force: true })
          else if (old > 3 * day && !made.kept) {
            const list = stayed.get(made.project.name) ?? []
            list.push(
              `${names(made)} (${[tr('made {age} ago', { age: age(made.made, now) }), ...shape(made.text)].join(' · ')})`
            )
            stayed.set(made.project.name, list)
            await keep({ ...made, kept: true })
          }
        }
        for (const [project, list] of stayed)
          await write(now, project, [noted('untouched', list.slice(0, 20).join(', '))])
      })
  }
}

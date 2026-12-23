import type { AssistantLink } from '@aibo/protocol'
import { sql, type Query } from '../../../db/connect.ts'
import { localDay } from '../../apps/clock.ts'
import type { Context } from '../../contract.ts'
import { visibleCard } from '../../desk/board.ts'
import { viewsOf } from '../../desk/views.ts'
import { stateName } from '../../work/catalog.ts'
import { list, visible } from '../../work/common.ts'
import { issueLink } from '../issue-link.ts'
import { filesNamed, type Placed } from '../app-files.ts'
import type { Observation } from '../turn.ts'
import { scrub } from '../../secrets.ts'
import { at, size, whoIs } from '../reading.ts'
import type { Running } from '../turn.ts'
import { issueLine, issueRows, type IssueRow } from './lines.ts'
import { called, channelsOf, plain, type Room } from './things.ts'
import { refused } from './tool.ts'

// Issues by any filter, and whatever has some words in it. One list, best first, shown in pages.

type What = 'issues' | 'documents' | 'views' | 'messages' | 'files' | 'channels' | 'projects'
export type Wanted = {
  words?: string
  what?: What
  state?: string
  due?: string
  assignee?: string
  priority?: string[]
  label?: string
  cycle?: string
  module?: string
  channel?: string
  from?: number
}
type Hit = {
  /** 0 the title says exactly this, 1 the title has all the words, 2 only the text. */
  rank: number
  line: string
  links: AssistantLink[]
}

const perPage = 20
/** As many of one kind as are looked at. Beyond that the words have to be narrowed. */
const most = 200
const fold = (text: string) => text.normalize('NFKC').toLowerCase()
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Every word has to be somewhere in one of the columns. */
const holds = (columns: ReturnType<typeof sql>[], words: string[]) =>
  words.length
    ? sql.join(
        words.map((word) => {
          const like = '%' + word.replace(/[!%_]/g, '!$&') + '%'
          return sql`(${sql.join(
            columns.map((column) => sql`lower(${column}) LIKE lower(${like}) ESCAPE '!'`),
            sql` OR `
          )})`
        }),
        sql` AND `
      )
    : sql`1=1`

/** A hit for the title and the text of something, or none when the words are not all to be seen.
 * A covered value is not to be found by guessing it. */
function match(words: string[], title: string, text = '') {
  const titled = fold(title)
  const both = titled + '\n' + fold(text)
  if (!words.every((word) => both.includes(word))) return
  const phrase = words.join(' ')
  const rank = titled === phrase ? 0 : words.every((word) => titled.includes(word)) ? 1 : 2
  return { rank, excerpt: rank === 2 && words.length ? excerpt(text, words) : '' }
}
function excerpt(text: string, words: string[]) {
  const flat = oneLine(text)
  const found = words.map((word) => fold(flat).indexOf(word)).find((index) => index >= 0) ?? 0
  const start = Math.max(0, found - 30)
  const cut = flat.slice(start, found + 60)
  return (start ? '…' : '') + cut + (start + cut.length < flat.length ? '…' : '')
}
const quoted = (text: string) => (text ? ' · “' + text + '”' : '')

type Filter = { where: ReturnType<typeof sql>; refusal?: string; note?: string }

/** One of the names there are, by the whole name or by a clear part of it. */
function named<T extends { name: string }>(rows: T[], wanted: string) {
  const key = plain(wanted)
  const exact = rows.filter((row) => plain(row.name) === key)
  return exact.length || key.length < 2 ? exact : rows.filter((row) => plain(row.name).includes(key))
}
const names = (rows: { name: string }[]) => rows.map((row) => scrub(row.name)).join(', ') || 'none'

const groups = ['backlog', 'unstarted', 'started', 'completed', 'cancelled']
async function issueFilter(
  ctx: Context,
  run: Running,
  wanted: Wanted,
  words: string[]
): Promise<Filter> {
  const { a, p } = run
  const { db } = ctx
  const where = sql`AND 1=1`
  const add = (condition: ReturnType<typeof sql>) => where.append(sql` AND (${condition})`)
  const refusal = (text: string): Filter => ({ where, refusal: text })
  const today = localDay(new Date())
  const open = sql`s.state_group NOT IN ('completed','cancelled')`
  const state = wanted.state && plain(wanted.state)
  // A search for words looks for a thing, finished or not.
  if (!state) {
    if (!words.length) add(open)
  } else if (groups.includes(state)) add(sql`s.state_group=${state}`)
  else if (state !== 'all') {
    const states = await db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM issue_states WHERE project_id=${p} ORDER BY position,id`
    )
    const found = states.filter((row) => [plain(row.name), plain(stateName(row.name))].includes(state))
    if (!found.length)
      return refusal(
        `There is no state “${wanted.state}”. States here: ${names(states.map((row) => ({ name: stateName(row.name) })))}. Or ${groups.join(', ')}, all.`
      )
    add(sql`i.state_id IN (${list(found.map((row) => row.id))})`)
  }
  const { due } = wanted
  const shift = (days: number) =>
    new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10)
  if (due === 'overdue') add(sql`i.due_date<${today} AND ${open}`)
  else if (due === 'none') add(sql`i.due_date IS NULL`)
  else if (due === 'today') add(sql`i.due_date=${today}`)
  else if (due === 'tomorrow') add(sql`i.due_date=${shift(1)}`)
  else if (due === 'this_week' || due === 'next_week') {
    const monday = -((new Date(today).getUTCDay() + 6) % 7) + (due === 'next_week' ? 7 : 0)
    add(sql`i.due_date BETWEEN ${shift(monday)} AND ${shift(monday + 6)}`)
  } else if (due) add(sql`i.due_date=${due}`)

  let note: string | undefined
  const who = wanted.assignee && plain(wanted.assignee)
  if (who === 'nobody')
    add(
      sql`i.assignee_id IS NULL AND NOT EXISTS (SELECT 1 FROM issue_assignees n WHERE n.issue_id=i.id)`
    )
  else if (who) {
    const members = await db.rows<{ id: string; name: string }>(
      sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id
        WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
    )
    const found = who === 'me' ? [{ id: a.user.id, name: a.user.name }] : named(members, who)
    if (!found.length)
      return refusal(`Nobody is called “${wanted.assignee}”. Members: ${names(members)}, me, nobody.`)
    if (found.some((row) => plain(row.name) !== plain(found[0].name)))
      return refusal(`Several are meant by “${wanted.assignee}”: ${names(found)}. Say which.`)
    if (found.length > 1) note = `${found.length} members have this name. Their issues are all here.`
    const ids = list(found.map((row) => row.id))
    add(
      sql`i.assignee_id IN (${ids}) OR EXISTS (SELECT 1 FROM issue_assignees n WHERE n.issue_id=i.id AND n.user_id IN (${ids}))`
    )
  }
  if (wanted.priority) add(sql`i.priority IN (${list(wanted.priority)})`)
  const inGroup = [
    [
      'label',
      'labels',
      (id: string[]) =>
        sql`EXISTS (SELECT 1 FROM issue_labels l WHERE l.issue_id=i.id AND l.label_id IN (${list(id)}))`
    ],
    ['cycle', 'cycles', (id: string[]) => sql`i.cycle_id IN (${list(id)})`],
    ['module', 'modules', (id: string[]) => sql`i.module_id IN (${list(id)})`]
  ] as const
  for (const [key, table, condition] of inGroup) {
    const value = wanted[key]
    if (!value) continue
    const rows = await db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM ${sql.identifier(table)} WHERE project_id=${p} ORDER BY name`
    )
    const found = named(rows, value)
    if (!found.length) return refusal(`There is no ${key} “${value}”. There are: ${names(rows)}.`)
    if (found.some((row) => plain(row.name) !== plain(found[0].name)))
      return refusal(`Several are meant by “${value}”: ${names(found)}. Say which.`)
    add(condition(found.map((row) => row.id)))
  }
  return { where, note }
}

const issueHit = (row: IssueRow, today: string, rank: number, text = ''): Hit => ({
  rank,
  line: issueLine(row, today) + quoted(text),
  links: [issueLink({ id: row.id, issueKey: row.key }, row.title)]
})

/** Issues that have the words, ranked. What came out of a private room is found by its title only:
 * its other words are not shown without a yes. */
async function issuesWith(
  ctx: Context,
  run: Running,
  where: ReturnType<typeof sql>,
  words: string[],
  archived: boolean
) {
  const { a, p } = run
  const { db } = ctx
  const fromPrivate = sql`EXISTS (SELECT 1 FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE m.linked_issue_id=i.id AND c.kind<>'public')`
  const inComments = (word: string) => {
    const like = '%' + word.replace(/[!%_]/g, '!$&') + '%'
    return sql`EXISTS (SELECT 1 FROM issue_comments k WHERE k.issue_id=i.id AND lower(k.body_md) LIKE lower(${like}) ESCAPE '!')`
  }
  const found = sql.join(
    words.map(
      (word) =>
        sql`(${holds([sql`i.issue_key`, sql`i.title`, sql`i.description_md`], [word])} OR ${inComments(word)})`
    ),
    sql` AND `
  )
  const rows = await db.rows<{ id: string; hidden: number; text: string }>(sql`
    SELECT i.id,CASE WHEN ${fromPrivate} THEN 1 ELSE 0 END AS hidden,i.description_md AS text
    FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id
    WHERE i.project_id=${p} AND ${found} ORDER BY i.updated_at DESC,i.id LIMIT ${most}`)
  if (!rows.length) return []
  const comments = await db.rows<{ issue: string; text: string }>(sql`
    SELECT issue_id AS issue,body_md AS text FROM issue_comments
    WHERE issue_id IN (${list(rows.map((row) => row.id))}) ORDER BY created_at`)
  const texts = new Map(
    rows.map((row) => [
      row.id,
      Number(row.hidden)
        ? ''
        : scrub([row.text, ...comments.filter((c) => c.issue === row.id).map((c) => c.text)].join('\n'))
    ])
  )
  const { rows: issues } = await issueRows(db, a, {
    project: p,
    where: sql`${where} AND i.id IN (${list(rows.map((row) => row.id))})`,
    limit: most,
    archived
  })
  const today = localDay(new Date())
  return issues.flatMap((row) => {
    const hit = match(words, row.title, row.key + '\n' + texts.get(row.id))
    return hit ? [issueHit(row, today, hit.rank, hit.excerpt)] : []
  })
}

async function documents(db: Query, run: Running, words: string[]): Promise<Hit[]> {
  const { a, p } = run
  const rows = await db.rows<{ id: string; title: string; text: string; updated: string }>(sql`
    SELECT b.id,d.title,d.plain_text AS text,d.updated_at AS updated FROM project_documents d
    JOIN board_cards b ON b.id=d.card_id WHERE b.project_id=${p} AND b.removed_at IS NULL
    AND d.archived_at IS NULL AND ${visibleCard(a)}
    AND ${holds([sql`d.title`, sql`d.plain_text`], words)}
    ORDER BY d.updated_at DESC,b.id LIMIT ${most}`)
  return rows.flatMap((row) => {
    const title = scrub(row.title)
    const hit = match(words, title, scrub(row.text))
    return hit
      ? [
          {
            rank: hit.rank,
            line: `document “${title}” · changed ${localDay(new Date(row.updated))}${quoted(hit.excerpt)}`,
            links: [{ kind: 'document', projectId: p, id: row.id, label: title.slice(0, 240) }]
          } satisfies Hit
        ]
      : []
  })
}

async function views(ctx: Context, run: Running, words: string[]): Promise<Hit[]> {
  const { a, p } = run
  return (await viewsOf(ctx, a, p)).flatMap((view) => {
    const title = scrub(view.title)
    const hit = match(words, title)
    return hit
      ? [
          {
            rank: hit.rank,
            line: `view “${title}” (${view.id})`,
            links: [{ kind: 'board', projectId: p, id: view.id, label: title.slice(0, 240) }]
          } satisfies Hit
        ]
      : []
  })
}

function channels(rooms: Room[], words: string[]): Hit[] {
  return rooms.flatMap((room) => {
    const hit = match(words, room.name)
    const unread = Number(room.unreadCount)
    return hit
      ? [
          {
            rank: hit.rank,
            line: `channel #${scrub(room.name)}` + (unread ? ` · ${unread} unread` : ''),
            links: [{ kind: 'channel', id: room.id, label: '#' + room.name }]
          } satisfies Hit
        ]
      : []
  })
}

async function projects(db: Query, run: Running, words: string[]): Promise<Hit[]> {
  const rows = await db.rows<{ id: string; name: string }>(
    sql`SELECT id,name FROM projects WHERE workspace_id=${run.a.workspaceId} AND archived_at IS NULL
      ORDER BY name,id`
  )
  return rows.flatMap((row) => {
    const name = scrub(row.name)
    const hit = match(words, name)
    return hit
      ? [
          {
            rank: hit.rank,
            line: `project “${name}”`,
            links: [{ kind: 'project', projectId: row.id, label: name.slice(0, 240) }]
          } satisfies Hit
        ]
      : []
  })
}

async function messages(ctx: Context, run: Running, rooms: Room[], words: string[]): Promise<Hit[]> {
  const { a } = run
  if (!rooms.length) return []
  const rows = await ctx.db.rows<{
    id: string
    room: string
    author: string
    type: string
    at: string
    text: string
  }>(sql`SELECT m.id,c.name AS room,m.author_id AS author,m.author_type AS type,
    m.created_at AS at,m.content_md AS text FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND m.deleted_at IS NULL AND c.id IN (${list(rooms.map((room) => room.id))})
    AND ${holds([sql`m.content_md`], words)} ORDER BY m.created_at DESC,m.id DESC LIMIT ${most}`)
  const nameOf = await whoIs(
    ctx.db,
    a,
    rows.map((row) => row.author)
  )
  return rows.flatMap((row) => {
    const text = scrub(row.text)
    const hit = match(words, '', text)
    if (!hit) return []
    const by = row.type === 'aibo' ? 'you' : row.author === a.user.id ? 'the user' : nameOf(row.author)
    const said = words.length ? excerpt(text, words) : oneLine(text).slice(0, 90)
    return [
      {
        rank: 2,
        line: `message #${scrub(row.room)} · ${by} ${at(row.at)}: ${said} (${row.id})`,
        links: [{ kind: 'thread', id: row.id, label: '#' + row.room }]
      } satisfies Hit
    ]
  })
}

/** Where a file hangs. The name of a private room stays in that room. */
function places({ file, card, issues, document }: Placed) {
  return [
    ...(card ? ['canvas'] : []),
    ...issues.map((issue) => 'issue ' + issue.key),
    ...(file.channel
      ? [file.closed === undefined ? '#' + scrub(file.channel.name) : 'private room']
      : []),
    ...(document ? ['document'] : [])
  ].join(', ')
}
async function files(ctx: Context, run: Running, rooms: Room[], words: string[]): Promise<Hit[]> {
  const { a, p } = run
  const here = new Set(rooms.map((room) => room.id))
  return (await filesNamed(ctx, a, p, words[0])).flatMap((placed) => {
    const { file, card, issues } = placed
    if (file.channel && !here.has(file.channel.id)) return []
    const name = scrub(file.name)
    const hit = match(words, name)
    if (!hit) return []
    const label = name.slice(0, 240)
    return [
      {
        rank: hit.rank,
        line: `file ${name} · ${size(file.size)} · ${places(placed)} (${file.ref})`,
        links: [
          ...(card ? [{ kind: 'board' as const, projectId: p, id: card.id, label }] : []),
          ...issues.map((x) => ({ kind: 'issue' as const, id: x.id, label: x.key })),
          ...(file.message ? [{ kind: 'thread' as const, id: file.message, label }] : [])
        ]
      }
    ]
  })
}

const nothingFound: Observation = { status: 'result', message: 'Nothing like that here.' }

/** One page of a list, and where to go on. */
function shown(run: Running, hits: Hit[], total: number, from: number, note?: string): Observation {
  if (!total) return { ...nothingFound, ...(note ? { message: note } : {}) }
  if (!hits.length)
    return { status: 'result', message: `Nothing from ${from} on. There are ${total} in all.` }
  run.met.push(...hits.flatMap((hit) => hit.links))
  const next = from + hits.length
  const lines = hits.map((hit) => hit.line)
  if (next <= total) lines.push(`${total - next + 1} more. Go on with from ${next}.`)
  return { status: 'result', text: lines.join('\n'), ...(note ? { message: note } : {}) }
}

export async function find(ctx: Context, run: Running, wanted: Wanted): Promise<Observation> {
  const { a, p } = run
  const { db } = ctx
  const { what, channel, from = 1 } = wanted
  const words = [
    ...new Set(
      fold(wanted.words ?? '')
        .split(/\s+/)
        .filter(Boolean)
    )
  ].slice(0, 8)
  const filtered = (
    ['state', 'due', 'assignee', 'priority', 'label', 'cycle', 'module'] as const
  ).filter((key) => wanted[key])
  if (filtered.length && ((what && what !== 'issues') || channel))
    return refused(
      `${filtered.join(', ')} are filters of issues. Leave them out, or ask for issues only.`
    )
  if (channel && what && what !== 'messages')
    return refused('channel is for messages. Leave it out, or ask for messages.')
  const kinds: What[] = channel
    ? ['messages']
    : filtered.length
      ? ['issues']
      : what
        ? [what]
        : words.length
          ? ['issues', 'documents', 'views', 'channels', 'projects', 'files', 'messages']
          : ['issues']
  const anywhere = ['messages', 'channels', 'projects']
  if (!p && !kinds.some((kind) => anywhere.includes(kind)))
    return refused('Open or create a project first.')
  const has = (kind: What) => kinds.includes(kind) && (!!p || anywhere.includes(kind))

  const rooms = (await channelsOf(ctx, run)).filter(
    (room) => !room.archivedAt && (!room.projectId || room.projectId === p)
  )
  let searched = rooms.filter((room) => room.kind === 'public')
  let note: string | undefined
  if (channel) {
    searched = rooms.filter((room) => plain(room.name) === plain(channel))
    if (!searched.length)
      return refused(
        `There is no channel “${channel}”. Channels here: ${names(rooms.filter((room) => !room.kind.endsWith('dm')))}.`
      )
    // A private room is opened for Aibo by the person.
    const closed = searched
      .filter((room) => room.kind !== 'public')
      .map((room) => ({ id: room.id, name: called(room), room: room.id }))
    if (closed.length && !(await run.input.reading.permit('channel', closed)))
      return refused('The user does not want this conversation to be read.')
  } else if (has('messages') && rooms.length > searched.length)
    note = 'Messages of private rooms are searched only when channel names one.'

  let hits: Hit[] = []
  if (has('issues')) {
    const filter = await issueFilter(ctx, run, wanted, words)
    if (filter.refusal) return refused(filter.refusal)
    note = filter.note ?? note
    const archived = plain(wanted.state ?? '') === 'all'
    if (words.length) hits = await issuesWith(ctx, run, filter.where, words, archived)
    else if (kinds.length === 1) {
      const today = localDay(new Date())
      const { rows, total } = await issueRows(db, a, {
        project: p,
        where: filter.where,
        limit: perPage,
        offset: from - 1,
        archived
      })
      return shown(
        run,
        rows.map((row) => issueHit(row, today, 0)),
        total,
        from,
        note
      )
    }
  }
  if (has('documents')) hits.push(...(await documents(db, run, words)))
  if (has('views')) hits.push(...(await views(ctx, run, words)))
  if (has('channels')) hits.push(...channels(rooms, words))
  if (has('projects')) hits.push(...(await projects(db, run, words)))
  if (has('files')) hits.push(...(await files(ctx, run, rooms, words)))
  if (has('messages')) hits.push(...(await messages(ctx, run, searched, words)))
  // The sort is stable: within one rank the order of each kind stays.
  hits.sort((x, y) => x.rank - y.rank)
  return shown(run, hits.slice(from - 1, from - 1 + perPage), hits.length, from, note)
}

import type { AssistantLink } from '@aibo/protocol'
import { sql } from '../../../db/connect.ts'
import type { Context } from '../../contract.ts'
import { board, cardData, visibleCard } from '../../desk/board.ts'
import { documentText } from '../../desk/documents.ts'
import { layoutOf, hasParts, readView } from '../../desk/views.ts'
import { agentName, workSessions } from '../../desktop/work-sessions.ts'
import { stateName } from '../../work/catalog.ts'
import { list, visible } from '../../work/common.ts'
import { issue } from '../../work/issues.ts'
import { message, type Seen } from '../../work/messages.ts'
import { scrub } from '../../secrets.ts'
import { projectFacts } from '../project-facts.ts'
import { at, clip, isSeen, issueSides, onScreen, partOf, size, textIn, whoIs } from '../reading.ts'
import type { Found } from '../app-files.ts'
import type { Branch } from '../research.ts'
import { doing } from '../session-tools.ts'
import { wayOf, type Running } from '../turn.ts'
import { called, linkTo, thingsBy, type Room, type Thing } from './things.ts'

// What one thing looks like when it is read. A part says how much it has to say, and is then asked
// to say it in the room it was given.

export type Part = {
  name: string
  size: number
  render: (room: number) => string
  /** It could not be read. */
  failed?: true
  link?: AssistantLink
}

export const nothing = (name: string, why: string): Part => ({
  name,
  size: why.length,
  render: () => why,
  failed: true
})

/** A web page, the way the browser of the person shows it. A long one comes in numbered parts. */
export async function webPart(run: Running, url: string, part: number): Promise<Part> {
  if (!run.hand) return nothing(url, 'There is no browser of the user here to open it in.')
  const args = { url, part: part || 1 }
  const { status, message = '', text } = await run.hand.use({ name: 'look_at_page', args })
  if (status !== 'result') return nothing(url, message)
  const says = text ?? message
  return { name: url, size: says.length, render: (room) => clip(says, room) }
}

/** A long text that carries on where `from` says. */
function textPart(name: string, text: string, from: number, link?: AssistantLink): Part {
  if (from && from >= text.length)
    return nothing(name, `It is ${text.length} characters long. Nothing is left from ${from}.`)
  return {
    name,
    link,
    size: text.length - from,
    render(room) {
      const { part, next } = partOf(text, from, room)
      return next
        ? `${part}\n[Cut here: ${text.length} characters in all. Read this one alone with from "${next}" to go on.]`
        : part
    }
  }
}

const gone = 'There is no such thing any more.'
const closed = 'The user does not want this conversation to be read.'

/** The messages an issue was made of, for somebody who can see them. The issue itself is for everybody
 * in the project, also when its message is not. */
async function madeOf({ db }: Context, a: Running['a'], id: string) {
  const rows = await db.rows<{ id: string; room: string }>(sql`
    SELECT m.id,c.name AS room FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE m.linked_issue_id=${id} AND m.deleted_at IS NULL AND ${visible(a)}`)
  return rows.map((row) => `Comes from a message in #${scrub(row.room)} (${row.id})`)
}

/** Whose hands it is in, so that nobody is sent to the same work twice. */
async function atWork(ctx: Context, a: Running['a'], id: string) {
  const all = (await workSessions(ctx)?.list(a)) ?? []
  return all
    .filter((s) => s.issue?.id === id)
    .slice(-5)
    .map((s) =>
      [
        `Session: ${scrub(s.title)} (${s.id})`,
        agentName(s.agent),
        doing(s),
        s.copy?.waits && 'its work is not in the project yet'
      ]
        .filter(Boolean)
        .join(', ')
    )
}

export async function issuePart(ctx: Context, run: Running, thing: Thing, from: number): Promise<Part> {
  const { a, p } = run
  const row = await issue(ctx.db, a, thing.id).catch(() => undefined)
  if (!row) return nothing(thing.name, gone)
  const { db } = ctx
  const state = await db.one<{ name: string }>(
    sql`SELECT name FROM issue_states WHERE project_id=${row.projectId} AND id=${row.stateId}`
  )
  const labels = row.labelIds.length
    ? await db.rows<{ name: string }>(
        sql`SELECT name FROM labels WHERE id IN (${list(row.labelIds)}) ORDER BY name`
      )
    : []
  const sides = (await issueSides(ctx, row)) as {
    files?: { id: string; name: string; size?: string }[]
    links?: string[]
    parent?: string
    sub_issues?: string[]
    related?: string[]
    cycle?: string
    module?: string
  }
  const assignee = await whoIs(db, a, row.assigneeIds)
  const sizes = new Map(
    sides.files
      ? (
          await db.rows<{ id: string; bytes: number }>(
            sql`SELECT id,size_bytes AS bytes FROM attachments WHERE id IN (${list(sides.files.map((f) => f.id))})`
          )
        ).map((x) => [x.id, size(Number(x.bytes))])
      : []
  )
  const dot = (values: (string | false | undefined | null)[]) => values.filter(Boolean).join(' · ')
  const facts = [
    dot([
      'State: ' + stateName(state?.name ?? ''),
      row.priority !== 'none' && 'Priority: ' + row.priority,
      row.dueDate && 'Due: ' + row.dueDate,
      row.startDate && 'Starts: ' + row.startDate,
      row.archivedAt && 'Archived'
    ]),
    dot([
      'Who: ' + (row.assigneeIds.map(assignee).join(', ') || 'nobody'),
      labels.length > 0 && 'Labels: ' + labels.map((l) => scrub(l.name)).join(', ')
    ]),
    sides.parent && 'Part of: ' + sides.parent,
    sides.sub_issues && 'Sub-issues: ' + sides.sub_issues.join(', '),
    sides.related && 'Related: ' + sides.related.join(', '),
    dot([
      sides.cycle && 'Cycle: ' + scrub(sides.cycle),
      sides.module && 'Module: ' + scrub(sides.module)
    ]),
    sides.files &&
      'Files: ' +
        sides.files
          .map((f) => [f.name, sizes.get(f.id)].filter(Boolean).join(', ') + ` (${f.id})`)
          .join(' · '),
    sides.links && 'Links: ' + sides.links.join(' '),
    ...(await madeOf(ctx, a, row.id)),
    ...(await atWork(ctx, a, row.id))
  ].filter(Boolean)
  const body: string[] = []
  if (row.descriptionMd) body.push(scrub(row.descriptionMd))
  const comments = await db.rows<{ author: string; type: string; at: string; text: string }>(
    sql`SELECT author_id AS author,author_type AS type,created_at AS at,body_md AS text
      FROM issue_comments WHERE issue_id=${row.id} ORDER BY created_at DESC,id LIMIT 20`
  )
  const writer = await whoIs(
    db,
    a,
    comments.map((c) => c.author)
  )
  const [{ total }] = await db.rows<{ total: number }>(
    sql`SELECT CAST(count(*) AS INTEGER) AS total FROM issue_comments WHERE issue_id=${row.id}`
  )
  if (comments.length)
    body.push(
      [
        'Comments, oldest first:',
        ...(total > comments.length
          ? [`(${total - comments.length} older comments are not shown.)`]
          : []),
        ...comments
          .reverse()
          .map(
            (c) =>
              `${c.type === 'aibo' ? 'you' : writer(c.author)} ${at(c.at)}: ${indented(scrub(c.text))}`
          )
      ].join('\n')
    )
  const text = [facts.join('\n'), ...body].join('\n\n')
  return textPart(thing.name, text, from, linkTo(thing, p))
}

/** Further lines of one message or comment are set in, so that none passes for another one. */
const indented = (text: string) => text.trim().replace(/\n/g, '\n  ')

/** A page and the research behind it, or the reason why it stays closed. */
async function pageOf(ctx: Context, { a, p, input }: Running, thing: Thing) {
  const row = await ctx.db.one<{ revision: number; personal: number; payload: string }>(
    sql`SELECT d.revision,b.personal,b.payload_json AS payload FROM project_documents d
      JOIN board_cards b ON b.id=d.card_id WHERE d.card_id=${thing.id} AND b.project_id=${p}
      AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(a)}`
  )
  if (!row) return nothing(thing.name, gone)
  if (
    Number(row.personal) &&
    !(await input.reading.permit('file', [{ id: thing.id, name: thing.name }]))
  )
    return nothing(thing.name, 'The user does not want it to be read.')
  const { map } = JSON.parse(row.payload) as { map?: { branches: Branch[] } }
  return { revision: Number(row.revision), branches: map?.branches ?? [] }
}

export async function documentPart(
  ctx: Context,
  run: Running,
  thing: Thing,
  from: number
): Promise<Part> {
  const page = await pageOf(ctx, run, thing)
  if ('render' in page) return page
  const text = scrub(await documentText(ctx, run.p, thing.id))
  run.entry.read.set(thing.id, page.revision)
  const part = textPart(thing.name, text || '(empty)', from, linkTo(thing, run.p))
  const written = page.branches.filter((branch) => branch.found)
  if (from || part.failed || !written.length) return part
  const behind = [
    '',
    `[Not part of the text: this page rests on research. What was written in one direction is read whole as ${scrub(thing.name)}/${written[0].id}`,
    ...written.map(({ id, title, kept, why }) =>
      scrub(
        [`${id} ${title}`, kept !== undefined && (kept ? 'chosen' : 'dropped'), why]
          .filter(Boolean)
          .join(' · ')
      )
    )
  ].join('\n')
  return {
    ...part,
    size: part.size + behind.length,
    render: (room) => part.render(room - behind.length) + behind + ']'
  }
}

/** What one researcher wrote, whole, named by the page and the branch: "Payment providers/b2". */
export async function branchPart(
  ctx: Context,
  run: Running,
  ref: string,
  from: number
): Promise<Part | undefined> {
  const [, name, id] = /^(.+)\/(b\d+)$/.exec(ref) ?? []
  if (!name) return
  const { things, exact } = await thingsBy(ctx, run, name)
  const [thing] = things
  if (!exact || things.length > 1 || thing.kind !== 'document') return
  const page = await pageOf(ctx, run, thing)
  if ('render' in page) return page
  const branch = page.branches.find((one) => one.id === id)
  if (!branch) return
  if (!branch.found) return nothing(ref, 'Nobody wrote anything there.')
  return textPart(scrub(branch.title), scrub(branch.found), from, linkTo(thing, run.p))
}

export async function viewPart(ctx: Context, run: Running, thing: Thing, from: number): Promise<Part> {
  const view = await readView(ctx, run.a, run.p, thing.id)
  if (!view) return nothing(thing.name, gone)
  const before = hasParts(view.html)
    ? ''
    : 'It was made without the ready parts. They come with new html, not with changes.\n'
  const own =
    view.entered === 'null'
      ? ''
      : `What was chosen or entered in it: ${scrub(view.entered).slice(0, 8000)}\n`
  return textPart(
    thing.name,
    `id: ${thing.id}\n${before}${own}${scrub(view.html)}`,
    from,
    linkTo(thing, run.p)
  )
}

/** A card of the canvas that is no document, view or file: a note, a report, a window. */
export async function cardPart(ctx: Context, run: Running, thing: Thing, from: number): Promise<Part> {
  const { a, p, input } = run
  const row = await ctx.db.one<{ type: string; payload: string; personal: number }>(
    sql`SELECT b.card_type AS type,b.payload_json AS payload,b.personal FROM board_cards b
      WHERE b.id=${thing.id} AND b.project_id=${p} AND b.removed_at IS NULL AND ${visibleCard(a)}`
  )
  if (!row) return nothing(thing.name, gone)
  const data = cardData(row.type, row.payload)
  if (data.refType === 'drive')
    return a.among
      ? nothing(thing.name, 'Everybody sees of it what their own Google account may see, so not here.')
      : drivePart(ctx, run, thing, from)
  // What the person keeps to themselves leaves the PC only with their word.
  const shared = !Number(row.personal)
  if (
    (!shared || row.type === 'artifact') &&
    !(await input.reading.permit('file', [{ id: thing.id, name: thing.name, shared }]))
  )
    return nothing(thing.name, 'The user does not want it to be read.')
  const points = row.type === 'live_ref'
  const words = points
    ? [data.refType && `Points to a ${data.refType} (${data.refId})`, data.url ?? data.path]
    : [data.status, data.summary, data.text, data.url]
  const text = [...new Set(words.filter((w) => typeof w === 'string' && w.trim()))].join('\n')
  return textPart(thing.name, scrub(text) || 'There is no text on this card.', from, linkTo(thing, p))
}

/** A file in Drive says as much as the account of this person may see of it. */
async function drivePart(ctx: Context, run: Running, thing: Thing, from: number): Promise<Part> {
  const { a, p, input } = run
  const [card] = await board(ctx, a, p, true, [thing.id])
  if (!card) return nothing(thing.name, gone)
  const { title, status, summary, url } = card.payload as Record<string, string | undefined>
  if (url && !(await input.reading.permit('file', [{ id: thing.id, name: title! }])))
    return nothing(thing.name, 'The user does not want it to be read.')
  const text = [title, status, summary, url].filter(Boolean).join('\n')
  return textPart(thing.name, scrub(text), from, linkTo(thing, p))
}

export async function filePart(run: Running, name: string, found: Found, from: number) {
  const { text, why, lost } = await textIn(found, wayOf(run))
  if (text === undefined) return nothing(name, why!)
  const part = textPart(name, text, from)
  if (!lost) return part
  const render = part.render
  return {
    ...part,
    render: (room: number) =>
      render(room) + '\n[Incomplete: a part of the file is damaged or too large to read. Say so.]'
  }
}

/** A picture or a PDF goes to the agent as it is, along with the answer. */
export async function pictureParts(run: Running, files: Found[]) {
  const parts = new Map<string, Part>()
  for (const file of files.filter((f) => isSeen(f, wayOf(run)))) {
    const name = scrub(file.name)
    const note = async () => {
      if (run.entry.seen.has(file.ref)) return 'You saw it before in this conversation.'
      const data = await file.read()
      if (!data) return
      run.wanted.push({ card: file.ref, name: name.slice(0, 120), type: file.type, data })
      return `Is with this answer (${file.type}, ${size(file.size)}).`
    }
    const said = await note()
    parts.set(
      file.ref,
      said ? { name, size: said.length, render: () => said } : nothing(name, 'cannot be opened')
    )
  }
  return parts
}

const written = (row: Seen, a: Running['a'], nameOf: (id: string) => string) =>
  [
    `${row.authorType === 'aibo' ? 'you' : row.authorId === a.user.id ? 'the user' : nameOf(row.authorId)} ${at(row.createdAt)} (${row.id}): ${indented(clip(row.contentMd, 6000))}`,
    row.quote && `  answers: ${indented(clip(row.quote.excerpt, 160))}`,
    row.attachments.length &&
      '  files: ' + row.attachments.map((f) => `${scrub(f.filename)} (${f.id})`).join(', '),
    row.linkedIssue?.status === 'active' && '  issue: ' + row.linkedIssue.issueKey,
    row.reactions.length && '  reactions: ' + row.reactions.map((r) => r.emoji).join(' '),
    row.replyCount && `  (${row.replyCount} ${row.replyCount === 1 ? 'reply' : 'replies'})`,
    row.isPinned && '  (pinned)'
  ]
    .filter(Boolean)
    .join('\n')

const page = 40
/** The latest of a channel or of one thread, oldest first. `before` is where to go on. */
export async function talkPart(
  ctx: Context,
  run: Running,
  room: Pick<Room, 'id' | 'name' | 'kind'>,
  before: string | undefined,
  root?: string
): Promise<Part> {
  const { a, input } = run
  const name = '#' + room.name + (root ? ', a thread' : '')
  // A private room is opened for Aibo by the person.
  const { id } = room
  const things = [{ id, name: called(room), room: id }]
  if (room.kind !== 'public' && !(await input.reading.permit('channel', things)))
    return nothing(name, closed)
  const older = before ? await message(ctx.db, a, before, room.id).catch(() => undefined) : undefined
  if (before && !older) return nothing(name, 'There is no such message to go back from.')
  const ids = await ctx.db.rows<{ id: string }>(sql`
    SELECT m.id FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND m.deleted_at IS NULL AND c.id=${room.id}
    ${root ? sql`AND (m.id=${root} OR m.parent_message_id=${root})` : sql`AND (m.parent_message_id IS NULL OR m.shared_to_channel=1)`}
    ${older ? sql`AND (m.created_at,m.id)<(${older.createdAt},${older.id})` : sql.empty()}
    ORDER BY m.created_at DESC,m.id DESC LIMIT ${page + 1}`)
  const rows: Seen[] = []
  for (const { id } of ids.slice(0, page)) {
    const row = await message(ctx.db, a, id).catch(() => undefined)
    if (row) rows.push(row)
  }
  const nameOf = await whoIs(
    ctx.db,
    a,
    rows.map((row) => row.authorId)
  )
  const lines = rows.map((row) => written(row, a, nameOf))
  return {
    name,
    link: root
      ? { kind: 'thread', id: root, label: '#' + room.name }
      : { kind: 'channel', id: room.id, label: '#' + room.name },
    size: lines.join('\n').length,
    render(space) {
      if (!rows.length) return 'Nothing there.'
      // The latest are kept when not all of them fit.
      let kept = 0
      for (let left = space; kept < lines.length; kept++)
        if ((left -= lines[kept].length + 1) < 0 && kept) break
      const shown = lines.slice(0, kept).reverse()
      if (kept < ids.length)
        shown.unshift(`[There is more: read this one alone with from "${rows[kept - 1].id}".]`)
      return shown.join('\n')
    }
  }
}

export async function projectPart(ctx: Context, run: Running): Promise<Part> {
  const facts = await projectFacts(ctx, run.a, run.p)
  const all = (items: string[]) => items.join(', ') || 'none'
  const counted = (x: { issues: number; done: number }) => `${x.issues} issues, ${x.done} done`
  const lines = [
    'Name: ' + facts.name,
    facts.description && 'Description: ' + facts.description,
    'Issue keys: ' + facts.issue_keys,
    'States: ' + all(facts.states),
    'Labels: ' + all(facts.labels),
    'Members: ' + all(facts.members),
    'Channels: ' + all(facts.channels),
    'Cycles:' + (facts.cycles.length ? '' : ' none'),
    ...facts.cycles.map((c) =>
      [' ' + c.name, c.start && `${c.start} to ${c.end ?? ''}`, counted(c)].filter(Boolean).join(' · ')
    ),
    'Modules:' + (facts.modules.length ? '' : ' none'),
    ...facts.modules.map((m) => [' ' + m.name, m.description, counted(m)].filter(Boolean).join(' · '))
  ]
  return textPart('project', scrub(lines.filter(Boolean).join('\n')), 0)
}

const cardLine = (card: Awaited<ReturnType<typeof layoutOf>>[number]) =>
  `${card.id} · ${card.kind} · ${scrub(card.title).replace(/\s+/g, ' ').slice(0, 120)} · ${card.x},${card.y} · ${card.width}×${card.height}`

export async function canvasPart(ctx: Context, run: Running, from: number): Promise<Part> {
  const cards = await layoutOf(ctx, run.a, run.p)
  return textPart('canvas', cards.map(cardLine).join('\n') || 'The canvas is empty.', from)
}

/** What the person looks at and the cards they chose. */
export async function screenPart(ctx: Context, run: Running): Promise<Part> {
  const { a, p, input } = run
  const lines: string[] = []
  const looking = Object.entries(input.subject ? await onScreen(ctx, a, p, input.subject) : {})
    .filter(([, value]) => value)
    .map(([key, value]) => `${key.replaceAll('_', ' ')} ${value}`)
  if (looking.length) lines.push('Looking at: ' + looking.join(' · '))
  if (input.blockIds.length) {
    const chosen = new Set(input.blockIds)
    const cards = (await layoutOf(ctx, a, p)).filter((card) => chosen.has(card.id))
    if (cards.length) lines.push('Chosen cards:', ...cards.map(cardLine))
  }
  return textPart('screen', lines.join('\n') || 'Nothing in particular is open.', 0)
}

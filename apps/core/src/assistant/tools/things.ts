import type { AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import type { Context } from '../../contract.ts'
import { cardData, visibleCard } from '../../desk/board.ts'
import { currentWindow } from '../../desk/windows.ts'
import { rooms } from '../../work/buzz.ts'
import { message } from '../../work/messages.ts'
import { issueLink } from '../issue-link.ts'
import { fileBy, filesNamed, type Found } from '../app-files.ts'
import { scrub } from '../../secrets.ts'
import type { Running } from '../turn.ts'

// Whatever a person can point at, Aibo names the way that person does: DR-3, #design, "Launch plan",
// notes/api.md. Ids are for what has no name of its own, such as one message or one picture.

export type Room = {
  id: string
  name: string
  kind: string
  projectId: string | null
  unreadCount: number
  archivedAt: string | null
}
/** A room as the app writes it. A direct message has only its name. */
export const called = ({ kind, name }: Pick<Room, 'kind' | 'name'>) =>
  (kind.endsWith('dm') ? '' : '#') + name
export type Thing =
  | { kind: 'issue'; id: string; name: string; project: string }
  | { kind: 'document' | 'view' | 'card' | 'project' | 'area' | 'report'; id: string; name: string }
  | { kind: 'channel'; id: string; name: string; room: Room }
  | { kind: 'message'; id: string; name: string; channel: string }
  | { kind: 'file'; id: string; name: string; file: Found }

export const plain = (value: string) =>
  value.normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/^#/, '').toLowerCase()
export const issueKey = /^#?([a-z][a-z0-9]{0,9}-[1-9]\d{0,8})\b/i

export const channelsOf = async (ctx: Context, { a }: Pick<Running, 'a'>) =>
  (await rooms(ctx.db, a)) as unknown as Room[]

/** Everything called that. When nothing is called exactly that, what has the words in its name. */
export async function thingsBy(
  ctx: Context,
  run: Pick<Running, 'a' | 'p' | 'folder'>,
  ref: string
): Promise<{ things: Thing[]; exact: boolean }> {
  const { a, p, folder } = run
  const { db } = ctx
  const none = { things: [], exact: false }
  const text = ref.trim()
  if (!text) return none

  const key = issueKey.exec(text)?.[1]
  if (key) {
    const rows = await db.rows<{ id: string; key: string; title: string; project: string }>(sql`
      SELECT i.id,i.issue_key AS "key",i.title,i.project_id AS project FROM active_issues i
      JOIN projects p ON p.id=i.project_id AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL
      JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
      WHERE i.issue_key=${key.toUpperCase()}`)
    const [row] = [...rows.filter((r) => r.project === p), ...rows]
    if (row)
      return {
        things: [
          { kind: 'issue', id: row.id, name: row.key + ' ' + scrub(row.title), project: row.project }
        ],
        exact: true
      }
  }

  const cards = p
    ? await db.rows<{ id: string; type: string; payload: string; title: string | null }>(sql`
        SELECT b.id,b.card_type AS type,b.payload_json AS payload,d.title FROM board_cards b
        LEFT JOIN project_documents d ON d.card_id=b.id WHERE b.project_id=${p}
        AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(a)}
        ORDER BY b.updated_at DESC,b.id`)
    : []
  const all: Thing[] = cards.map((row) => {
    const stored = cardData(row.type, row.payload)
    const data = stored.refType === 'window' ? currentWindow(ctx, a, stored) : stored
    const name = scrub(String(row.title ?? data.title ?? '')).trim() || tr('Untitled')
    if (row.title !== null) return { kind: 'document', id: row.id, name }
    if (data.artifactType === 'view') return { kind: 'view', id: row.id, name }
    if (row.type === 'artifact' && data.artifactType === 'document')
      return { kind: 'report', id: row.id, name }
    return { kind: 'card', id: row.id, name }
  })
  const channels = (await channelsOf(ctx, run)).filter((room) => !room.archivedAt)
  // What belongs to another project only counts when nothing here is called that.
  const here = channels.filter((room) => !room.projectId || room.projectId === p)
  const near = (room: Room): Thing => ({ kind: 'channel', id: room.id, name: '#' + room.name, room })
  const byId =
    all.find((thing) => thing.id === text) ??
    channels.filter((room) => room.id === text).map(near)[0] ??
    (await messageBy(text))
  // A picture or a file on the canvas is the file, not the card it lies on.
  const file =
    !byId || byId.kind === 'card'
      ? await fileBy(ctx, a, p, folder, text).catch(() => undefined)
      : undefined
  if (file) return { things: [{ kind: 'file', id: file.ref, name: file.name, file }], exact: true }
  if (byId) return { things: [byId], exact: true }

  const wanted = plain(text)
  if (text.startsWith('#')) {
    const same = (rows: Room[]) => rows.filter((room) => plain(room.name) === wanted)
    const found = same(here).length ? same(here) : same(channels)
    if (found.length) return { things: found.map(near), exact: true }
  }
  all.push(...here.map(near))
  const projects = await db.rows<{ id: string; name: string }>(
    sql`SELECT id,name FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL`
  )
  all.push(...projects.map(({ id, name }) => ({ kind: 'project' as const, id, name })))
  if (p) {
    // A work area belongs to one person.
    const areas = a.among
      ? []
      : await db.rows<{ id: string; name: string }>(
          sql`SELECT id,name FROM project_areas WHERE project_id=${p} AND user_id=${a.user.id}`
        )
    all.push(...areas.map(({ id, name }) => ({ kind: 'area' as const, id, name })))
    for (const { file } of await filesNamed(ctx, a, p, text))
      if (!all.some((thing) => thing.kind === 'card' && plain(thing.name) === plain(file.name)))
        all.push({ kind: 'file', id: file.ref, name: file.name, file })
  }
  const exact = all.filter((thing) => plain(thing.name) === wanted)
  if (exact.length) return { things: await opened(exact), exact: true }
  // One letter is in too many names to point at anything.
  if (wanted.length < 2) return none
  const partly = all.filter((thing) => plain(thing.name).includes(wanted))
  return { things: await opened(partly.slice(0, 12)), exact: false }

  async function messageBy(id: string): Promise<Thing | undefined> {
    const row = await message(db, a, id).catch(() => undefined)
    const room = row && channels.find((x) => x.id === row.channelId)
    return room && { kind: 'message', id, name: '#' + room.name, channel: room.id }
  }
  /** Cards that carry a file stand for it. */
  async function opened(things: Thing[]) {
    const done: Thing[] = []
    for (const thing of things) {
      const file =
        thing.kind === 'card'
          ? await fileBy(ctx, a, p, undefined, thing.id).catch(() => undefined)
          : undefined
      done.push(file ? { kind: 'file', id: file.ref, name: file.name, file } : thing)
    }
    return done.filter((x, i) => done.findIndex((y) => y.kind === x.kind && y.id === x.id) === i)
  }
}

/** How to say which of several is meant. */
export const candidates = (things: Thing[]) =>
  things.map(
    (thing) =>
      `${thing.kind} “${thing.name}” (${thing.kind === 'issue' ? thing.name.split(' ')[0] : thing.id})`
  )

/** Where the screen has to go to show it. Files open in a way of their own. */
export function linkTo(thing: Thing, p: string): AssistantLink | undefined {
  const label = thing.name.slice(0, 240)
  switch (thing.kind) {
    case 'issue':
      return issueLink(
        { id: thing.id, issueKey: thing.name.split(' ')[0] },
        label.replace(/^\S+\s*/, '')
      )
    case 'document':
      return { kind: 'document', projectId: p, id: thing.id, label }
    case 'report':
      return { kind: 'report', projectId: p, id: thing.id, label }
    case 'view':
    case 'card':
      return { kind: 'board', projectId: p, id: thing.id, label }
    case 'channel':
      return { kind: 'channel', id: thing.id, label }
    case 'message':
      return { kind: 'thread', id: thing.id, label }
    case 'project':
      return { kind: 'project', projectId: thing.id, label }
    case 'area':
      return { kind: 'area', projectId: p, areaId: thing.id, label }
  }
}

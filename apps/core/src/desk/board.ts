import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { BoardCard, Id, CardType, Payload, AppManifest, type SessionAnchor } from '@aibo/protocol'
import { locale, tr } from '@aibo/words'
import { timeZone } from '../apps/clock.ts'
import { stateName } from '../work/catalog.ts'
import { visible, type InFront } from '../work/common.ts'
import { driveId } from '../../../../packages/adapters/src/google/index.ts'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { readPersonal } from '../security/google.ts'
import { embedded } from '../desktop/host.ts'
import { access, audience, projectKeys, projectRoot, lockProject } from './access.ts'
import { stature } from './stature.ts'
import { currentWindow } from './windows.ts'

const path = projectRoot + '/board'
const input = z.strictObject({
  id: Id.optional(),
  cardType: CardType.exclude(['anchor']),
  payload: Payload,
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  /** The part of the canvas they have in front of them. */
  near: z
    .strictObject({
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().nonnegative(),
      height: z.number().nonnegative()
    })
    .optional()
})
type Row = {
  id: string
  project_id: string
  created_by: string
  personal: number
  card_type: BoardCard['cardType']
  payload_json: string
  x: number
  y: number
  width: number | null
  height: number | null
  revision: number
}

function storedPayload(type: BoardCard['cardType'], payload: BoardCard['payload']) {
  if (type !== 'live_ref' || payload.refType !== 'drive') return payload
  return { refType: 'drive', refId: driveId(payload.refId) ? payload.refId : undefined }
}

/** What a stored card says of itself. How a file in Drive is called only its readers there know, so
 * such a card goes by a name that fits all of them until `board` has asked for theirs. */
export function cardData(type: string, stored: string) {
  const data = JSON.parse(stored)
  return type === 'live_ref' && data.refType === 'drive'
    ? { refType: 'drive', title: tr('Google Drive document') }
    : data
}

function unavailableDrive(code?: string) {
  return {
    refType: 'drive',
    title: tr('Google Drive document'),
    status: code === 'google_reauth' ? tr('Reconnect Google') : tr('Check connection'),
    summary:
      code === 'google_not_configured'
        ? tr('Check the Google settings of the server.')
        : tr('Connect the Google account again, or ask the owner of the document for access.')
  }
}

function card(row: Row): BoardCard {
  return BoardCard.parse({
    id: row.id,
    projectId: row.project_id,
    cardType: row.card_type,
    payload: storedPayload(row.card_type, JSON.parse(row.payload_json)),
    x: row.x,
    y: row.y,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    revision: row.revision,
    ...(row.personal ? { personal: true } : {})
  })
}
export async function personalMaterial(tx: Query, actor: Actor, projectId: string, id: string) {
  const row = await tx.one<Row & { removed_at: string | null }>(
    sql`SELECT * FROM board_cards WHERE id=${id} AND project_id=${projectId}
      AND created_by=${actor.user.id} AND personal=1 AND card_type='material'`
  )
  if (row?.removed_at != null) fail(409, 'idempotency_conflict')
  return row && card(row)
}
export type Bounds = Pick<Row, 'x' | 'y' | 'width' | 'height'>
/** Until it is finished, the map of a research grows beyond its card, and then it folds into a page. */
function grown(payload: string) {
  const { map } = JSON.parse(payload) as { map: { branches: unknown[] } }
  return Math.max(660, 76 + map.branches.length * 210)
}
/** What is still being made has its place before it is there, and keeps it. */
const kept = new Map<string, { project: string; at: Region }>()
/** Without the place that is kept for `but`. */
export async function occupied(tx: Query, actor: Actor, project: string, but?: string) {
  const rows = await tx.rows<Bounds & { growing: string | null }>(sql`SELECT b.x,b.y,b.width,b.height,
    CASE WHEN b.payload_json LIKE '%"map":{"state":"looking"%'
      OR b.payload_json LIKE '%"map":{"state":"weighing"%' THEN b.payload_json END AS growing
    FROM board_cards b LEFT JOIN project_documents d ON b.id=d.card_id
    WHERE b.project_id=${project} AND b.removed_at IS NULL AND d.archived_at IS NULL
    AND ${visibleCard(actor)} ORDER BY b.y,b.x`)
  const there = rows.map(({ growing, ...at }): Bounds =>
    growing ? { ...at, height: Math.max(at.height ?? 0, grown(growing)) } : at
  )
  const promised = [...kept].flatMap(([id, one]) =>
    one.project === project && id !== but ? [one.at] : []
  )
  return promised.length ? [...there, ...promised].sort((a, b) => a.y - b.y || a.x - b.x) : there
}
export const covers = (a: Bounds, b: Bounds) =>
  a.x < b.x + (b.width ?? 300) &&
  b.x < a.x + (a.width ?? 300) &&
  a.y < b.y + (b.height ?? 176) &&
  b.y < a.y + (a.height ?? 176)
/** Where something can have a new size. It stays where it is, a little smaller if need be, and only
 * moves when that leaves it less than half of what it needs. What lies on it already is no matter. */
export function grow(rows: Bounds[], at: Bounds, width: number, height: number) {
  const others = rows.filter((r) => !covers(r, at))
  const free = { x: at.x, y: at.y, width, height }
  const wide = others.filter((r) => covers(r, { ...free, height: at.height }))
  if (wide.length) free.width = Math.min(...wide.map((r) => r.x)) - at.x - 16
  const tall = others.filter((r) => covers(r, free))
  if (tall.length) free.height = Math.min(...tall.map((r) => r.y)) - at.y - 16
  if (free.width >= Math.max(width / 2, at.width ?? 0) && free.height >= Math.max(height / 2, 120))
    return free
  return { ...vacant(rows, { width, height }), width, height }
}
/** How tall something at this place can become before it covers what stands below it. */
export function below(rows: Bounds[], at: Bounds) {
  const right = at.x + (at.width ?? 300)
  const next = rows.filter((r) => r.y > at.y && r.x < right && r.x + (r.width ?? 300) > at.x)
  return Math.min(...next.map((r) => r.y)) - at.y - 16
}
// Find the first open row in each column. Skip even very tall cards in one
// step. Archived cards leave no holes and user-chosen positions are preserved.
export function vacant(rows: Bounds[], size: Partial<Bounds>) {
  const w = size.width ?? 300,
    h = size.height ?? 176
  // Next to what is there, whatever its width, before going further down.
  const beside = rows.map((r) => r.x + (r.width ?? 300) + 30).filter((x) => x > 32 && x <= 1100)
  const options = [...new Set([32, 362, 692, ...beside])].map((x) => {
    let y = 36
    for (const r of rows) {
      if (r.y >= y + h) break
      if (r.x >= x + w || r.x + (r.width ?? 300) <= x) continue
      const edge = r.y + (r.height ?? 176)
      if (edge > y) y = 36 + Math.ceil((edge - 36) / 224) * 224
    }
    return { x, y }
  })
  return options.sort((a, b) => a.y - b.y || a.x - b.x)[0]
}
/** The part of a canvas somebody has in front of them. */
export type Region = { x: number; y: number; width: number; height: number }
/** A free spot around the one it was to have. */
function nearby(rows: Bounds[], at: Region, size: { width: number; height: number }): Bounds {
  const [x, y] = [Math.max(at.x - size.width, 0), Math.max(at.y - size.height, 0)]
  const [right, bottom] = [at.x + at.width + size.width, at.y + at.height + size.height]
  const around = { x, y, width: right - x, height: bottom - y }
  return { ...(within(rows, size, around) ?? vacant(rows, size)), ...size }
}
/** A free spot in there, from the top left on, if there is one that shows all of it. */
export function within(
  rows: Bounds[],
  { width, height }: { width: number; height: number },
  seen: Region
) {
  const gap = 24
  const near = rows.filter((r) => covers(r, seen))
  const tops = [seen.y + gap, ...near.map((r) => r.y + (r.height ?? 176) + gap)]
  const lefts = [seen.x + gap, ...near.map((r) => r.x + (r.width ?? 300) + gap)]
  const inside = (from: number, size: number, start: number, room: number) =>
    from >= start && from + size <= start + room
  for (const y of tops.sort((a, b) => a - b))
    for (const x of lefts.sort((a, b) => a - b)) {
      if (!inside(x, width, seen.x, seen.width) || !inside(y, height, seen.y, seen.height)) continue
      const around = { x: x - gap / 2, y: y - gap / 2, width: width + gap, height: height + gap }
      if (!near.some((r) => covers(r, around))) return { x, y }
    }
}
/** Finds the place of something that is about to be made, and keeps it until it is there or given up. */
export async function keepPlace(
  ctx: Context,
  actor: Actor,
  project: string,
  id: string,
  size: { width: number; height: number },
  seen?: Region
) {
  return ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const rows = await occupied(tx, actor, project)
    const at = { ...((seen && within(rows, size, seen)) ?? vacant(rows, size)), ...size }
    kept.set(id, { project, at })
    return at
  })
}
export const givePlace = (id: string) => void kept.delete(id)
// Run before unarchiving. If a new card now occupies the old origin, restore
// to free space in this same transaction. Never move another user's card.
export async function makeRoom(tx: Query, actor: Actor, project: string, id: string) {
  const prev = await tx.one<Bounds>(
    sql`SELECT x,y,width,height FROM board_cards WHERE id=${id} AND project_id=${project}`
  )
  if (!prev) return
  const taken = await occupied(tx, actor, project)
  if (!taken.some((r) => covers(r, prev))) return
  const next = vacant(taken, prev)
  await tx.rows(
    sql`UPDATE board_cards SET x=${next.x},y=${next.y} WHERE id=${id} AND project_id=${project}`
  )
}
export async function insertCard(
  tx: Query,
  actor: Actor,
  projectId: string,
  data: Omit<z.infer<typeof input>, 'cardType'> & { cardType: BoardCard['cardType']; personal?: boolean }
) {
  let { x, y, width, height } = data
  if (x == null || y == null) {
    const rows = await occupied(tx, actor, projectId, data.id)
    const promised = data.id ? kept.get(data.id)?.at : undefined
    // A page takes all the room that was kept for it, so that nothing moves when it arrives.
    if (promised && data.cardType === 'material') ({ width, height } = promised)
    const size = promised && { width: width ?? promised.width, height: height ?? promised.height }
    let free: Partial<Bounds>
    if (!promised || !size)
      free =
        (data.near && within(rows, { width: width ?? 300, height: height ?? 176 }, data.near)) ??
        vacant(rows, data)
    // Somebody may have put something of theirs there meanwhile.
    else if (rows.some((r) => covers(r, promised))) free = nearby(rows, promised, size)
    else free = grow(rows, promised, size.width, size.height)
    x ??= free.x
    y ??= free.y
    // It may have to be a little smaller there. What has no size yet is given one later.
    if (width != null) width = free.width ?? width
    if (height != null) height = free.height ?? height
  }
  const result = await tx.one<Row>(sql`INSERT INTO board_cards
    (id,project_id,card_type,payload_json,x,y,width,height,created_by,personal)
    VALUES(${data.id ?? randomUUID()},${projectId},${data.cardType},${JSON.stringify(storedPayload(data.cardType, data.payload))},${x},${y},${width ?? null},${height ?? null},${actor.user.id},${data.personal ? 1 : 0})
    ON CONFLICT(id) DO NOTHING RETURNING *`)
  if (!result) fail(409, 'duplicate_card')
  if (data.id) kept.delete(data.id)
  return card(result)
}
export function anchorPayload(anchor: SessionAnchor) {
  return {
    title: anchor.title,
    anchorId: anchor.id,
    summary: anchor.goalPrompt.slice(0, 500),
    colorAccent: anchor.colorAccent,
    status: anchor.status
  }
}
async function validate(
  ctx: Context,
  actor: Actor,
  p: string,
  type: BoardCard['cardType'],
  payload: BoardCard['payload']
) {
  if (JSON.stringify(payload).length > 160000) fail(413, 'card_too_large')
  if ('documentId' in payload || 'documentRevision' in payload) fail(400, 'reserved_document_payload')
  if (type === 'live_ref' && payload.refType === 'drive') {
    if (!driveId(payload.refId)) fail(400, 'invalid_drive_id')
    return
  }
  if (payload.manifest !== undefined) AppManifest.parse(payload.manifest)
  if (payload.url !== undefined)
    z.url({ protocol: /^https?$/ })
      .max(4096)
      .parse(payload.url)
  if (payload.attachmentId !== undefined) {
    const id = Id.parse(payload.attachmentId)
    const item = await ctx.db.one(
      sql`SELECT id FROM attachments WHERE project_id=${p} AND workspace_id=${actor.workspaceId} AND id=${id} AND storage_path=${'project-' + id} AND message_id IS NULL`
    )
    if (!item) fail(404, 'unknown_attachment')
  }
  if (type !== 'live_ref') return
  const { refType, refId } = z.object({ refType: z.enum(['issue', 'thread']), refId: Id }).parse(payload)
  if (
    refType === 'issue' &&
    !(await ctx.db.one(sql`SELECT id FROM active_issues WHERE id=${refId} AND project_id=${p}`))
  )
    fail(404, 'unknown_issue')
  if (refType === 'thread') {
    const target = await ctx.db.one(sql`SELECT m.id FROM messages m JOIN channels c ON m.channel_id=c.id
      JOIN projects p ON p.workspace_id=c.workspace_id WHERE p.id=${p} AND (c.project_id=p.id OR c.project_id IS NULL)
      AND ${visible(actor)} AND m.id=${refId} AND m.deleted_at IS NULL`)
    if (!target) fail(403, 'private_or_unavailable_thread')
    // The shared copy contains only an opaque reference. Hydrate on each read.
    for (const key of Object.keys(payload)) if (key !== 'refType' && key !== 'refId') delete payload[key]
  }
}
// Only the reader's board response needs Google metadata. Assistant selection
// and other internal reads never contact Drive or receive even a legacy title.
// Reuse the same visibility rule for reads and edits. An anchor contains
// a private goal and belongs to exactly one user's working folder. Records of
// how a request was carried out ('work-') belong to the conversation. Earlier
// builds put them on the board. They stay stored but are not drawn.
// The PC app lists its sessions beside the canvas. Cards for them, which earlier versions put on
// it, stay out of sight there.
export const visibleCard = (actor: InFront) =>
  actor.among
    ? sql`b.personal=0 AND b.card_type <> 'anchor' AND b.id NOT LIKE 'work-%'`
    : sql`(b.personal=0 OR b.created_by=${actor.user.id}) AND (b.card_type <> 'anchor' ${
        embedded()
          ? sql.empty()
          : sql`OR EXISTS(
  SELECT 1 FROM session_anchors s WHERE s.id=b.id AND s.project_id=b.project_id
  AND s.area_id=${actor.areaId ?? 'main'} AND s.user_id=${actor.user.id})`
      })
  AND b.id NOT LIKE 'work-%'`
export async function board(
  ctx: Context,
  actor: Actor,
  p: string,
  hydrateDrive = false,
  ids?: readonly string[]
): Promise<BoardCard[]> {
  if (ids && !ids.length) return []
  const stored = await ctx.db.rows<Row>(
    sql`SELECT b.* FROM board_cards b LEFT JOIN project_documents d ON b.id=d.card_id
      WHERE b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL
      AND ${visibleCard(actor)}
      ${
        ids
          ? sql`AND b.id IN (${sql.join(
              ids.map((id) => sql`${id}`),
              sql`,`
            )})`
          : sql.empty()
      }
      ORDER BY b.created_at,b.id`
  )
  const rows = stored.map(card)
  const fileIds = rows
    .filter((r) => r.cardType === 'live_ref' && r.payload.refType === 'drive')
    .map((r) => r.payload.refId)
    .filter(driveId)
  // Resolve private threads after any external wait so their membership check
  // is still current when the board is returned.
  const drive =
    hydrateDrive && fileIds.length ? await readPersonal(ctx, actor, p, { fileIds }) : undefined
  const files = new Map(drive?.kind === 'drive' ? drive.items.map((f) => [f.id, f]) : [])
  const issues = rows
    .filter((r) => r.cardType === 'live_ref' && r.payload.refType === 'issue')
    .map((r) => r.payload.refId)
  const messages = rows
    .filter((r) => r.cardType === 'live_ref' && r.payload.refType === 'thread')
    .map((r) => r.payload.refId)
  const anchors = rows.filter((r) => r.cardType === 'anchor').map((r) => r.payload.anchorId)
  const args = (items: unknown[]) =>
    sql.join(
      items.map((id) => sql`${Id.parse(id)}`),
      sql`,`
    )
  const issueMap = new Map(
    (issues.length
      ? await ctx.db.rows<{
          id: string
          title: string
          issue_key: string
          status: string
        }>(sql`SELECT i.id,i.title,i.issue_key,s.name AS status FROM active_issues i
    JOIN issue_states s ON s.id=i.state_id WHERE i.project_id=${p} AND i.id IN (${args(issues)})`)
      : []
    ).map((i) => [i.id, { ...i, status: stateName(i.status) }])
  )
  const messageMap = new Map(
    (messages.length
      ? await ctx.db.rows(sql`SELECT m.id,m.content_md,c.name,c.id AS channel_id,
    (SELECT COUNT(*) FROM messages r WHERE r.parent_message_id=m.id AND r.deleted_at IS NULL) AS replies FROM messages m
    JOIN channels c ON c.id=m.channel_id JOIN projects p ON p.workspace_id=c.workspace_id
    WHERE p.id=${p} AND (c.project_id IS NULL OR c.project_id=p.id)
    AND ${visible(actor)} AND m.deleted_at IS NULL AND m.id IN (${args(messages)})`)
      : []
    ).map((m) => [m.id, m])
  )
  const stateMap = new Map(
    (anchors.length
      ? await ctx.db.rows(
          sql`SELECT id,status FROM session_anchors WHERE project_id=${p} AND id IN (${args(anchors)})`
        )
      : []
    ).map((a) => [a.id, a.status])
  )
  for (const [index, c] of rows.entries()) {
    const d = c.payload
    if (c.cardType === 'anchor') d.status = stateMap.get(d.anchorId) ?? 'archived'
    if (c.cardType !== 'live_ref') continue
    if (d.refType === 'issue') {
      const issue = issueMap.get(String(d.refId))
      c.payload = issue
        ? { ...d, title: issue.issue_key + ' · ' + issue.title, status: issue.status }
        : { refId: d.refId, refType: 'issue', title: tr('Deleted issue'), status: tr('Disconnected') }
    } else if (d.refType === 'drive') {
      const file = driveId(d.refId) && files.get(d.refId)
      if (file) {
        c.payload = {
          refType: 'drive',
          refId: file.id,
          title: file.name,
          url: file.url,
          status: file.modifiedTime
            ? new Date(file.modifiedTime).toLocaleString(locale(), {
                timeZone: timeZone(),
                dateStyle: 'short',
                timeStyle: 'short'
              })
            : 'Drive'
        }
      } else {
        c.payload = unavailableDrive(drive?.kind === 'error' ? drive.code : undefined)
        // Only the person who supplied this ID can retry via their personal
        // recent list on an outage. Never fall back after a file-level denial.
        if (
          drive?.kind === 'error' &&
          drive.code !== 'google_reauth' &&
          stored[index].created_by === actor.user.id &&
          driveId(d.refId)
        )
          c.payload.refId = d.refId
      }
    } else if (d.refType === 'window') c.payload = currentWindow(ctx, actor, d)
    else if (d.refType === 'thread') {
      const msg = messageMap.get(d.refId)
      c.payload = msg
        ? {
            ...d,
            title: '#' + msg.name,
            channelId: msg.channel_id,
            summary: String(msg.content_md).slice(0, 360),
            status: tr('{replies} {replies/reply/replies}', { replies: Number(msg.replies) })
          }
        : { refType: 'thread', title: tr("A thread that can't be shown"), status: tr('Disconnected') }
    }
  }
  return rows
}
export async function announceCard(ctx: Context, actor: Actor, c: BoardCard) {
  if (c.cardType === 'live_ref' && ['thread', 'drive'].includes(String(c.payload.refType))) {
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: c.projectId, blockId: c.id }
    )
    return
  }
  await ctx.security.publish(
    c.personal || c.cardType === 'anchor' ? audience(actor) : { workspaceId: actor.workspaceId },
    {
      type: 'aibo:insert_card',
      ...(c.cardType === 'anchor' ? { areaId: actor.areaId ?? 'main' } : {}),
      projectId: c.projectId,
      cardType: c.cardType,
      payload: { ...c, blockId: c.id }
    }
  )
}
export function installBoard(ctx: Context) {
  const { db, app } = ctx
  app.get(path, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const cards = await board(ctx, actor, projectId, true)
    // Google can take up to two seconds. Don't return even local cards to a
    // session that lost access while its external request was outstanding.
    if (cards.some((c) => c.cardType === 'live_ref' && c.payload.refType === 'drive'))
      await access(ctx, req)
    return cards
  })
  app.post(path, async (req) => {
    const { actor, projectId } = await access(ctx, req, tr('Add a card to the board'))
    const data = input.parse(req.body)
    if (data.cardType === 'artifact') fail(400, 'agent_output_required')
    await validate(ctx, actor, projectId, data.cardType, data.payload)
    // A memo is there to be read on the canvas.
    const { text } = data.payload
    if (data.cardType === 'material' && text && typeof text === 'string')
      data.height ??= stature(text, data.width ?? 280)
    const { value, fresh } = await db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      // A quick 'add reference' click may be retried before the host opens
      // the project. Only an explicit position requests a second instance.
      if (
        data.cardType === 'live_ref' &&
        !data.id &&
        data.x === undefined &&
        data.y === undefined &&
        (data.payload.refType === 'thread' || data.payload.refType === 'issue')
      ) {
        const payload = tx.dialect === 'pg' ? sql`payload_json::json` : sql`payload_json`
        const row = await tx.one<Row>(sql`SELECT * FROM board_cards WHERE project_id=${projectId}
          AND removed_at IS NULL AND personal=0 AND card_type='live_ref' AND (${payload} ->> 'refType')=${data.payload.refType}
          AND (${payload} ->> 'refId')=${data.payload.refId} ORDER BY created_at,id LIMIT 1`)
        if (row) return { value: card(row), fresh: false }
      }
      return { value: await insertCard(tx, actor, projectId, data), fresh: true }
    })
    if (fresh) await announceCard(ctx, actor, value)
    return value
  })
  app.put(path + '/:id', async (req) => {
    const { actor, workspaceId, projectId } = await access(ctx, req, tr('Change a card on the board'))
    const { id } = projectKeys.extend({ id: Id }).parse(req.params)
    const item = BoardCard.required({ revision: true }).parse(req.body)
    if (item.id !== id || item.projectId !== projectId) fail(400, 'wrong_card')
    const existing = await db.one<Row>(
      sql`SELECT b.* FROM board_cards b WHERE b.project_id=${projectId} AND b.id=${id} AND b.removed_at IS NULL AND ${visibleCard(actor)}
      AND NOT EXISTS(SELECT 1 FROM project_documents d WHERE d.card_id=b.id AND d.archived_at IS NOT NULL)`
    )
    if (!existing || item.cardType !== existing.card_type) fail(404, 'unknown_card')
    // Moving a personal upload must preserve the attachment bound to its request ID.
    const immutable =
      (!!existing.personal && item.cardType === 'material' && !!card(existing).payload.attachmentId) ||
      ['anchor', 'live_ref', 'artifact'].includes(item.cardType) ||
      !!(await db.one(sql`SELECT card_id FROM project_documents WHERE card_id=${id}`))
    if (!immutable) await validate(ctx, actor, projectId, item.cardType, item.payload)
    const payload = immutable ? card(existing).payload : item.payload
    const result =
      await db.one<Row>(sql`UPDATE board_cards SET x=${item.x},y=${item.y},width=${item.width ?? null},height=${item.height ?? null},
      payload_json=${JSON.stringify(payload)},revision=revision+1,updated_at=${new Date().toISOString()}
      WHERE project_id=${projectId} AND id=${id} AND removed_at IS NULL AND revision=${item.revision} RETURNING *`)
    if (!result) fail(409, 'stale_card')
    const anchor = item.cardType === 'anchor'
    const personal = anchor || !!existing.personal
    await ctx.security.publish(personal ? audience(actor) : { workspaceId }, {
      type: 'board:changed',
      projectId,
      blockId: id,
      ...(anchor ? { areaId: actor.areaId ?? 'main' } : {})
    })
    if (item.cardType === 'live_ref' && payload.refType === 'drive')
      return { ...card(result), payload: unavailableDrive() }
    if (item.cardType === 'live_ref' && payload.refType === 'thread')
      return (await board(ctx, actor, projectId)).find((c) => c.id === id)
    return card(result)
  })
}

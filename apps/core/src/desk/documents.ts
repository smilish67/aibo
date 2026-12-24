import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { membership } from '../security/identity.ts'
import { access, lockProject, projectKeys, projectRoot, type DeskAction } from './access.ts'
import {
  announceCard,
  below,
  covers,
  insertCard,
  makeRoom,
  occupied,
  vacant,
  type Bounds,
  visibleCard
} from './board.ts'
import { addresses, compose, parse, plain as linesOf, words } from './markdown.ts'
import { excerptSize, maxSnapshot, readSnapshot, snapshotReader } from './snapshots.ts'

const base = projectRoot + '/documents'
const detail = base + '/:documentId'
const docs = projectKeys.extend({ documentId: Id })
const mode = z.enum(['page', 'edgeless'])
const title = z
  .string()
  .trim()
  .max(255)
  .refine((t) => !/[\u0000-\u001f]/.test(t))
const plain = z
  .string()
  .max(1024 * 1024)
  .transform((t) => t.replaceAll('\0', ''))
const version = z.int().positive()
const location = z.strictObject({
  targetId: Id,
  blockId: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[^\u0000-\u001f]+$/u),
  kind: z.enum(['block', 'database', 'note']),
  preview: z.string().max(256),
  properties: z
    .array(
      z.strictObject({
        name: z.string().max(128),
        value: z.string().max(512)
      })
    )
    .max(50)
    .optional()
})
type Location = z.infer<typeof location>
const creation = z.strictObject({
  title: title.optional(),
  mode: mode.optional(),
  initialText: plain.optional(),
  /** Becomes headings, lists, tables and so on, ready to edit. */
  markdown: plain.optional(),
  fromId: Id.optional(),
  fromRevision: version.optional()
})
const edit = z.strictObject({
  revision: version,
  title: title.optional(),
  mode: mode.optional(),
  snapshot: z.string().min(1).optional(),
  plainText: plain.optional(),
  references: z.array(Id).max(500).optional(),
  locations: z.array(location).max(500).optional(),
  template: z.boolean().optional(),
  archived: z.boolean().optional()
})
type Snapshot = {
  id: string
  title: string
  mode: z.infer<typeof mode>
  revision: number
  snapshot: string | null
  plainText: string
  updatedAt: string
  editedBy: string | null
}
type Document = Snapshot & { template: number; archivedAt: string | null }
const summary = sql`d.card_id AS id,d.title,d.default_mode AS mode,d.revision,
  d.updated_at AS "updatedAt",d.edited_by AS "editedBy",d.is_template AS template,
  d.archived_at AS "archivedAt"`
const contents = sql`d.snapshot_b64 AS snapshot,d.plain_text AS "plainText"`
const from = sql`FROM project_documents d JOIN board_cards b ON b.id=d.card_id`
async function load(db: Query, project: string, id: string) {
  const row = await db.one<Document>(sql`SELECT ${summary},${contents} ${from}
    WHERE b.project_id=${project} AND d.card_id=${id}`)
  return row ?? fail(404, 'document_not_found')
}

/** The whole words of a page, for a place that only reads it. */
export async function documentText(ctx: Context, project: string, id: string) {
  const row = await load(ctx.db, project, id)
  return (row.snapshot && (await readSnapshot(ctx, row.snapshot, Infinity))) || row.plainText
}

async function links(db: Query, project: string, id: string) {
  const rows = await db.rows<{ id: string; title: string; back: number }>(
    sql`SELECT d.card_id AS id,d.title,0 AS back ${from}
      JOIN document_links l ON l.target_id=d.card_id
      WHERE l.source_id=${id} AND b.project_id=${project} AND d.archived_at IS NULL
      UNION ALL SELECT d.card_id AS id,d.title,1 AS back ${from}
      JOIN document_links l ON l.source_id=d.card_id
      WHERE l.target_id=${id} AND b.project_id=${project} AND d.archived_at IS NULL
      ORDER BY title,id`
  )
  return {
    references: rows.filter((r) => !r.back).map((r) => r.id),
    backlinks: rows.filter((r) => r.back).map(({ id, title }) => ({ id, title }))
  }
}

// The hints are authored by the source document. They only locate blocks.
// Access to both ends of a link is always checked against the live project.
async function outgoing(db: Query, project: string, id: string) {
  const rows = await db.rows<{ target: string; locations: string }>(sql`SELECT
    l.target_id AS target,l.locations_json AS locations FROM document_links l
    JOIN board_cards b ON b.id=l.target_id WHERE l.source_id=${id} AND b.project_id=${project}`)
  return {
    references: rows.map((v) => v.target),
    locations: rows.flatMap((v) => JSON.parse(v.locations) as Location[])
  }
}
async function index(db: Query, project: string, id: string, ids: string[], locations: Location[] = []) {
  const refs = [...new Set(ids)].filter((ref) => ref !== id)
  await db.rows(sql`DELETE FROM document_links WHERE source_id=${id}`)
  if (!refs.length) return
  const hints = new Map<string, Location[]>()
  for (const hint of locations) {
    const list = hints.get(hint.targetId) ?? []
    list.push(hint)
    hints.set(hint.targetId, list)
  }
  // Pasting a link from an inaccessible project must not expose its existence.
  const values = refs.map((ref) => sql`(${ref},${JSON.stringify(hints.get(ref) ?? [])})`)
  await db.rows(sql`WITH entries(target,locations) AS (VALUES ${sql.join(values, sql`,`)})
    INSERT INTO document_links(source_id,target_id,locations_json)
    SELECT ${id},d.card_id,entries.locations ${from} JOIN entries ON entries.target=d.card_id
    WHERE b.project_id=${project}`)
}

const cut = (text: string, size: number) => text.slice(0, size).replace(/[\uD800-\uDBFF]$/, '')
function material(
  id: string,
  name: string,
  text: string,
  revision: number,
  view: string,
  markdown?: string
) {
  // The card and the assistant see an excerpt, never editor bytes or blobs.
  return {
    documentId: id,
    documentRevision: revision,
    defaultMode: view,
    title: name || tr('Untitled'),
    text: cut(markdown || text, excerptSize),
    summary: cut(text, 360)
  }
}

// A page that Aibo wrote is meant to be read on the canvas, so its card starts
// as tall as its text needs. The card fades out at the end of a long page.
const spread = { width: 400, wide: 600, least: 120, most: 560, sources: 104 }
/** How wide a page is while the map of its research is unfolded. */
const mapWidth = 760
function stature(markdown: string, width: number) {
  const wide = (text: string) =>
    Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.55 : 1), 0)
  const rows = (text: string, room: number) => Math.max(1, Math.ceil((wide(text) * 13.5) / room))
  const room = width - 34
  let height = 62
  for (const piece of parse(markdown.slice(0, excerptSize))) {
    if (piece.kind === 'table')
      for (const row of piece.rows)
        height += 11 + 19 * Math.max(...row.map((c) => rows(words(c), room / row.length - 10)))
    else
      for (const line of linesOf([piece]))
        height += piece.kind === 'code' ? 18 + 19 * line.split('\n').length : 22 * rows(line, room)
    height += piece.kind === 'list' ? 3 : piece.kind === 'divider' ? 20 : 10
    if (height > spread.most) return spread.most
  }
  return Math.max(spread.least, Math.round(height))
}
const breadth = (markdown: string) =>
  parse(markdown.slice(0, excerptSize)).some((x) => x.kind === 'table' && x.rows[0].length > 3)
    ? spread.wide
    : spread.width
/** The taller size, if nothing else on the canvas is in the way. */
async function taller(tx: Query, actor: Actor, project: string, now: Bounds, height: number) {
  if (now.height == null || height <= now.height) return
  const taken = await occupied(tx, actor, project)
  const width = now.width ?? 300
  const free = taken.every(
    (r) =>
      (r.x === now.x && r.y === now.y) ||
      r.x >= now.x + width ||
      r.x + (r.width ?? 300) <= now.x ||
      r.y >= now.y + height + 16 ||
      r.y + (r.height ?? 176) <= now.y + now.height!
  )
  return free ? height : undefined
}

type Source = { url: string; title: string; image?: string }
/** The pages a document refers to, shown with it on the canvas. */
export async function citeSources(
  ctx: Context,
  actor: Actor,
  project: string,
  id: string,
  look: (cited: { url: string; title: string }[]) => Promise<Source[]>
) {
  const row = await sharedDocument(ctx.db, actor, project, id)
  if (!row) return
  const text = (row.snapshot && (await readSnapshot(ctx, row.snapshot, Infinity))) || row.plainText
  const links = new Map(addresses(parse(text)).map((link) => [link.url, link]))
  const pages = links.size ? await look([...links.values()].slice(0, 12)) : []
  const saved = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const card = await tx.one<Bounds & { payload: string }>(
      sql`SELECT payload_json AS payload,x,y,width,height FROM board_cards
        WHERE id=${id} AND project_id=${project} AND removed_at IS NULL`
    )
    if (!card) return false
    const payload = JSON.parse(card.payload)
    const known: Source[] = Array.isArray(payload.sources) ? payload.sources : []
    const next = pages.map(({ url, title, image }) => ({
      url,
      title: cut(title, 200),
      ...(image ? { image } : {})
    }))
    if (JSON.stringify(known) === JSON.stringify(next)) return false
    payload.sources = next
    const height =
      (known.length || !next.length
        ? undefined
        : await taller(tx, actor, project, card, (card.height ?? 0) + spread.sources)) ?? card.height
    await tx.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},height=${height},
      revision=revision+1,updated_at=${new Date().toISOString()} WHERE id=${id} AND project_id=${project}`)
    return true
  })
  if (saved)
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: id }
    )
}

/** How a question was looked into, kept with the page that concludes it. While
 * it runs the card is as large as the map. Afterwards it folds to the page. */
export async function drawMap(
  ctx: Context,
  actor: Actor,
  project: string,
  id: string,
  map: { state: string; branches: { parent?: string }[] },
  folded = false
) {
  const saved = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const card = await tx.one<Bounds & { payload: string }>(
      sql`SELECT payload_json AS payload,x,y,width,height FROM board_cards
        WHERE id=${id} AND project_id=${project} AND removed_at IS NULL`
    )
    if (!card) return false
    const payload = JSON.parse(card.payload)
    const started = !folded && payload.map?.state !== map.state && map.state === 'looking'
    payload.map = map
    let { x, y, width, height } = card
    if (started) {
      width = mapWidth
      height = 76 + map.branches.length * 124
      const others = (await occupied(tx, actor, project)).filter((r) => r.x !== x || r.y !== y)
      const clear = others.every(
        (r) =>
          r.x >= x + width! ||
          r.x + (r.width ?? 300) <= x ||
          r.y >= y + height! ||
          r.y + (r.height ?? 176) <= y
      )
      if (!clear) ({ x, y } = vacant(others, { width, height }))
    } else if (folded && payload.text) {
      width = breadth(payload.text)
      height = stature(payload.text, width) + (payload.sources?.length ? spread.sources : 0)
      // The card fades out at its end, so it may be shorter than its text.
      const free = below(await occupied(tx, actor, project), { x, y, width, height })
      if (free < height) height = Math.max(240, free)
    }
    // The person may be dragging this very card. Only a new size is a new version.
    const resized = started || folded ? 1 : 0
    await tx.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},x=${x},y=${y},
      width=${width},height=${height},revision=revision+${resized},updated_at=${new Date().toISOString()}
      WHERE id=${id} AND project_id=${project}`)
    return true
  })
  if (saved)
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: id }
    )
}
type Mapped = {
  state: string
  branches: { id: string; title: string; state: string; found?: string; sources: Source[] }[]
}
/** Pages with a record of how they were researched, latest first. */
export async function mapsOf(ctx: Context, actor: Actor, project: string, only?: string) {
  const rows = await ctx.db.rows<{ id: string; title: string; payload: string }>(
    sql`SELECT b.id,d.title,b.payload_json AS payload FROM board_cards b
      JOIN project_documents d ON d.card_id=b.id WHERE b.project_id=${project} AND b.removed_at IS NULL
      AND d.archived_at IS NULL AND b.payload_json LIKE '%"map":{"state"%' AND ${visibleCard(actor)}
      ${only ? sql`AND b.id=${only}` : sql.empty()}
      ORDER BY b.updated_at DESC LIMIT 20`
  )
  return rows.flatMap(({ payload, ...row }) => {
    const map = JSON.parse(payload).map as Mapped | undefined
    return map ? [{ ...row, map }] : []
  })
}
/** Nobody works on a map that was still growing when the app closed. */
export async function haltMaps(ctx: Context) {
  const rows = await ctx.db.rows<{ id: string; payload: string }>(
    sql`SELECT id,payload_json AS payload FROM board_cards WHERE payload_json LIKE '%"map":{"state":"looking"%'
      OR payload_json LIKE '%"map":{"state":"weighing"%'`
  )
  for (const { id, payload } of rows) {
    const next = JSON.parse(payload)
    next.map.state = 'stopped'
    for (const b of next.map.branches as Mapped['branches'])
      if (b.state === 'waiting' || b.state === 'looking') b.state = 'stopped'
    await ctx.db.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(next)} WHERE id=${id}`)
  }
}
/** Put a page nobody wrote on into the trash. */
export async function withdraw(ctx: Context, actor: Actor, project: string, id: string) {
  const gone = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const page = await tx.one<{ revision: number }>(
      sql`SELECT revision FROM project_documents WHERE card_id=${id} AND archived_at IS NULL AND trim(plain_text)=''`
    )
    if (page) await archiveFromBoard(tx, actor, project, id, page.revision, true)
    return !!page
  })
  if (gone)
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: id }
    )
}

async function history(db: Query, id: string, revision: number) {
  return (
    (await db.one<
      Snapshot & { refs: string; locations: string }
    >(sql`SELECT d.card_id AS id,d.title,d.revision,d.locations_json AS locations,
    d.default_mode AS mode,d.references_json AS refs,${contents},d.updated_at AS "updatedAt",
    d.edited_by AS "editedBy" FROM document_versions d WHERE d.card_id=${id} AND d.revision=${revision}`)) ??
    fail(404, 'version_not_found')
  )
}

async function saveVersion(tx: Query, project: string, row: Document, force = false) {
  const latest = await tx.one<{ time: string; rev: number }>(sql`SELECT saved_at AS time,revision AS rev
    FROM document_versions WHERE card_id=${row.id} ORDER BY revision DESC LIMIT 1`)
  if (latest?.rev === row.revision) return
  if (
    !force &&
    ((!row.snapshot && !row.plainText) || (latest && Date.now() - Date.parse(latest.time) < 300000))
  )
    return
  const refs = await outgoing(tx, project, row.id)
  await tx.rows(sql`INSERT INTO document_versions(card_id,revision,title,snapshot_b64,plain_text,
    default_mode,references_json,locations_json,edited_by,updated_at)
    VALUES(${row.id},${row.revision},${row.title},${row.snapshot},${row.plainText},${row.mode},
    ${JSON.stringify(refs.references)},${JSON.stringify(refs.locations)},${row.editedBy},${row.updatedAt}) ON CONFLICT DO NOTHING`)
  await tx.rows(sql`DELETE FROM document_versions WHERE card_id=${row.id} AND revision NOT IN
    (SELECT revision FROM document_versions WHERE card_id=${row.id} ORDER BY revision DESC LIMIT 30)`)
}

function dto(row: Document) {
  return { ...row, template: Boolean(row.template) }
}

/** What a page takes over from the page it was taken out of. */
type Origin = Bounds & { personal: number; sources: Source[] }

/** To the right of a page, clear of its unfolded map, if nothing lies there yet. */
async function beside(tx: Query, actor: Actor, project: string, page: Bounds, size: Partial<Bounds>) {
  const at = {
    x: page.x + Math.max(page.width ?? 300, mapWidth) + 30,
    y: page.y,
    width: size.width ?? null,
    height: size.height ?? null
  }
  const taken = await occupied(tx, actor, project)
  return taken.some((other) => covers(at, other)) ? {} : { x: at.x, y: at.y }
}

export async function createDocument(
  ctx: Context,
  actor: Actor,
  projectId: string,
  input: unknown,
  id: string = randomUUID(),
  takenFrom?: Origin
) {
  const db = ctx.db
  const data = creation.parse(input)
  const texts = [data.fromId, data.initialText, data.markdown].filter((v) => v !== undefined)
  if ((data.fromRevision && !data.fromId) || texts.length > 1) fail(400, 'invalid_document_source')
  const result = await db.transaction(async (tx) => {
    await lockProject(tx, projectId)
    const source = data.fromId ? await load(tx, projectId, data.fromId) : undefined
    const saved =
      source && data.fromRevision ? await history(tx, source.id, data.fromRevision) : undefined
    const origin = saved ?? source
    const name =
      data.title ??
      (origin ? tr('{note} copy', { note: (origin.title || tr('Untitled')).slice(0, 250) }) : '')
    const made = data.markdown?.trim() ? compose(data.markdown, name) : undefined
    const text = origin?.plainText ?? made?.plainText ?? data.initialText ?? ''
    const snapshot = origin?.snapshot ?? made?.snapshot ?? null
    const markdown =
      made?.markdown ??
      (snapshot ? await readSnapshot(ctx, snapshot)?.catch(() => undefined) : undefined)
    const view = data.mode ?? origin?.mode ?? 'page'
    const sources = takenFrom?.sources ?? []
    const size = made && {
      width: breadth(made.markdown),
      height: stature(made.markdown, breadth(made.markdown)) + (sources.length ? spread.sources : 0)
    }
    const card = await insertCard(tx, actor, projectId, {
      id,
      cardType: 'material',
      payload: { ...material(id, name, text, 1, view, markdown), ...(sources.length && { sources }) },
      personal: !!takenFrom?.personal,
      ...size,
      ...(takenFrom && size && (await beside(tx, actor, projectId, takenFrom, size)))
    })
    await tx.rows(sql`INSERT INTO project_documents(card_id,title,default_mode,snapshot_b64,plain_text,edited_by)
        VALUES(${id},${name},${view},${snapshot},${text},${actor.user.id})`)
    if (source) {
      const metadata = saved
        ? { references: JSON.parse(saved.refs), locations: JSON.parse(saved.locations) }
        : await outgoing(tx, projectId, source.id)
      await index(tx, projectId, id, metadata.references, metadata.locations)
    }
    return { card, document: dto(await load(tx, projectId, id)) }
  })
  await announceCard(ctx, actor, result.card)
  return result.document
}

async function updateDocument(
  tx: Query,
  actor: Actor,
  projectId: string,
  id: string,
  data: z.infer<typeof edit>,
  checkpoint = false,
  /** The start of the new body, when there is one. */
  markdown?: string
) {
  const current = await load(tx, projectId, id)
  if (current.revision !== data.revision) fail(409, 'stale_document', { revision: current.revision })
  if (current.archivedAt && data.archived !== false) fail(409, 'archived_document')
  const now = new Date().toISOString()
  const next: Document = {
    id,
    title: data.title ?? current.title,
    plainText: data.plainText ?? current.plainText,
    mode: data.mode ?? current.mode,
    snapshot: data.snapshot ?? current.snapshot,
    revision: current.revision + 1,
    editedBy: actor.user.id,
    updatedAt: now,
    template: data.template === undefined ? current.template : Number(data.template),
    archivedAt: data.archived ? now : null
  }
  if (current.archivedAt && data.archived === false) await makeRoom(tx, actor, projectId, id)
  await saveVersion(tx, projectId, current, checkpoint || !!data.archived)
  await tx.rows(sql`UPDATE project_documents SET title=${next.title},default_mode=${next.mode},
        snapshot_b64=${next.snapshot},plain_text=${next.plainText},revision=${next.revision},
        is_template=${next.template},edited_by=${next.editedBy},updated_at=${now},archived_at=${next.archivedAt}
        WHERE card_id=${id}`)
  if (data.snapshot) await index(tx, projectId, id, data.references ?? [], data.locations)
  const card = await tx.one<Bounds & { payload: string }>(
    sql`SELECT payload_json AS payload,x,y,width,height FROM board_cards WHERE project_id=${projectId} AND id=${id}`
  )
  const shown = card ? JSON.parse(card.payload) : {}
  if (markdown === undefined && !data.snapshot && data.plainText === undefined) markdown = shown.text
  const payload = {
    ...material(id, next.title, next.plainText, next.revision, next.mode, markdown),
    ...(shown.sources?.length ? { sources: shown.sources } : {}),
    ...(shown.map ? { map: shown.map } : {})
  }
  const extra = shown.sources?.length ? spread.sources : 0
  const height =
    (card && markdown && !data.archived
      ? await taller(tx, actor, projectId, card, stature(markdown, card.width ?? 300) + extra)
      : undefined) ??
    card?.height ??
    null
  await tx.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},height=${height},revision=revision+1,
        updated_at=${now} WHERE project_id=${projectId} AND id=${id}`)
  return { revision: next.revision, updatedAt: now, archivedAt: next.archivedAt }
}

// Active, shared documents only: never a stale card, a private report or a page of another project.
export async function sharedDocument(
  db: Query,
  actor: Actor,
  project: string,
  id: string,
  write = false
) {
  const member = await membership(db, actor, actor.workspaceId, write, project)
  if (member.role !== actor.role) fail(403, 'membership_changed')
  return db.one<Document>(sql`SELECT ${summary},${contents} ${from} JOIN projects p ON p.id=b.project_id
    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${actor.user.id}
    WHERE p.id=${project} AND p.workspace_id=${actor.workspaceId} AND p.archived_at IS NULL
    AND m.role=${member.role} AND d.card_id=${id}
    AND b.card_type='material' AND b.personal=0 AND b.removed_at IS NULL AND d.archived_at IS NULL
    ${write && db.dialect === 'pg' ? sql`FOR SHARE OF m` : sql.empty()}`)
}

// Decode outside the lock. Look at the document again under the same project lock
// as manual saves.
export async function saveDocumentProse(
  ctx: Context,
  actor: Actor,
  project: string,
  before: Document,
  body: { plainText: string; snapshot: string; markdown: string; previews?: Map<string, string> }
) {
  await ctx.security.guard(actor, {
    tier: 1,
    action: 'document.edit',
    label: tr('Edit the text of a shared document'),
    projectId: project
  })
  const saved = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const current = await sharedDocument(tx, actor, project, before.id, true)
    if (current?.revision !== before.revision) return
    const { id, revision } = current
    const refs = await outgoing(tx, project, id)
    for (const location of refs.locations) {
      const preview = body.previews?.get(location.blockId)
      if (preview !== undefined) location.preview = preview
    }
    const change = edit.parse({
      revision,
      plainText: body.plainText,
      snapshot: body.snapshot,
      ...refs
    })
    const result = await updateDocument(tx, actor, project, id, change, true, body.markdown)
    const row = await load(tx, project, id)
    if (
      row.revision !== result.revision ||
      row.plainText !== body.plainText ||
      row.snapshot !== body.snapshot
    )
      fail(409, 'document_save_failed')
    return row
  })
  if (saved)
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: saved.id }
    )
  return saved
}

// Called with the project lock held, after checking both the card revision
// and the document revision from the same row as the archive flag.
/** Another title, with everything else as it is. Whoever writes in it at the moment goes on. */
export async function retitleDocument(
  ctx: Context,
  actor: Actor,
  project: string,
  id: string,
  title: string,
  /** Only while it still has this title. */
  from?: string
) {
  await ctx.security.guard(actor, {
    tier: 1,
    action: 'document.edit',
    label: tr('Edit document'),
    projectId: project
  })
  await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const row = (await sharedDocument(tx, actor, project, id, true)) ?? fail(404, 'document_not_found')
    if (from !== undefined && row.title !== from) fail(409, 'edit_conflict')
    return updateDocument(tx, actor, project, id, edit.parse({ revision: row.revision, title }))
  })
  await ctx.security.publish(
    { workspaceId: actor.workspaceId },
    { type: 'board:changed', projectId: project, blockId: id }
  )
}
export function archiveFromBoard(
  tx: Query,
  actor: Actor,
  projectId: string,
  id: string,
  revision: number,
  archived: boolean
) {
  return updateDocument(tx, actor, projectId, id, { revision, archived })
}

export function installDocuments(ctx: Context) {
  const { app, db } = ctx
  const inspect = snapshotReader(app)
  app.addHook('onReady', () => haltMaps(ctx))
  async function resolve(req: FastifyRequest, action?: DeskAction) {
    const { documentId } = docs.parse(req.params)
    return { id: documentId, ...(await access(ctx, req, action)) }
  }

  app.get(base, async (req) => {
    const { projectId } = await access(ctx, req)
    const { q, archived } = z
      .object({ q: z.string().trim().max(255).optional(), archived: z.enum(['0', '1']).optional() })
      .parse(req.query)
    const term = q?.replace(/[!%_]/g, (c) => '!' + c)
    const pattern = '%' + term + '%'
    const rows = await db.rows<Omit<Document, 'snapshot' | 'plainText'> & { excerpt: string }>(sql`SELECT
      ${summary},substr(d.plain_text,1,240) AS excerpt ${from} WHERE b.project_id=${projectId}
      AND d.archived_at IS ${archived === '1' ? sql`NOT NULL` : sql`NULL`}
      ${term ? sql`AND (lower(d.title) LIKE lower(${pattern}) ESCAPE '!' OR lower(d.plain_text) LIKE lower(${pattern}) ESCAPE '!')` : sql.empty()}
      ORDER BY d.updated_at DESC,d.card_id`)
    return rows.map((row) => ({ ...row, template: Boolean(row.template) }))
  })

  app.get(detail, async (req, reply) => {
    const { projectId, id } = await resolve(req)
    reply.header('Cache-Control', 'private, no-store')
    return db.transaction(async (tx) => ({
      ...dto(await load(tx, projectId, id)),
      ...(await links(tx, projectId, id))
    }))
  })

  // Load rich previews on demand. Normal sync and search never transfer
  // property values, and restoring a source re-enables its backlinks.
  app.get(detail + '/backlinks', async (req, reply) => {
    const { projectId, id } = await resolve(req)
    const { after } = z.strictObject({ after: Id.optional() }).parse(req.query)
    reply.header('Cache-Control', 'private, no-store')
    return db.transaction(async (tx) => {
      const target = await tx.one(sql`SELECT d.card_id ${from} WHERE d.card_id=${id}
        AND b.project_id=${projectId} AND d.archived_at IS NULL`)
      if (!target) fail(404, 'document_not_found')
      const rows = await tx.rows<{ id: string; title: string; template: number; locations: string }>(sql`
        SELECT d.card_id AS id,d.title,d.is_template AS template,l.locations_json AS locations ${from}
        JOIN document_links l ON l.source_id=d.card_id
        WHERE l.target_id=${id} AND b.project_id=${projectId} AND d.archived_at IS NULL
        ${after ? sql`AND d.card_id>${after}` : sql.empty()}
        ORDER BY d.card_id LIMIT 13`)
      const items = rows.slice(0, 12).map((row) => ({
        id: row.id,
        title: row.title,
        locations: (JSON.parse(row.locations) as Location[]).map((loc) => {
          if (row.template || loc.kind !== 'database') delete loc.properties
          return loc
        })
      }))
      return { items, next: rows.length > items.length ? items.at(-1)?.id : undefined }
    })
  })

  app.post(base, { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const { actor, projectId } = await access(ctx, req, {
      action: 'document.edit',
      label: tr('Create document')
    })
    return createDocument(ctx, actor, projectId, req.body)
  })

  app.post(detail + '/branches/:branch', async (req) => {
    const { id, actor, projectId } = await resolve(req, {
      action: 'document.edit',
      label: tr('Create document')
    })
    const { branch } = z.object({ branch: z.string() }).parse(req.params)
    const [page] = await mapsOf(ctx, actor, projectId, id)
    const taken = page?.map.branches.find((b) => b.id === branch)
    if (!taken?.found) fail(404, 'document_not_found')
    const card = await db.one<Bounds & { personal: number }>(
      sql`SELECT x,y,width,height,personal FROM board_cards WHERE id=${id}`
    )
    const written = { title: taken.title, markdown: taken.found }
    return createDocument(ctx, actor, projectId, written, undefined, {
      ...card!,
      sources: taken.sources
    })
  })

  app.put(detail, { bodyLimit: maxSnapshot * 2 }, async (req) => {
    const { id, actor, workspaceId, projectId } = await resolve(req, {
      action: 'document.edit',
      label: tr('Edit document')
    })
    const data = edit.parse(req.body)
    if (
      (data.snapshot !== undefined) !== (data.plainText !== undefined) ||
      (data.references !== undefined && data.snapshot === undefined) ||
      (data.locations !== undefined && !data.references)
    )
      fail(400, 'incomplete_document')
    if (
      data.locations &&
      (Buffer.byteLength(JSON.stringify(data.locations)) > 256 * 1024 ||
        data.locations.some((v) => !data.references!.includes(v.targetId)))
    )
      fail(400, 'invalid_reference_locations')
    let markdown: string | undefined
    if (data.snapshot) {
      markdown = await inspect(data.snapshot)
      // Decoding is asynchronous. Check this session again before committing.
      const current = await ctx.security.actor(req, workspaceId, true, projectId)
      if (current.user.id !== actor.user.id || current.deviceId !== actor.deviceId)
        fail(403, 'login_changed')
    }
    const result = await db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      if (
        !(await tx.one(
          sql`SELECT id FROM projects WHERE id=${projectId} AND workspace_id=${workspaceId} AND archived_at IS NULL`
        ))
      )
        fail(404, 'project_not_found')
      return updateDocument(tx, actor, projectId, id, data, false, markdown)
    })
    // Only a key is broadcast. Readers resolve the snapshot using their own current session.
    await ctx.security.publish({ workspaceId }, { type: 'board:changed', projectId, blockId: id })
    return result
  })

  app.get(detail + '/versions', async (req) => {
    const { id, projectId } = await resolve(req)
    await load(db, projectId, id)
    return db.rows(sql`SELECT v.revision,v.title,v.default_mode AS mode,v.saved_at AS "savedAt",
      v.updated_at AS "updatedAt",u.name AS author,substr(v.plain_text,1,280) AS excerpt
      FROM document_versions v LEFT JOIN users u ON u.id=v.edited_by WHERE v.card_id=${id}
      ORDER BY v.revision DESC`)
  })

  app.post(detail + '/versions', async (req) => {
    const { id, projectId } = await resolve(req, tr('Save a version of the document'))
    const { revision } = z.strictObject({ revision: version }).parse(req.body)
    return db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      const row = await load(tx, projectId, id)
      if (revision !== row.revision) fail(409, 'stale_document')
      await saveVersion(tx, projectId, row, true)
      return { revision }
    })
  })
}

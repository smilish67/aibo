import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { access, lockProject, projectKeys, projectRoot, type DeskAction } from './access.ts'
import { announceCard, insertCard, makeRoom } from './board.ts'
import { maxSnapshot, snapshotValidator } from './snapshots.ts'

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

function material(id: string, name: string, text: string, revision: number, view: string) {
  // The card and the assistant see an excerpt, never editor bytes or blobs.
  const excerpt = text.slice(0, 8192).replace(/[\uD800-\uDBFF]$/, '')
  return {
    documentId: id,
    documentRevision: revision,
    defaultMode: view,
    title: name || '제목 없음',
    text: excerpt,
    summary: excerpt.slice(0, 360).replace(/[\uD800-\uDBFF]$/, '')
  }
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

export async function createDocument(
  ctx: Context,
  actor: Actor,
  projectId: string,
  input: unknown,
  id: string = randomUUID()
) {
  const db = ctx.db
  const data = creation.parse(input)
  if ((data.fromRevision && !data.fromId) || (data.fromId && data.initialText !== undefined))
    fail(400, 'invalid_document_source')
  const result = await db.transaction(async (tx) => {
    await lockProject(tx, projectId)
    const source = data.fromId ? await load(tx, projectId, data.fromId) : undefined
    const saved =
      source && data.fromRevision ? await history(tx, source.id, data.fromRevision) : undefined
    const origin = saved ?? source
    const name = data.title ?? (origin ? (origin.title || '제목 없음').slice(0, 250) + ' 사본' : '')
    const text = origin?.plainText ?? data.initialText ?? ''
    const view = data.mode ?? origin?.mode ?? 'page'
    const card = await insertCard(tx, actor, projectId, {
      id,
      cardType: 'material',
      payload: material(id, name, text, 1, view)
    })
    await tx.rows(sql`INSERT INTO project_documents(card_id,title,default_mode,snapshot_b64,plain_text,edited_by)
        VALUES(${id},${name},${view},${origin?.snapshot ?? null},${text},${actor.user.id})`)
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
  data: z.infer<typeof edit>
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
  await saveVersion(tx, projectId, current, !!data.archived)
  await tx.rows(sql`UPDATE project_documents SET title=${next.title},default_mode=${next.mode},
        snapshot_b64=${next.snapshot},plain_text=${next.plainText},revision=${next.revision},
        is_template=${next.template},edited_by=${next.editedBy},updated_at=${now},archived_at=${next.archivedAt}
        WHERE card_id=${id}`)
  if (data.snapshot) await index(tx, projectId, id, data.references ?? [], data.locations)
  const payload = material(id, next.title, next.plainText, next.revision, next.mode)
  await tx.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},revision=revision+1,
        updated_at=${now} WHERE project_id=${projectId} AND id=${id}`)
  return { revision: next.revision, updatedAt: now, archivedAt: next.archivedAt }
}

// Called with the project lock held, after checking both the card revision
// and the document revision from the same row as the archive flag.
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
  const inspect = snapshotValidator(app)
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
      label: '문서 만들기'
    })
    return createDocument(ctx, actor, projectId, req.body)
  })

  app.put(detail, { bodyLimit: maxSnapshot * 2 }, async (req) => {
    const { id, actor, workspaceId, projectId } = await resolve(req, {
      action: 'document.edit',
      label: '문서 편집'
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
    if (data.snapshot) {
      await inspect(data.snapshot)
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
      return updateDocument(tx, actor, projectId, id, data)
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
    const { id, projectId } = await resolve(req, '문서 버전 저장')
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

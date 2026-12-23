import { createHash, randomUUID } from 'node:crypto'
import { constants, lstat, mkdir, open, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyRequest } from 'fastify'
import type { BoardCard } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest } from '../security/identity.ts'
import { access, projectKeys, projectRoot, lockProject, type DeskAction } from './access.ts'
import { announceCard, insertCard, personalMaterial } from './board.ts'
import { imageType } from '../work/attachments.ts'
import { lockProject as lockWritableProject } from '../work/plane-trash.ts'

const files = projectRoot + '/files'
// Editor blob IDs are opaque keys. They never participate in a filesystem path.
const blobKey = z.string().regex(/^[A-Za-z0-9._~+=:/-]{1,512}$/)
const uploadLimit = 32 * 1024 * 1024
const storage = (id: string) => 'project-' + id
// Only project- paths are eligible for project cards, issue attachments and editor blobs.
const personalStorage = (id: string) => 'companion-' + id
function detect(data: Buffer, filename: string, partial = false): { mime: string; text?: string } {
  const image = imageType(data)
  if (image.startsWith('image/')) return { mime: image }
  if (data.toString('ascii', 0, 5) === '%PDF-') return { mime: 'application/pdf' }
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE')
    return { mime: 'audio/wav' }
  if (data.toString('ascii', 4, 8) === 'ftyp' && /\.mp4$/i.test(filename)) return { mime: 'video/mp4' }
  if (data.toString('ascii', 0, 3) === 'ID3' && /\.mp3$/i.test(filename)) return { mime: 'audio/mpeg' }
  if (
    !data.includes(0) &&
    /\.(?:md|txt|json|js|jsx|mjs|ts|tsx|csv|srt|vtt|html|xml|css|scss|py|go|rs|java|c|cpp|h|toml|ya?ml|log|sql|ini|sh|diff)$/i.test(
      filename
    )
  ) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: partial })
      return { mime: 'text/plain', text }
    } catch {}
  }
  return { mime: 'application/octet-stream' }
}

export type ProjectFile = {
  id: string
  storage_path: string
  filename: string
  size_bytes: number | string // PostgreSQL returns bigint as text.
}

// Pin the storage directory on Linux so replacing it cannot redirect a read or write.
async function fileDirectory(ctx: Context) {
  const root = join(ctx.dataRoot, 'project-files')
  if (!(await lstat(ctx.dataRoot)).isDirectory() || !(await lstat(root)).isDirectory())
    fail(404, 'file_not_found')
  const dir =
    process.platform === 'linux'
      ? await open(root, constants.O_DIRECTORY | constants.O_NOFOLLOW)
      : undefined
  return { dir, path: dir ? '/proc/self/fd/' + dir.fd : root }
}

// Callers authorize the scope. Only the server-generated UUID determines the path.
export async function readProjectFile(ctx: Context, row: ProjectFile, limit = uploadLimit) {
  const size = Number(row.size_bytes)
  if (
    !z.uuid().safeParse(row.id).success ||
    (row.storage_path !== storage(row.id) && row.storage_path !== personalStorage(row.id)) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > uploadLimit
  )
    return
  const { dir, path: root } = await fileDirectory(ctx)
  try {
    const path = join(root, row.storage_path)
    const entry = await lstat(path)
    if (!entry.isFile() || entry.nlink !== 1) return
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await file.stat()
      if (
        !info.isFile() ||
        info.dev !== entry.dev ||
        info.ino !== entry.ino ||
        info.nlink !== 1 ||
        info.size !== size
      )
        return
      const data = Buffer.alloc(Math.min(size, limit))
      let offset = 0
      while (offset < data.length) {
        const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
        if (!bytesRead) return
        offset += bytesRead
      }
      return data
    } finally {
      await file.close()
    }
  } finally {
    await dir?.close()
  }
}

/** Keeps a file with the project, as if the person had uploaded it. */
export async function keepProjectFile(ctx: Context, a: Actor, p: string, name: string, bytes: Buffer) {
  if (bytes.length > uploadLimit) fail(413, 'file_too_large')
  const id = randomUUID()
  const filename =
    Array.from(name.replace(/[\\/\u0000-\u001f\u007f]/g, '_'))
      .slice(0, 240)
      .join('') || 'file'
  await mkdir(join(ctx.dataRoot, 'project-files'), { recursive: true, mode: 0o700 })
  const { dir, path: root } = await fileDirectory(ctx)
  const path = join(root, storage(id))
  try {
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    await ctx.db
      .transaction(async (tx) => {
        await lockWritableProject(tx, a, p)
        await tx.rows(sql`INSERT INTO attachments(id,workspace_id,project_id,filename,mime_type,size_bytes,storage_path,created_by)
          VALUES(${id},${a.workspaceId},${p},${filename},${detect(bytes, filename).mime},${bytes.length},${storage(id)},${a.user.id})`)
      })
      .catch(async (error) => {
        await unlink(path)
        throw error
      })
  } finally {
    await dir?.close()
  }
  return { id, filename }
}

/** A copy that was made for something that never came about. */
export async function dropProjectFile(ctx: Context, a: Actor, p: string, id: string) {
  const text = sql`${'%' + id + '%'}`
  const gone = await ctx.db.transaction(async (tx) => {
    await lockWritableProject(tx, a, p)
    const used = await tx.one(sql`SELECT 1 FROM issue_details WHERE links_json LIKE ${text}
      UNION ALL SELECT 1 FROM document_assets WHERE attachment_id=${id}
      UNION ALL SELECT 1 FROM board_cards WHERE project_id=${p} AND payload_json LIKE ${text}`)
    if (used) return
    return tx.one(sql`DELETE FROM attachments WHERE id=${id} AND project_id=${p} AND message_id IS NULL
      AND storage_path=${storage(id)} RETURNING id`)
  })
  if (gone) await unlink(join(ctx.dataRoot, 'project-files', storage(id))).catch(() => {})
}

export async function projectText(ctx: Context, row: ProjectFile) {
  const bytes = await readProjectFile(ctx, row, 8192).catch(() => undefined)
  if (!bytes) return
  const partial = bytes.length < Number(row.size_bytes)
  const { text } = detect(bytes, row.filename, partial)
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) return
  return { text, partial }
}

async function companionUpload(req: FastifyRequest) {
  let file: { filename: string; bytes: Buffer } | undefined
  // Consume the whole form so an extra file cannot silently turn into a partial success.
  for await (const part of req.parts()) {
    if (file || part.type !== 'file' || part.fieldname !== 'file') fail(400, 'file_required')
    const filename = part.filename
    if (!filename || /[\\/\x00-\x1f\x7f]/.test(filename) || Array.from(filename).length > 255)
      fail(400, 'invalid_filename')
    const bytes = await part.toBuffer()
    if (part.file.truncated || bytes.length > uploadLimit) fail(413, 'file_too_large')
    file = { filename, bytes }
  }
  return file ?? fail(400, 'file_required')
}

async function addCompanionFile(ctx: Context, req: FastifyRequest) {
  const { workspaceId, projectId } = projectKeys.parse(req.params)
  const initial = await ctx.security.actor(req, workspaceId, true, projectId)
  const { requestId } = z
    .strictObject({ requestId: z.uuid(), area: z.string().optional() })
    .parse(req.query)
  const { filename, bytes } = await companionUpload(req)
  const { actor } = await access(ctx, req, tr('Add material only you see'))
  if (initial.user.id !== actor.user.id) fail(403, 'forbidden')
  const userId = actor.user.id
  const cardId =
    'companion-' + digest(JSON.stringify([workspaceId, projectId, userId, requestId.toLowerCase()]))
  const id = randomUUID()
  const mime = detect(bytes, filename).mime
  await mkdir(join(ctx.dataRoot, 'project-files'), { recursive: true, mode: 0o700 })
  const { dir, path: root } = await fileDirectory(ctx)
  const path = join(root, personalStorage(id))
  let created = false
  let result: BoardCard
  try {
    result = await ctx.db.transaction(async (tx) => {
      await lockWritableProject(tx, actor, projectId)
      const prior = await personalMaterial(tx, actor, projectId, cardId)
      if (prior) {
        const key = z.uuid().safeParse(prior.payload.attachmentId)
        if (!key.success) fail(409, 'idempotency_conflict')
        const file =
          await tx.one<ProjectFile>(sql`SELECT id,filename,storage_path,size_bytes FROM attachments
          WHERE id=${key.data} AND project_id=${projectId} AND workspace_id=${workspaceId}
          AND created_by=${userId} AND message_id IS NULL AND storage_path=${personalStorage(key.data)}`)
        if (
          !file ||
          file.filename !== filename ||
          Number(file.size_bytes) !== bytes.length ||
          !(await readProjectFile(ctx, file).catch(() => undefined))?.equals(bytes)
        )
          fail(409, 'idempotency_conflict')
        return prior
      }
      await tx.rows(sql`INSERT INTO attachments(id,workspace_id,project_id,filename,mime_type,size_bytes,storage_path,created_by)
        VALUES(${id},${workspaceId},${projectId},${filename},${mime},${bytes.length},${personalStorage(id)},${userId})`)
      const card = await insertCard(tx, actor, projectId, {
        id: cardId,
        cardType: 'material',
        personal: true,
        payload: { title: filename, attachmentId: id, mimeType: mime, sizeBytes: bytes.length }
      })
      // Only the winning transaction creates a file. Track ownership from open
      // onwards so a partial write or failed commit also removes the new bytes.
      const file = await open(path, 'wx', 0o600)
      created = true
      try {
        await file.writeFile(bytes)
      } finally {
        await file.close()
      }
      return card
    })
  } catch (error) {
    // A disconnect can lose the commit acknowledgement after both rows are durable.
    // Never delete the winning upload on a retryable transport error.
    if (created && !(await ctx.db.one(sql`SELECT id FROM attachments WHERE id=${id}`)))
      await unlink(path)
    throw error
  } finally {
    await dir?.close()
  }
  if (created) await announceCard(ctx, actor, result)
  return result
}

export function installFiles(ctx: Context) {
  const { app, db } = ctx
  const root = join(ctx.dataRoot, 'project-files')
  app.post(projectRoot + '/companion-files', async (req) => addCompanionFile(ctx, req))
  app.get(projectRoot + '/document-assets', async (req) => {
    const { projectId, workspaceId } = await access(ctx, req)
    const { key } = z.strictObject({ key: blobKey }).parse(req.query)
    const row =
      await db.one(sql`SELECT a.id FROM document_assets d JOIN attachments a ON d.attachment_id=a.id
      WHERE d.project_id=${projectId} AND a.project_id=${projectId} AND a.workspace_id=${workspaceId}
        AND a.message_id IS NULL AND a.storage_path='project-' || a.id AND d.blob_key=${key}`)
    return row ?? null
  })
  app.post(files, async (req) => {
    // Keep both access checks. Route notices for editor blobs to the same
    // surface as document edits so a late notice cannot replace a recovery hint.
    const action: DeskAction = Object.hasOwn(req.query ?? {}, 'documentAsset')
      ? { action: 'document.edit', label: tr('Add a file to the document') }
      : tr('Add a file to the project')
    const { actor, projectId, workspaceId } = await access(ctx, req, action)
    const { documentAsset } = z.object({ documentAsset: blobKey.optional() }).parse(req.query)
    const part = await req.file()
    if (!part) fail(400, 'file_required')
    const bytes = await part.toBuffer()
    if (part.file.truncated) fail(413, 'file_too_large')
    await access(ctx, req, action)
    const id = randomUUID()
    const filename =
      Array.from(part.filename.replace(/[\\/\u0000-\u001f\u007f]/g, '_'))
        .slice(0, 240)
        .join('') || 'file'
    const mimeType = detect(bytes, filename).mime
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) fail(404, 'file_not_found')
    const path = join(root, storage(id))
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    let stored: string
    try {
      const hash = documentAsset && createHash('sha256').update(bytes).digest('hex')
      stored = await db.transaction(async (tx) => {
        if (documentAsset) {
          await lockProject(tx, projectId)
          const existing = await tx.one<{
            id: string | null
            sha256: string
          }>(sql`SELECT a.id,d.sha256 FROM document_assets d LEFT JOIN attachments a
            ON d.attachment_id=a.id AND a.project_id=d.project_id AND a.workspace_id=${workspaceId}
            AND a.message_id IS NULL AND a.storage_path='project-' || a.id
            WHERE d.project_id=${projectId} AND d.blob_key=${documentAsset}`)
          if (existing) {
            if (!existing.id || existing.sha256 !== hash) fail(409, 'document_asset_conflict')
            return existing.id
          }
        }
        await tx.rows(sql`INSERT INTO attachments(id,workspace_id,project_id,filename,mime_type,size_bytes,storage_path,created_by)
        VALUES(${id},${workspaceId},${projectId},${filename},${mimeType},${bytes.length},${storage(id)},${actor.user.id})`)
        if (documentAsset)
          await tx.rows(sql`INSERT INTO document_assets(project_id,blob_key,attachment_id,sha256)
          VALUES(${projectId},${documentAsset},${id},${hash})`)
        return id
      })
    } catch (err) {
      await unlink(path)
      throw err
    }
    if (stored !== id) await unlink(path)
    return {
      id: stored,
      filename,
      mimeType,
      sizeBytes: bytes.length,
      url: '/api/workspaces/' + workspaceId + '/projects/' + projectId + '/files/' + stored
    }
  })
  app.get(files + '/:id', async (req, reply) => {
    const { actor, workspaceId, projectId } = await access(ctx, req)
    const { id } = projectKeys.extend({ id: z.uuid() }).parse(req.params)
    const payload = db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`
    const row =
      await db.one<ProjectFile>(sql`SELECT id,filename,storage_path,size_bytes FROM attachments f
      WHERE id=${id} AND workspace_id=${workspaceId} AND project_id=${projectId} AND message_id IS NULL
      AND (storage_path=${storage(id)} OR (storage_path=${personalStorage(id)}
        AND f.created_by=${actor.user.id} AND EXISTS (
          SELECT 1 FROM board_cards b WHERE b.project_id=f.project_id AND b.created_by=f.created_by
          AND b.personal=1 AND b.card_type='material' AND b.removed_at IS NULL
          AND (${payload} ->> 'attachmentId')=f.id)))`)
    if (!row) fail(404, 'file_not_found')
    const bytes = await readProjectFile(ctx, row).catch(() => undefined)
    if (!bytes) fail(404, 'file_not_found')
    const { mime } = detect(bytes, row.filename)
    const mode = mime === 'application/octet-stream' ? 'attachment' : 'inline'
    const safe = encodeURIComponent(row.filename).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16)
    )
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Disposition', mode + "; filename*=UTF-8''" + safe)
      .type(mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime)
      .send(bytes)
  })
}

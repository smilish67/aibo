import { createHash, randomUUID } from 'node:crypto'
import { constants, lstat, mkdir, open, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Context } from '../contract.ts'
import { access, projectKeys, projectRoot, lockProject, type DeskAction } from './access.ts'
import { imageType } from '../work/attachments.ts'

const files = projectRoot + '/files'
// Editor blob IDs are opaque keys. They never participate in a filesystem path.
const blobKey = z.string().regex(/^[A-Za-z0-9._~+=:/-]{1,512}$/)
const uploadLimit = 32 * 1024 * 1024
const storage = (id: string) => 'project-' + id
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

// Only the server-generated UUID determines the path. Pin the storage directory on
// Linux so replacing it between validation and open cannot redirect a read.
async function readProjectFile(ctx: Context, row: ProjectFile, limit = uploadLimit) {
  const size = Number(row.size_bytes)
  if (
    !z.uuid().safeParse(row.id).success ||
    row.storage_path !== storage(row.id) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > uploadLimit
  )
    return
  const root = join(ctx.dataRoot, 'project-files')
  if (!(await lstat(ctx.dataRoot)).isDirectory() || !(await lstat(root)).isDirectory()) return
  const dir =
    process.platform === 'linux'
      ? await open(root, constants.O_DIRECTORY | constants.O_NOFOLLOW)
      : undefined
  try {
    const path = join(dir ? '/proc/self/fd/' + dir.fd : root, storage(row.id))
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

export async function projectText(ctx: Context, row: ProjectFile) {
  const bytes = await readProjectFile(ctx, row, 8192).catch(() => undefined)
  if (!bytes) return
  const partial = bytes.length < Number(row.size_bytes)
  const { text } = detect(bytes, row.filename, partial)
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) return
  return { text, partial }
}

export function installFiles(ctx: Context) {
  const { app, db } = ctx
  const root = join(ctx.dataRoot, 'project-files')
  app.get(projectRoot + '/document-assets', async (req) => {
    const { projectId, workspaceId } = await access(ctx, req)
    const { key } = z.strictObject({ key: blobKey }).parse(req.query)
    const row =
      await db.one(sql`SELECT a.id FROM document_assets d JOIN attachments a ON d.attachment_id=a.id
      WHERE d.project_id=${projectId} AND a.project_id=${projectId} AND a.workspace_id=${workspaceId}
        AND a.message_id IS NULL AND d.blob_key=${key}`)
    return row ?? null
  })
  app.post(files, async (req) => {
    // Keep both access checks. Route notices for editor blobs to the same
    // surface as document edits so a late notice cannot replace a recovery hint.
    const action: DeskAction = Object.hasOwn(req.query ?? {}, 'documentAsset')
      ? { action: 'document.edit', label: '문서에 파일 추가' }
      : '프로젝트에 파일 추가'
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
            id: string
            sha256: string
          }>(sql`SELECT attachment_id AS id,sha256
            FROM document_assets WHERE project_id=${projectId} AND blob_key=${documentAsset}`)
          if (existing) {
            if (existing.sha256 !== hash) fail(409, 'document_asset_conflict')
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
    const { workspaceId, projectId } = await access(ctx, req)
    const { id } = projectKeys.extend({ id: z.uuid() }).parse(req.params)
    const row = await db.one<ProjectFile>(sql`SELECT id,filename,storage_path,size_bytes FROM attachments
      WHERE id=${id} AND workspace_id=${workspaceId} AND project_id=${projectId} AND message_id IS NULL AND storage_path=${storage(id)}`)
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

import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, unlink, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Context } from '../contract.ts'
import { access, projectKeys, projectRoot } from './access.ts'
import { imageType } from '../work/attachments.ts'

const files = projectRoot + '/files'
const storage = (id: string) => 'project-' + id
function detect(data: Buffer, filename: string) {
  const image = imageType(data)
  if (image.startsWith('image/')) return image
  if (data.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE')
    return 'audio/wav'
  if (data.toString('ascii', 4, 8) === 'ftyp' && /\.mp4$/i.test(filename)) return 'video/mp4'
  if (data.toString('ascii', 0, 3) === 'ID3' && /\.mp3$/i.test(filename)) return 'audio/mpeg'
  if (
    !data.includes(0) &&
    /\.(?:md|txt|json|js|jsx|mjs|ts|tsx|csv|srt|vtt|html|xml|css|scss|py|go|rs|java|c|cpp|h|toml|ya?ml|log|sql|ini|sh|diff)$/i.test(
      filename
    )
  ) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(data)
      return 'text/plain'
    } catch {}
  }
  return 'application/octet-stream'
}

export function installFiles(ctx: Context) {
  const { app, db } = ctx
  const root = join(ctx.dataRoot, 'project-files')
  app.post(files, async (req) => {
    const { actor, projectId, workspaceId } = await access(ctx, req, '프로젝트에 파일 추가')
    const part = await req.file()
    if (!part) fail(400, 'file_required')
    const bytes = await part.toBuffer()
    if (part.file.truncated) fail(413, 'file_too_large')
    const id = randomUUID()
    const filename =
      Array.from(part.filename.replace(/[\\/\u0000-\u001f\u007f]/g, '_'))
        .slice(0, 240)
        .join('') || 'file'
    const mimeType = detect(bytes, filename)
    await mkdir(root, { recursive: true, mode: 0o700 })
    const path = join(root, storage(id))
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    try {
      await db.rows(sql`INSERT INTO attachments(id,workspace_id,project_id,filename,mime_type,size_bytes,storage_path,created_by)
        VALUES(${id},${workspaceId},${projectId},${filename},${mimeType},${bytes.length},${storage(id)},${actor.user.id})`)
    } catch (err) {
      await unlink(path)
      throw err
    }
    return {
      id,
      filename,
      mimeType,
      sizeBytes: bytes.length,
      url: '/api/workspaces/' + workspaceId + '/projects/' + projectId + '/files/' + id
    }
  })
  app.get(files + '/:id', async (req, reply) => {
    const { workspaceId, projectId } = await access(ctx, req)
    const { id } = projectKeys.extend({ id: z.uuid() }).parse(req.params)
    const row = await db.one<{ filename: string }>(sql`SELECT filename FROM attachments
      WHERE id=${id} AND workspace_id=${workspaceId} AND project_id=${projectId} AND message_id IS NULL AND storage_path=${storage(id)}`)
    if (!row) fail(404, 'file_not_found')
    const bytes = await readFile(join(root, storage(id))).catch(() => fail(404, 'file_not_found'))
    const mime = detect(bytes, row.filename)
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

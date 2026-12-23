import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, unlink, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, type Actor, fail } from '../contract.ts'
import { writableChannel, checkViewer } from './buzz.ts'
import { actor, channel, getChannel, params, visible } from './common.ts'

// Staging is scoped to the uploader AND channel even when two channels share a project.
function key(channelId: string, id: string) {
  return createHash('sha256').update(channelId).digest('hex') + '-' + id
}
/** The words and pictures of a message lie apart from the files of the project. */
export const messageFile = (ctx: Context, channelId: string, id: string) =>
  readFile(join(ctx.dataRoot, 'work-files', key(channelId, id))).catch(() => undefined)
/** Lays a file down for a message of this channel that is sent next. */
export const safeName = (name: string) =>
  name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 240) || 'file'
export async function stageFile(
  ctx: Context,
  a: Actor,
  c: { id: string; projectId: string | null },
  name: string,
  data: Buffer,
  check?: (tx: Query) => Promise<unknown>
) {
  const id = randomUUID(),
    storage = key(c.id, id),
    root = join(ctx.dataRoot, 'work-files'),
    filename = safeName(name),
    mimeType = imageType(data)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const path = join(root, storage)
  await writeFile(path, data, { flag: 'wx', mode: 0o600 })
  try {
    await ctx.db.transaction(async (tx) => {
      await getChannel(tx, a, c.id, true)
      await check?.(tx)
      await writableChannel(tx, c.id)
      await tx.rows(sql`INSERT INTO attachments(id,project_id,filename,mime_type,size_bytes,storage_path,created_by,workspace_id)
 VALUES(${id},${c.projectId},${filename},${mimeType},${data.length},${storage},${a.user.id},${a.workspaceId})`)
    })
  } catch (error) {
    await unlink(path)
    throw error
  }
  return { id, filename, mimeType, sizeBytes: data.length }
}
/** A file that was laid ready for a message that never went out. */
export async function dropStaged(ctx: Context, a: Actor, channelId: string, id: string) {
  const gone = await ctx.db.one(sql`DELETE FROM attachments WHERE id=${id} AND message_id IS NULL
    AND created_by=${a.user.id} AND storage_path=${key(channelId, id)} RETURNING id`)
  if (gone) await unlink(join(ctx.dataRoot, 'work-files', key(channelId, id))).catch(() => {})
}
export async function claimFiles(tx: Query, a: Actor, channelId: string, id: string, files: string[]) {
  for (const file of files) {
    if (
      !(await tx.one(sql`UPDATE attachments SET message_id=${id} WHERE id=${file}
 AND message_id IS NULL AND workspace_id=${a.workspaceId} AND created_by=${a.user.id}
 AND storage_path=${key(channelId, file)} RETURNING id`))
    )
      fail(400, 'invalid_attachment')
  }
}
export function imageType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (/^GIF8[79]a/.test(data.toString('latin1', 0, 6))) return 'image/gif'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp'
  return 'application/octet-stream'
}
export function attachments(ctx: Context) {
  const { app, db } = ctx
  const root = join(ctx.dataRoot, 'work-files')
  app.post(channel + '/attachments', async (req) => {
    const a = await actor(ctx, req)
    const c = await getChannel(db, a, params(req).channelId)
    await checkViewer(db, req, a, c)
    await writableChannel(db, c.id)
    const part = await req.file()
    if (!part) fail(400, 'file_required')
    const data = await part.toBuffer()
    if (part.file.truncated) fail(413, 'file_too_large')
    return stageFile(ctx, a, c, part.filename, data, (tx) => checkViewer(tx, req, a, c))
  })
  app.get(channel + '/attachments/:id', async (req, reply) => {
    const a = await actor(ctx, req)
    const { channelId, id } = params(req)
    const file = await db.one<{
      filename: string
      mime_type: string
    }>(sql`SELECT f.filename,f.mime_type FROM attachments f
 JOIN messages m ON m.id=f.message_id JOIN channels c ON c.id=m.channel_id
 WHERE ${visible(a)} AND c.id=${channelId} AND f.id=${id} AND f.workspace_id=c.workspace_id
 AND f.storage_path=${key(channelId, id)} AND m.deleted_at IS NULL`)
    if (!file) fail(404, 'attachment_not_found')
    const data = await readFile(join(root, key(channelId, id))).catch(() =>
      fail(404, 'attachment_not_found')
    )
    const type = imageType(data)
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header(
        'Content-Disposition',
        (type.startsWith('image/') ? 'inline' : 'attachment') +
          "; filename*=UTF-8''" +
          encodeURIComponent(Buffer.from(file.filename).toString()).replace(
            /['()*]/g,
            (c) => '%' + c.charCodeAt(0).toString(16)
          )
      )
      .type(type)
      .send(data)
  })
}

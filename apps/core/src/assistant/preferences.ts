import { randomUUID } from 'node:crypto'
import { constants, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { z } from 'zod'
import { fail, type Actor, type Context } from '../contract.ts'
import { sql } from '../../db/connect.ts'

export async function profileDevice(ctx: Context, a: Actor) {
  const personalPC =
    ctx.app.hasDecorator('pcWelcome') &&
    (await ctx.db.one(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`))?.id === a.user.id
  return personalPC ? 'native-profile' : a.deviceId
}
export async function preferencePath(
  ctx: Context,
  group: 'reply-styles' | 'read-access' | 'hands',
  scope: string
) {
  const root = resolve(ctx.dataRoot)
  const dir = join(root, group)
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory()) fail(403, 'invalid_directory')
  await mkdir(dir, { mode: 0o700 }).catch((e) => {
    if (e.code !== 'EEXIST') throw e
  })
  if (!(await lstat(dir)).isDirectory()) fail(403, 'invalid_directory')
  return join(dir, scope + '.json')
}
export async function readPreference<T>(
  path: string,
  scope: string,
  state: z.ZodType<T & { scope: string }>
): Promise<(T & { scope: string }) | undefined> {
  const info = await lstat(path).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!info) return
  if (!info.isFile() || info.nlink !== 1) fail(403, 'invalid_file')
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await fd.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== info.dev || stat.ino !== info.ino)
      fail(403, 'invalid_file')
    if (stat.size > 1024) fail(422, 'invalid_size')
    const bytes = Buffer.alloc(stat.size)
    if ((await fd.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) fail(422, 'short_read')
    const record = state.parse(JSON.parse(bytes.toString('utf8')))
    if (record.scope !== scope) fail(403, 'invalid_scope')
    return record
  } finally {
    await fd.close()
  }
}

export async function replacePreference(path: string, record: unknown) {
  const tmp = path + '.' + randomUUID()
  const fd = await open(tmp, 'wx', 0o600)
  try {
    try {
      await fd.writeFile(JSON.stringify(record))
      await fd.sync()
    } finally {
      await fd.close()
    }
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

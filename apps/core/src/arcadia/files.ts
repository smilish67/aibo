import { createHash, randomUUID } from 'node:crypto'
import { constants, lstat, mkdir, open, rename, type FileHandle } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { fail } from '../contract.ts'
import { localDay } from '../apps/clock.ts'

export type Scope = { workspaceId: string; userId: string }
export type Note = {
  id: string
  projectId: string | null
  sourceTranscriptId: string
  contentMd: string
  status: string
  createdAt: string
}
export const turn = z.object({
  role: z.enum(['user', 'assistant', 'tool']),
  projectId: Id,
  text: z.string().max(1024 * 1024)
})

async function directory(parent: string, part: string, create = true) {
  const path = join(parent, Id.parse(part))
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  if (!(await lstat(path)).isDirectory()) fail(403, 'invalid_directory')
  return path
}
export async function home(root: string, scope: Scope) {
  const base = resolve(root)
  await mkdir(base, { recursive: true, mode: 0o700 })
  return directory(await directory(await directory(base, 'arcadia'), scope.workspaceId), scope.userId)
}

// No follow, no hard links, no pipes. All writes use either O_APPEND or exclusive creation.
async function file<T>(path: string, flags: number, job: (fd: FileHandle, size: number) => Promise<T>) {
  const fd = await open(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const info = await fd.stat()
    if (!info.isFile() || info.nlink !== 1) fail(403, 'invalid_file')
    return await job(fd, info.size)
  } finally {
    await fd.close()
  }
}
async function read(path: string, max: number, offset = 0, length?: number) {
  return file(path, constants.O_RDONLY, async (fd, size) => {
    const n = length ?? size
    if (n > max || offset + n > size) fail(422, 'invalid_size')
    const data = Buffer.alloc(n)
    if ((await fd.read(data, 0, n, offset)).bytesRead !== n) fail(422, 'short_read')
    return data.toString('utf8')
  })
}
async function write(path: string, text: string, append = false) {
  const data = Buffer.from(text)
  return file(
    path,
    constants.O_WRONLY | constants.O_CREAT | (append ? constants.O_APPEND : constants.O_EXCL),
    async (fd, offset) => {
      await fd.writeFile(data)
      await fd.sync()
      return { offset, length: data.length }
    }
  )
}
async function replace(parent: string, name: string, text: string) {
  const tmp = join(parent, '.' + randomUUID())
  await write(tmp, text)
  await rename(tmp, join(parent, name))
}
export async function saveIndex(parent: string, text: string) {
  await replace(parent, '_index.md', text)
}

const pointer = z.strictObject({
  sessionId: Id,
  day: z.iso.date(),
  offset: z.int().nonnegative(),
  length: z.int().positive()
})
const hash = (line: string) => createHash('sha256').update(line).digest('hex')
const source = turn
  .extend({ workspaceId: Id, userId: Id, sessionId: Id, createdAt: z.iso.datetime(), nonce: z.uuid() })
  .strict()
async function notePath(parent: string, n: Note, create = false) {
  const dir = await directory(await directory(parent, 'notes', create), n.projectId ?? 'global', create)
  return join(dir, String(Date.parse(n.createdAt)) + '_' + Id.parse(n.id) + '.md')
}

export async function append(
  parent: string,
  scope: Scope,
  sessionId: string,
  event: z.infer<typeof turn>,
  candidate: string | undefined,
  now: Date
) {
  const day = localDay(now)
  const dir = await directory(await directory(parent, 'transcripts'), day)
  const createdAt = now.toISOString()
  const line =
    JSON.stringify(source.parse({ ...scope, sessionId, ...event, createdAt, nonce: randomUUID() })) +
    '\n'
  const position = await write(join(dir, Id.parse(sessionId) + '.jsonl'), line, true)
  if (!candidate) return
  const note: Note = {
    id: randomUUID(),
    projectId: event.projectId,
    sourceTranscriptId: hash(line),
    contentMd: candidate,
    status: 'candidate',
    createdAt
  }
  const location = JSON.stringify({ sessionId, day, ...position })
  await write(await notePath(parent, note, true), '<!-- ' + location + ' -->\n' + candidate + '\n')
  return note
}

// Verify both files against the immutable DB digest. A pointer alone conveys no authority.
export async function verifiedText(parent: string, scope: Scope, n: Note) {
  try {
    const md = await read(await notePath(parent, n), 8192)
    const prefix = md.split('\n', 1)[0]
    if (
      !prefix.startsWith('<!-- ') ||
      !prefix.endsWith(' -->') ||
      md !== prefix + '\n' + n.contentMd + '\n'
    )
      return
    const { day, sessionId, offset, length } = pointer.parse(JSON.parse(prefix.slice(5, -4)))
    const dir = await directory(await directory(parent, 'transcripts', false), day, false)
    const line = await read(join(dir, sessionId + '.jsonl'), 8 * 1024 * 1024, offset, length)
    if (hash(line) !== n.sourceTranscriptId) return
    const original = source.parse(JSON.parse(line))
    if (
      original.sessionId === sessionId &&
      original.workspaceId === scope.workspaceId &&
      original.userId === scope.userId &&
      original.projectId === n.projectId &&
      original.role === 'user' &&
      original.createdAt === n.createdAt
    )
      return original.text
  } catch {
    // Missing, corrupt or unsafe evidence is never promoted.
    return
  }
}

// Mounts are provisioned outside Core. The opt-in marker lives outside the read-only room.
export async function setWiki(parent: string, roomId: string, enabled: boolean) {
  if (enabled) await directory(await directory(parent, 'wiki', false), roomId, false)
  await replace(await directory(parent, 'rooms'), Id.parse(roomId), enabled ? '1' : '0')
}
export async function readWiki(parent: string, roomId: string, name: string) {
  const settings = await directory(parent, 'rooms', false)
  if ((await read(join(settings, Id.parse(roomId)), 1)) !== '1') fail(404, 'wiki_unavailable')
  const room = await directory(await directory(parent, 'wiki', false), roomId, false)
  return read(join(room, Id.parse(name) + '.md'), 1024 * 1024)
}

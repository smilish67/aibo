import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { constants, lstat, mkdir, open, rename, type FileHandle } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Id, indexLimit } from '@aibo/protocol'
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
async function readBytes(path: string, max: number) {
  return file(path, constants.O_RDONLY, async (fd, size) => {
    if (size > max) fail(422, 'invalid_size')
    const data = Buffer.alloc(size)
    if ((await fd.read(data, 0, size, 0)).bytesRead !== size) fail(422, 'short_read')
    return data
  })
}
async function read(path: string, max: number) {
  return (await readBytes(path, max)).toString('utf8')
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
  // Only compare with freshly derived content. Never use the disk copy as input.
  try {
    const existing = await readBytes(join(parent, '_index.md'), indexLimit.bytes)
    if (existing.equals(Buffer.from(text))) return
  } catch {
    // Missing, oversized or unsafe copies are replaced atomically.
  }
  await replace(parent, '_index.md', text)
}

const pointer = z.strictObject({
  sessionId: Id,
  day: z.iso.date(),
  offset: z.int().nonnegative(),
  length: z.int().positive()
})
const hash = (line: string | Buffer) => createHash('sha256').update(line).digest('hex')
const source = turn
  .extend({ workspaceId: Id, userId: Id, sessionId: Id, createdAt: z.iso.datetime(), nonce: z.uuid() })
  .strict()
function noteName(n: Note) {
  return String(Date.parse(n.createdAt)) + '_' + Id.parse(n.id) + '.md'
}

export const topicName = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
export type Nominate = (topic: string) => Promise<boolean>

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
  // Bind the proposal to this exact, already appended event. The topic token
  // is metadata in a versioned opaque note ID. The original digest is unchanged.
  const digest = hash(line)
  return async (topic: string): Promise<Note> => {
    const note: Note = {
      id: 'a1-' + hash(topicName.parse(topic)).slice(0, 32) + '-' + randomUUID(),
      projectId: event.projectId,
      sourceTranscriptId: digest,
      contentMd: candidate,
      status: 'candidate',
      createdAt
    }
    const location = JSON.stringify({ sessionId, day, ...position })
    const folder = await directory(await directory(parent, 'notes'), event.projectId)
    await write(join(folder, noteName(note)), '<!-- ' + location + ' -->\n' + candidate + '\n')
    return note
  }
}

// The evidence reader thread handles one file at a time. Check both path components
// on every open, including consecutive reads of different turns in the same session.
function evidenceDirectory(parent: string, layer: string, part: string) {
  const base = join(parent, layer)
  const dir = join(base, Id.parse(part))
  if (!lstatSync(base).isDirectory() || !lstatSync(dir).isDirectory()) fail(403, 'invalid_directory')
  return dir
}

function evidenceBytes(path: string, max: number, offset = 0, length?: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.nlink !== 1) fail(403, 'invalid_file')
    const n = length ?? info.size
    if (n > max || offset > info.size - n) fail(422, 'invalid_size')
    const data = Buffer.alloc(n)
    if (readSync(fd, data, 0, n, offset) !== n) fail(422, 'short_read')
    return data
  } finally {
    closeSync(fd)
  }
}

// Verify both files against the immutable DB digest. A pointer alone conveys no authority.
export async function verifiedText(parent: string, scope: Scope, n: Note) {
  try {
    const folder = evidenceDirectory(parent, 'notes', n.projectId ?? 'global')
    const md = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      evidenceBytes(join(folder, noteName(n)), 8192)
    )
    const prefix = md.split('\n', 1)[0]
    if (
      !prefix.startsWith('<!-- ') ||
      !prefix.endsWith(' -->') ||
      md !== prefix + '\n' + n.contentMd + '\n'
    )
      return
    const { day, sessionId, offset, length } = pointer.parse(JSON.parse(prefix.slice(5, -4)))
    if (prefix !== '<!-- ' + JSON.stringify({ sessionId, day, offset, length }) + ' -->') return
    const dir = evidenceDirectory(parent, 'transcripts', day)
    const line = evidenceBytes(join(dir, sessionId + '.jsonl'), 8 * 1024 * 1024, offset, length)
    if (hash(line) !== n.sourceTranscriptId) return
    const original = source.parse(JSON.parse(line.toString('utf8')))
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

import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { readObject } from 'isomorphic-git'
import { GitIndexManager } from 'isomorphic-git/managers'
import {
  decodeText,
  type Folder,
  hashObject,
  safeSegment,
  safeDirectory,
  safeSourcePath,
  unavailable
} from './files'

const OBJECT_LIMIT = 2 * 1024 * 1024
const INDEX_LIMIT = 4 * 1024 * 1024
const PACK_LIMIT = 32 * 1024 * 1024
const virtualRoot = '/aibo-local'
const sha1 = /^[a-f\d]{40}$/
const packFile = /^pack-[a-f\d]{40}\.(?:pack|idx)$/
const missing = () => Object.assign(new Error('Missing'), { code: 'ENOENT' })

function notFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function optional(folder: Folder, path: string, max: number) {
  try {
    return await folder.read(path, max)
  } catch (error) {
    if (notFound(error)) return null
    throw error
  }
}

/** Only branch refs inside the selected .git directory are recognized.
 * Linked worktrees, alternates, configuration, hooks and remotes are never followed. */
async function revision(folder: Folder) {
  const text = (await folder.read('.git/HEAD', 512)).toString('utf8').trim()
  if (sha1.test(text)) return { commit: text, branch: undefined }
  const ref = /^ref: (refs\/heads\/([a-zA-Z0-9._/-]{1,180}))$/.exec(text)
  if (!ref || ref[2].includes('..') || !ref[2].split('/').every(safeSegment)) unavailable()
  const file = await optional(folder, '.git/' + ref[1], 96)
  let commit = file?.toString('ascii').trim()
  if (!commit) {
    const packed = await optional(folder, '.git/packed-refs', OBJECT_LIMIT)
    const entry = packed
      ?.toString('utf8')
      .split(/\r?\n/)
      .find((line) => line.slice(41) === ref[1])
    commit = entry?.slice(0, 40)
  }
  if (commit !== undefined && !sha1.test(commit)) unavailable()
  return { commit, branch: ref[2] }
}

export type IndexSnapshot = {
  entries: Map<string, string>
  conflicts: Set<string>
  excluded: Set<string>
  stamp: string
}

async function indexSnapshot(folder: Folder): Promise<IndexSnapshot> {
  const buffer = await optional(folder, '.git/index', INDEX_LIMIT)
  const entries = new Map<string, string>()
  const conflicts = new Set<string>()
  const excluded = new Set<string>()
  const stamp = buffer ? createHash('sha256').update(buffer).digest('hex') : ''
  if (buffer) {
    if (
      buffer.length < 32 ||
      buffer.readUInt32BE(8) > 40000 ||
      !buffer.subarray(-20).equals(createHash('sha1').update(buffer.subarray(0, -20)).digest())
    )
      unavailable()
    // The index parser receives an in-memory, read-only file. It has no disk access.
    const fs = {
      read: async (name: string) => (name === virtualRoot + '/index' ? buffer : unavailable()),
      lstat: async () => ({ size: buffer.length }),
      write: unavailable
    }
    await GitIndexManager.acquire({ fs, gitdir: virtualRoot, cache: {} }, (index) => {
      for (const entry of index.entries) {
        const { path, mode, oid } = entry
        if (typeof path !== 'string' || !safeSourcePath(path)) continue
        if (mode !== 0o100644 && mode !== 0o100755) {
          excluded.add(path)
          continue
        }
        if (!sha1.test(oid)) unavailable()
        entries.set(path, oid)
      }
      for (const path of index.unmergedPaths) conflicts.add(path)
    })
  }
  return { entries, conflicts, excluded, stamp }
}

function checkIndex(index: Buffer) {
  if (
    index.length < 1072 ||
    index.readUInt32BE(0) !== 0xff744f63 ||
    index.readUInt32BE(4) !== 2 ||
    !index.subarray(-20).equals(createHash('sha1').update(index.subarray(0, -20)).digest())
  )
    unavailable()
  const count = index.readUInt32BE(1028)
  if (count > 100000 || index.length !== 1072 + count * 28) unavailable()
  return count
}

// Reject unusually large declared object sizes before handing a pack to the parser.
function checkPack(pack: Buffer, index: Buffer) {
  const count = checkIndex(index)
  if (pack.toString('ascii', 0, 4) !== 'PACK' || pack.readUInt32BE(8) !== count) unavailable()
  for (let n = 0; n < count; n++) {
    let start = index.readUInt32BE(1032 + count * 24 + n * 4)
    if (start < 12 || start >= pack.length - 20) unavailable()
    let byte = pack[start++]
    let size = byte & 15
    let factor = 16
    while (byte & 128) {
      if (start >= pack.length - 20 || factor > 2 ** 25) unavailable()
      byte = pack[start++]
      size += factor * (byte & 127)
      factor *= 128
    }
    if (size > OBJECT_LIMIT) unavailable()
  }
}

/** Capability provided to isomorphic-git. A package request can only retrieve
 * a content-addressed object or pack inside this project. No config fallback. */
class Objects {
  private indexes = new Map<string, Buffer>()
  private packBytes = 0
  private cache = {}
  private names?: string[]
  constructor(private folder: Folder) {}

  private async files(name: string) {
    if (name !== virtualRoot + '/objects/pack') unavailable()
    if (this.names) return this.names
    const path = '.git/objects/pack'
    if (!(await this.folder.exists(path, 'directory'))) return []
    const { names, partial } = await this.folder.list(path, 64)
    if (partial) unavailable()
    this.names = names.filter((file) => packFile.test(file))
    return this.names
  }

  private async read(name: string) {
    if (typeof name !== 'string' || !name.startsWith(virtualRoot + '/objects/')) unavailable()
    const rel = name.slice(virtualRoot.length + 1)
    if (/^objects\/[a-f\d]{2}\/[a-f\d]{38}$/.test(rel)) {
      const buffer = await optional(this.folder, '.git/' + rel, OBJECT_LIMIT)
      if (!buffer) throw missing()
      inflateSync(buffer, { maxOutputLength: OBJECT_LIMIT })
      return buffer
    }
    if (!rel.startsWith('objects/pack/') || !packFile.test(rel.slice('objects/pack/'.length)))
      unavailable()
    const path = '.git/' + rel
    const key = path.slice(0, path.lastIndexOf('.'))
    const idx = path.endsWith('.idx')
    const buffer = await this.folder.read(path, idx ? INDEX_LIMIT : PACK_LIMIT)
    this.packBytes += buffer.length
    if (this.packBytes > PACK_LIMIT) unavailable()
    if (idx) {
      checkIndex(buffer)
      this.indexes.set(key, buffer)
    } else {
      const index = this.indexes.get(key)
      if (!index) unavailable()
      checkPack(buffer, index)
    }
    return buffer
  }

  async bytes(oid: string, type: 'commit' | 'tree' | 'blob'): Promise<Buffer> {
    if (!sha1.test(oid)) unavailable()
    this.folder.signal.throwIfAborted()
    const stat = async (name: string) => {
      if (name !== virtualRoot) throw missing()
      return { isDirectory: () => true, isFile: () => false }
    }
    const fs = {
      promises: {
        readFile: (name: string) => this.read(name),
        readdir: (name: string) => this.files(name),
        stat,
        lstat: stat,
        mkdir: unavailable,
        rmdir: unavailable,
        unlink: unavailable,
        symlink: unavailable,
        readlink: unavailable,
        writeFile: unavailable
      }
    }
    const result = await readObject({
      fs,
      gitdir: virtualRoot,
      oid,
      format: 'content',
      cache: this.cache
    })
    if (result.format !== 'content' || result.type !== type || result.object.length > OBJECT_LIMIT)
      unavailable()
    const bytes = Buffer.from(result.object)
    if (hashObject(bytes, type) !== oid) unavailable()
    return bytes
  }
}

async function tracked(objects: Objects, commit?: string) {
  const head = new Map<string, string>()
  if (!commit) return head
  const first = (await objects.bytes(commit, 'commit')).toString('ascii', 0, 46)
  const match = /^tree ([a-f\d]{40})\n$/.exec(first)
  if (!match) unavailable()
  const remaining = [{ oid: match[1], prefix: '' }]
  let treeCount = 0
  let bytes = 0
  while (remaining.length) {
    if (++treeCount > 900) unavailable()
    const { oid, prefix } = remaining.pop()!
    const tree = await objects.bytes(oid, 'tree')
    bytes += tree.length
    if (bytes > 6 * 1024 * 1024) unavailable()
    for (let start = 0; start < tree.length;) {
      const end = tree.indexOf(0, start)
      if (end < start || end + 21 > tree.length) unavailable()
      const entry = /^([0-7]{5,6}) (.+)$/.exec(tree.toString('utf8', start, end))
      const id = tree.toString('hex', end + 1, end + 21)
      start = end + 21
      if (!entry || !safeSegment(entry[2])) continue
      const path = prefix + entry[2]
      if (path.length > 460 || path.split('/').length > 18) continue
      if (/^0?40000$/.test(entry[1]) && safeDirectory(entry[2])) {
        remaining.push({ oid: id, prefix: path + '/' })
      } else if (['100644', '100755'].includes(entry[1]) && safeSourcePath(path)) {
        head.set(path, id)
      }
    }
  }
  return head
}

export async function repository(folder: Folder) {
  try {
    if (!(await folder.exists('.git', 'directory'))) return { kind: 'folder' as const }
    const { branch, commit } = await revision(folder)
    const objects = new Objects(folder)
    const head = await tracked(objects, commit)
    const index = await indexSnapshot(folder)
    return {
      kind: 'git' as const,
      branch,
      commit,
      head,
      index,
      async content(oid: string) {
        return decodeText(await objects.bytes(oid, 'blob'))
      },
      async current() {
        const live = await revision(folder)
        if (live.branch !== branch || live.commit !== commit) return false
        const bytes = await optional(folder, '.git/index', INDEX_LIMIT)
        return index.stamp === (bytes ? createHash('sha256').update(bytes).digest('hex') : '')
      }
    }
  } catch {
    folder.signal.throwIfAborted()
    return { kind: 'limited' as const }
  }
}

import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { access, statfs, type FileHandle } from 'node:fs/promises'
import { join, parse, posix, win32 } from 'node:path'
import { lstatBigInt, open, realpath } from '../filesystem/asar-transparent-fs'
import { filesystemTypeIsLocalDisk } from '../orcad/instance-lock/orcad-data-root-locality'

export type BrainExecutable = Readonly<{ path: string; sha256: string; identity: string }>

const maxBytes = 1024n * 1024n * 1024n
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const digest = /^[a-f0-9]{64}$/u
// Match windows-entry-name on every test host, including POSIX.
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9¹²³]) *(?:[.:]|$)/iu

export function isBrainExecutablePath(
  value: unknown,
  platform: NodeJS.Platform = process.platform
): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    value.trim() !== value ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
  ) {
    return false
  }
  const windows = platform === 'win32'
  if (windows) {
    if (!/^[a-zA-Z]:[\\/]/u.test(value) || win32.extname(value).toLowerCase() !== '.exe') {
      return false
    }
  } else if (
    (platform !== 'linux' && platform !== 'darwin') ||
    !posix.isAbsolute(value) ||
    value.includes('\\') ||
    /^\/(?:dev|proc|sys|net|afs|Network)(?:\/|$)/u.test(value)
  ) {
    return false
  }
  const parts = value.slice(windows ? 3 : 1).split(/[\\/]/u)
  return (
    parts.length <= 128 &&
    parts.every(
      (name) =>
        !!name &&
        name !== '.' &&
        name !== '..' &&
        !/\.asar$/iu.test(name) &&
        (!windows || (!device.test(name) && !/[. ]$|[<>:"|?*]/u.test(name)))
    )
  )
}

// Only screen headers. The caller must pass the verified file directly to a shell-free launch.
export function isBrainExecutableHeader(
  bytes: Buffer,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform === 'win32') {
    if (bytes.length < 64 || bytes.readUInt16LE() !== 0x5a4d) {
      return false
    }
    const pe = bytes.readUInt32LE(60)
    if (pe < 64 || pe + 26 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550) {
      return false
    }
    const flags = bytes.readUInt16LE(pe + 22)
    const magic = bytes.readUInt16LE(pe + 24)
    return (flags & 0x2002) === 2 && (magic === 0x10b || magic === 0x20b)
  }
  if (platform !== 'linux' && platform !== 'darwin') {
    return false
  }
  if (bytes.length < 4) {
    return false
  }
  if (bytes.readUInt16BE() === 0x2321) {
    const lineEnd = bytes.indexOf(10)
    return (
      lineEnd > 3 &&
      lineEnd <= 255 &&
      /^#![ \t]*\/[^ \t\r\n\p{Cc}][^\r\n\0]*$/u.test(bytes.toString('utf8', 0, lineEnd))
    )
  }
  const magic = bytes.readUInt32BE()
  if (platform === 'linux') {
    if (magic !== 0x7f454c46 || bytes.length < 52 || ![1, 2].includes(bytes[4])) {
      return false
    }
    const type = bytes[5] === 1 ? bytes.readUInt16LE(16) : bytes.readUInt16BE(16)
    return (bytes[5] === 1 || bytes[5] === 2) && (type === 2 || type === 3)
  }
  if (bytes.length < 28) {
    return false
  }
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const count = bytes.readUInt32BE(4)
    return count > 0 && count <= 64 && bytes.length >= 8 + count * (magic === 0xcafebabe ? 20 : 32)
  }
  return [0xfeedface, 0xfeedfacf].includes(bytes.readUInt32LE()) && bytes.readUInt32LE(12) === 2
}

function requireSafe(condition: boolean): void {
  if (!condition) {
    throw new Error('brain_executable_unavailable')
  }
}

function fileIdentity(stat: BigIntStats): string {
  requireSafe(
    stat.isFile() &&
      !stat.isSymbolicLink() &&
      stat.nlink === 1n &&
      stat.ino !== 0n &&
      stat.size > 0n &&
      stat.size <= maxBytes &&
      (process.platform === 'win32' ||
        ((stat.mode & 0o111n) !== 0n && (stat.mode & 0o6000n) === 0n))
  )
  const values = [
    process.platform,
    stat.dev,
    stat.ino,
    stat.birthtimeNs,
    stat.ctimeNs,
    stat.mtimeNs,
    stat.size,
    stat.uid,
    stat.gid,
    stat.mode
  ]
  return createHash('sha256').update(values.join(':')).digest('hex')
}

async function assertLocal(path: string, rootType: number): Promise<void> {
  if (process.platform !== 'win32') {
    const volume = await statfs(path)
    requireSafe(filesystemTypeIsLocalDisk(process.platform, volume.type >>> 0, () => rootType))
  }
}

async function assertCanonical(path: string): Promise<void> {
  // A mapped drive can resolve to a share. Never follow its children after such a redirect.
  const actual = await realpath(path)
  requireSafe(actual === path)
}

async function readDigest(file: FileHandle, size: number): Promise<string> {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(Math.min(size, 256 * 1024))
  let offset = 0
  while (offset < size) {
    const length = Math.min(buffer.length, size - offset)
    let filled = 0
    while (filled < length) {
      const { bytesRead } = await file.read(buffer, filled, length - filled, offset + filled)
      requireSafe(bytesRead > 0)
      filled += bytesRead
    }
    const chunk = buffer.subarray(0, filled)
    if (offset === 0) {
      requireSafe(isBrainExecutableHeader(chunk))
    }
    hash.update(chunk)
    offset += filled
  }
  return hash.digest('hex')
}

async function inspectFile(path: string, source: string, rootType: number) {
  const stat = await lstatBigInt(source)
  const identity = fileIdentity(stat)
  await assertCanonical(path)
  const file = await open(source, readFlags)
  try {
    requireSafe(fileIdentity(await file.stat({ bigint: true })) === identity)
    const pinned = process.platform === 'linux' ? `/proc/self/fd/${file.fd}` : path
    await assertLocal(pinned, rootType)
    if (process.platform !== 'win32') {
      await access(pinned, constants.X_OK)
    }
    requireSafe(fileIdentity(await lstatBigInt(path)) === identity)
    const sha256 = await readDigest(file, Number(stat.size))
    requireSafe(fileIdentity(await file.stat({ bigint: true })) === identity)
    await assertCanonical(path)
    requireSafe(fileIdentity(await lstatBigInt(path)) === identity)
    return { sha256, identity }
  } finally {
    await file.close()
  }
}

async function inspectLocal(path: string) {
  const { root, dir, base } = parse(path)
  const parts = dir
    .slice(root.length)
    .split(process.platform === 'win32' ? '\\' : '/')
    .filter(Boolean)
  const rootType = process.platform === 'darwin' ? (await statfs(root)).type >>> 0 : 0
  let handle: FileHandle | undefined
  let parent = root
  let pinned = root
  try {
    // On Linux keep the parent pinned until the next descriptor has been acquired.
    for (const name of ['', ...parts]) {
      const source = name ? join(pinned, name) : root
      parent = name ? join(parent, name) : root
      const before = await lstatBigInt(source)
      requireSafe(before.isDirectory() && !before.isSymbolicLink())
      if (process.platform === 'linux') {
        const previous = handle
        handle = await open(source, readFlags | constants.O_DIRECTORY)
        await previous?.close()
        const current = await handle.stat({ bigint: true })
        requireSafe(current.dev === before.dev && current.ino === before.ino)
        pinned = `/proc/self/fd/${handle.fd}`
      } else {
        await assertCanonical(parent)
        pinned = parent
      }
      await assertLocal(pinned, rootType)
    }
    return await inspectFile(path, join(pinned, base), rootType)
  } finally {
    await handle?.close()
  }
}

export async function inspectBrainExecutable(path: string): Promise<BrainExecutable> {
  requireSafe(isBrainExecutablePath(path))
  try {
    const target = process.platform === 'win32' ? win32.normalize(path) : path
    return Object.freeze({ path, ...(await inspectLocal(target)) })
  } catch {
    // Do not send filesystem diagnostics or a resolved private path to a renderer.
    throw new Error('brain_executable_unavailable')
  }
}

export async function verifyBrainExecutable(
  path: string,
  approved: BrainExecutable
): Promise<BrainExecutable> {
  if (
    !approved ||
    approved.path !== path ||
    typeof approved.sha256 !== 'string' ||
    typeof approved.identity !== 'string' ||
    !digest.test(approved.sha256) ||
    !digest.test(approved.identity)
  ) {
    throw new Error('brain_executable_changed')
  }
  const { sha256, identity } = approved
  const current = await inspectBrainExecutable(path)
  if (current.sha256 !== sha256 || current.identity !== identity) {
    throw new Error('brain_executable_changed')
  }
  return current
}

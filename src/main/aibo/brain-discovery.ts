import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { opendir, statfs, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, normalize, parse, sep } from 'node:path'
import { brainProposalByteLimit, parseBrainProposal } from '../../shared/aibo/brain-proposal'
import { lstatBigInt, open, realpath } from '../filesystem/asar-transparent-fs'
import { fileStatSignature } from '../filesystem/file-stat-signature'
import { isWindowsUnusableEntryName } from '../filesystem/windows-entry-name'
import { filesystemTypeIsLocalDisk } from '../orcad/instance-lock/orcad-data-root-locality'

type Item = { id: string; name: string; digest: string }
type Candidate = { item: Item; bytes: Uint8Array }
type Scan = { rows: Candidate[]; skipped: number; truncated: boolean }
const folders = ['.aibo', 'brain-proposals']
const suffix = '.aibo-brain.json'
const maxEntries = 128
const maxItems = 32
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)

function check(ok: boolean): void {
  if (!ok) {
    throw new Error('brain_discovery_unavailable')
  }
}

function safePart(name: string): boolean {
  return (
    !!name &&
    name !== '.' &&
    name !== '..' &&
    !/[\\/:\p{Cc}\p{Cs}\uFFFD]|\.asar$/iu.test(name) &&
    !isWindowsUnusableEntryName(name)
  )
}

function unchanged(before: BigIntStats, after: BigIntStats): void {
  check(
    fileStatSignature(before) === fileStatSignature(after) &&
      before.birthtimeNs === after.birthtimeNs &&
      before.nlink === after.nlink &&
      before.mode === after.mode
  )
}

async function readExact(handle: FileHandle, size: number) {
  const data = Buffer.alloc(size + 1)
  const { bytesRead } = await handle.read(data, 0, data.length, 0)
  check(bytesRead === size)
  return data.subarray(0, size)
}

async function readCandidate(source: string, path: string, stat: BigIntStats, dev: bigint) {
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.dev !== dev ||
    stat.ino === 0n ||
    stat.nlink !== 1n ||
    stat.size <= 0n ||
    stat.size > BigInt(brainProposalByteLimit)
  ) {
    return
  }
  check((await realpath(source)) === path)
  const handle = await open(source, flags)
  try {
    unchanged(stat, await handle.stat({ bigint: true }))
    unchanged(stat, await lstatBigInt(path))
    check((await realpath(source)) === path)
    const bytes = await readExact(handle, Number(stat.size))
    // Timestamp precision alone cannot detect every same-size write.
    check(bytes.equals(await readExact(handle, bytes.length)))
    unchanged(stat, await handle.stat({ bigint: true }))
    check((await realpath(source)) === path)
    unchanged(stat, await lstatBigInt(path))
    const proposal = parseBrainProposal(bytes)
    if (!proposal) {
      return
    }
    const { id, name } = proposal
    const digest = createHash('sha256').update(bytes).digest('hex')
    return { item: { id, name, digest }, bytes }
  } finally {
    await handle.close()
  }
}

async function collect(source: string, path: string, dev: bigint): Promise<Scan> {
  const names: string[] = []
  let count = 0
  let matching = 0
  // Bound enumeration before reading any candidate. An unseen entry could repeat any ID.
  for await (const entry of await opendir(source, { bufferSize: 8 })) {
    if (++count > maxEntries) {
      return { rows: [], skipped: 0, truncated: true }
    }
    if (entry.name.endsWith(suffix)) {
      matching++
      if (entry.isFile() && entry.name.length > suffix.length && safePart(entry.name)) {
        names.push(entry.name)
      }
    }
  }
  const byId = new Map<string, Candidate | null>()
  const versions = new Map<string, BigIntStats>()
  for (const name of names) {
    const file = join(source, name)
    const stat = await lstatBigInt(file)
    versions.set(file, stat)
    const row = await readCandidate(file, join(path, name), stat, dev)
    if (row) {
      const { id } = row.item
      byId.set(id, byId.has(id) ? null : row)
    }
  }
  for (const [file, stat] of versions) {
    unchanged(stat, await lstatBigInt(file))
  }
  const rows = [...byId.keys()].sort().flatMap((id) => byId.get(id) ?? [])
  return {
    rows: rows.slice(0, maxItems),
    skipped: matching - rows.length,
    truncated: rows.length > maxItems
  }
}

function sameFolder(before: BigIntStats, after: BigIntStats, depth: number) {
  if (depth === folders.length) {
    unchanged(before, after)
    return
  }
  // Unrelated files in the home directory may change during discovery.
  check(
    after.isDirectory() &&
      !after.isSymbolicLink() &&
      before.dev === after.dev &&
      before.ino === after.ino &&
      before.birthtimeNs === after.birthtimeNs
  )
}

async function scanFolder(path: string, source = path, depth = 0, dev?: bigint): Promise<Scan> {
  const stat = await lstatBigInt(source).catch((error: NodeJS.ErrnoException) => {
    if (!depth || error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
  if (!stat) {
    return { rows: [], skipped: 0, truncated: false }
  }
  check(stat.isDirectory() && !stat.isSymbolicLink() && stat.ino !== 0n)
  check((dev === undefined || stat.dev === dev) && (await realpath(source)) === path)
  const handle =
    process.platform === 'linux' ? await open(source, flags | constants.O_DIRECTORY) : undefined
  try {
    if (handle) {
      sameFolder(stat, await handle.stat({ bigint: true }), depth)
    }
    const pinned = handle ? `/proc/self/fd/${handle.fd}` : path
    check((await realpath(pinned)) === path)
    const child = folders[depth]
    const scan = child
      ? await scanFolder(join(path, child), join(pinned, child), depth + 1, stat.dev)
      : await collect(pinned, path, stat.dev)
    sameFolder(stat, await lstatBigInt(path), depth)
    check((await realpath(path)) === path)
    return scan
  } finally {
    await handle?.close()
  }
}

function checkHome(path: string) {
  const { root } = parse(path)
  check(isAbsolute(path) && (root === '/' || /^[a-z]:\\$/iu.test(root)))
  check(path.slice(root.length).split(sep).every(safePart))
}

async function scan(home: string): Promise<Scan> {
  try {
    const path = normalize(home).replace(/[\\/]$/u, '')
    checkHome(path)
    const stat = await lstatBigInt(path)
    check(stat.isDirectory() && !stat.isSymbolicLink())
    const canonical = await realpath(path)
    checkHome(canonical)
    if (process.platform !== 'win32') {
      const type = (await statfs(canonical)).type >>> 0
      const root = process.platform === 'darwin' ? (await statfs('/')).type >>> 0 : null
      check(filesystemTypeIsLocalDisk(process.platform, type, () => root))
    }
    sameFolder(stat, await lstatBigInt(canonical), 0)
    const result = await scanFolder(canonical)
    sameFolder(stat, await lstatBigInt(path), 0)
    check((await realpath(path)) === canonical)
    return result
  } catch {
    throw new Error('brain_discovery_unavailable')
  }
}

export async function discoverBrainProposals(home: string) {
  const { rows, skipped, truncated } = await scan(home)
  return { items: rows.map((row) => row.item), skipped, truncated }
}

export async function resolveBrainProposal(home: string, digest: string) {
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)) {
    return
  }
  const { rows } = await scan(home)
  const bytes = rows.find((row) => row.item.digest === digest)?.bytes
  return bytes && new Uint8Array(bytes)
}

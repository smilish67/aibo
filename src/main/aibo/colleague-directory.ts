import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rmdir,
  type FileHandle
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import {
  isFolderCategory,
  type ColleagueFolderKey,
  type FolderCategory
} from '../../shared/aibo/colleague-folder'
import { isOnNetworkVolume } from '../ipc/worktrees/git/worktree-git-common-network-volume'

type Directory = {
  path: string
  base: string
  identity: BigIntStats
  mount?: string
  handle?: FileHandle
}

type Batch = { name: string; path: string; directory: Directory }

function opaqueId({ profileId, areaId, personId }: ColleagueFolderKey): string {
  return createHash('sha256')
    .update(JSON.stringify([profileId, areaId, personId]))
    .digest('hex')
}

async function gitEntry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
}

async function assertNoGitMarker(path: string): Promise<void> {
  const marker = join(path, '.git')
  const entry = await gitEntry(marker)
  // Linked worktrees have a file. An empty .git directory has no repository HEAD.
  if (entry && (!entry.isDirectory() || (await gitEntry(join(marker, 'HEAD'))))) {
    throw new Error('Git worktree')
  }
}

async function assertOutsideGit(path: string): Promise<void> {
  for (let here = path; ; here = dirname(here)) {
    await assertNoGitMarker(here)
    if (dirname(here) === here) {
      return
    }
  }
}

async function verifyDirectory({ path, identity, base }: Directory): Promise<void> {
  assertDirectory(await lstat(path, { bigint: true }), identity)
  if (relative(path, await realpath(base))) {
    throw new Error('Directory redirected')
  }
}

function assertDirectory(entry: BigIntStats, expected?: BigIntStats): void {
  if (
    !entry.isDirectory() ||
    entry.isSymbolicLink() ||
    (expected && (entry.dev !== expected.dev || entry.ino !== expected.ino)) ||
    (process.getuid && (entry.uid !== BigInt(process.getuid()) || (entry.mode & 0o022n) !== 0n))
  ) {
    throw new Error('Unsafe directory')
  }
}

// Linux pins each parent, including across bind mounts that share a device number.
// Other platforms check identity and real paths again but cannot atomically exclude swaps.
async function pin(path: string, parent?: Directory): Promise<Directory> {
  const source = parent ? join(parent.base, basename(path)) : path
  const identity = await lstat(source, { bigint: true })
  assertDirectory(identity)
  if (parent && parent.identity.dev !== identity.dev) {
    throw new Error('Unexpected volume')
  }
  if (process.platform !== 'linux') {
    return { path, base: path, identity }
  }
  const handle = await open(
    source,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
  )
  try {
    assertDirectory(await handle.stat({ bigint: true }), identity)
    const info = await readFile(`/proc/self/fdinfo/${handle.fd}`, 'utf8')
    const mount = /^mnt_id:\s*(\d+)$/m.exec(info)?.[1]
    if (!mount || (parent && parent.mount !== mount)) {
      throw new Error('Unexpected mount')
    }
    return { path, base: `/proc/self/fd/${handle.fd}`, identity, mount, handle }
  } catch (error) {
    await handle.close()
    throw error
  }
}

// POSIX requests 0700/0600, Windows inherits ACLs. This is not an OS sandbox.
// Volume checks cannot identify every mapped drive, sync client or network home.
export class ColleagueDirectory {
  private readonly directories: Directory[] = []
  private readonly categories = new Map<FolderCategory, Directory>()

  async prepare(
    home: string,
    key: ColleagueFolderKey,
    authorize: () => Promise<void>
  ): Promise<string> {
    if (
      !isAbsolute(home) ||
      /^[\\/]{2}/.test(home) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(home)) ||
      !(await lstat(home)).isDirectory()
    ) {
      throw new Error('Invalid home')
    }
    const root = await realpath(home)
    if (await isOnNetworkVolume(root)) {
      throw new Error('Non-local home')
    }
    let parent = await pin(root)
    this.directories.push(parent)
    for (const name of ['AiboCompanions', opaqueId(key)]) {
      await authorize()
      await this.verify()
      await mkdir(join(parent.base, name), { mode: 0o700 }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') {
            throw error
          }
        }
      )
      parent = await pin(join(parent.path, name), parent)
      this.directories.push(parent)
    }
    await authorize()
    await this.verify()
    return parent.path
  }

  async startBatch(): Promise<Batch> {
    const folder = this.directories.at(-1)
    if (!folder) {
      throw new Error('Missing folder')
    }
    const path = await mkdtemp(join(folder.base, 'copy-'))
    const name = basename(path)
    const batch = await pin(join(folder.path, name), folder)
    this.directories.push(batch)
    return { name, path, directory: batch }
  }

  async copyBase(
    batch: Batch,
    category: FolderCategory | undefined,
    authorize: () => Promise<void>
  ): Promise<string> {
    if (category === undefined) {
      return batch.directory.base
    }
    if (!isFolderCategory(category)) {
      throw new Error('Invalid category')
    }
    const existing = this.categories.get(category)
    if (existing) {
      return existing.base
    }
    await authorize()
    await this.verify()
    // Only reuse directories pinned by this batch. Even an empty pre-existing directory is foreign.
    await mkdir(join(batch.directory.base, category), { mode: 0o700 })
    const child = await pin(join(batch.directory.path, category), batch.directory)
    this.categories.set(category, child)
    return child.base
  }

  async verifyIdentity(category?: FolderCategory): Promise<void> {
    for (const directory of this.directories) {
      await verifyDirectory(directory)
    }
    if (category !== undefined) {
      const child = this.categories.get(category)
      if (!child) {
        throw new Error('Missing category')
      }
      await verifyDirectory(child)
    }
  }

  async verify(): Promise<void> {
    await this.verifyIdentity()
    const folder = this.directories.at(-1)
    if (folder) {
      await assertOutsideGit(folder.path)
    }
    for (const child of this.categories.values()) {
      await verifyDirectory(child)
      await assertNoGitMarker(child.base)
    }
  }

  async removeEmptyBatch(batch: Batch): Promise<void> {
    for (const category of this.categories.keys()) {
      try {
        await this.verifyIdentity(category)
        await rmdir(join(batch.directory.base, category))
      } catch {
        // A replaced or nonempty sibling must not block cleanup of the others.
      }
    }
    await this.verifyIdentity()
    await rmdir(batch.path)
  }

  async close(): Promise<void> {
    for (const { handle } of [...this.categories.values(), ...this.directories]) {
      await handle?.close().catch(() => {})
    }
  }
}

import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readFile, realpath, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type { ColleagueFolderKey } from '../../shared/aibo/colleague-folder'
import { isOnNetworkVolume } from '../ipc/worktrees/git/worktree-git-common-network-volume'

type Directory = {
  path: string
  base: string
  identity: BigIntStats
  mount?: string
  handle?: FileHandle
}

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

async function assertOutsideGit(path: string): Promise<void> {
  for (let here = path; ; here = dirname(here)) {
    const marker = join(here, '.git')
    const entry = await gitEntry(marker)
    // Linked worktrees have a file. An empty .git directory has no repository HEAD.
    if (entry && (!entry.isDirectory() || (await gitEntry(join(marker, 'HEAD'))))) {
      throw new Error('Git worktree')
    }
    if (dirname(here) === here) {
      return
    }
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
      await this.verify()
      await authorize()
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
    await this.verify()
    await authorize()
    return parent.path
  }

  async startBatch(): Promise<{ name: string; base: string; path: string }> {
    const folder = this.directories.at(-1)
    if (!folder) {
      throw new Error('Missing folder')
    }
    const path = await mkdtemp(join(folder.base, 'copy-'))
    const name = basename(path)
    const batch = await pin(join(folder.path, name), folder)
    this.directories.push(batch)
    return { name, base: batch.base, path }
  }

  async verifyIdentity(): Promise<void> {
    for (const { path, identity, base } of this.directories) {
      assertDirectory(await lstat(path, { bigint: true }), identity)
      if (relative(path, await realpath(base))) {
        throw new Error('Directory redirected')
      }
    }
  }

  async verify(): Promise<void> {
    await this.verifyIdentity()
    const folder = this.directories.at(-1)
    if (folder) {
      await assertOutsideGit(folder.path)
    }
  }

  async close(): Promise<void> {
    for (const { handle } of this.directories) {
      await handle?.close().catch(() => {})
    }
  }
}

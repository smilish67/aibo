import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parseColleagueFolderInput,
  type ColleagueFolderInput,
  type ColleagueFolderResult
} from '../../shared/aibo/colleague-folder'
import { normalizeBrowserDownloadFilename } from '../../shared/browser/downloads/browser-download-filename'
import { ColleagueDirectory } from './colleague-directory'

type FolderHost = {
  home: () => string
  activeProfileId: () => string | undefined | Promise<string | undefined>
  openFolder: (folder: string) => Promise<string>
}
type CopyRequest = Extract<ColleagueFolderInput, { action: 'copy' }>
type CreatedFile = { path: string; identity: BigIntStats }
const createOnly =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)

function copyName(name: string, index: number): string {
  // The index survives case folding, Unicode normalization and component truncation.
  const leaf = normalizeBrowserDownloadFilename(
    name.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '_'),
    'win32',
    { maxLength: 96, countsBytes: true }
  ).replace(/^[.\s]+/u, '')
  // File managers may resolve shortcuts (including remote icons) on folder display.
  const shortcut = /\.(?:lnk|url|scf|website|webloc|desktop|library-ms|search-ms)$/i.test(leaf)
  return `${String(index + 1).padStart(2, '0')}-${leaf || 'file'}${shortcut ? '.bin' : ''}`
}

function sameFile(current: BigIntStats, identity: BigIntStats): boolean {
  return (
    current.isFile() &&
    current.nlink === 1n &&
    current.ino === identity.ino &&
    // Windows path stats can omit the volume id that the open handle reports.
    (current.dev === identity.dev || (process.platform === 'win32' && current.dev === 0n)) &&
    current.birthtimeNs === identity.birthtimeNs &&
    current.size === identity.size
  )
}

async function unchanged({ path, identity }: CreatedFile): Promise<boolean> {
  const current = await lstat(path, { bigint: true })
  return (
    sameFile(current, identity) &&
    current.ctimeNs === identity.ctimeNs &&
    current.mtimeNs === identity.mtimeNs
  )
}

async function writeCopy(
  path: string,
  bytes: Uint8Array,
  created: CreatedFile[],
  directory: ColleagueDirectory,
  authorize: () => Promise<void>
): Promise<void> {
  await directory.verify()
  await authorize()
  const handle = await open(path, createOnly, 0o600)
  let file: CreatedFile | undefined
  try {
    const identity = await handle.stat({ bigint: true })
    if (!identity.isFile() || identity.nlink !== 1n || identity.size !== 0n) {
      throw new Error('Unexpected file')
    }
    file = { path, identity }
    created.push(file)
    await directory.verify()
    if (!(await unchanged(file))) {
      throw new Error('File changed')
    }
    await authorize()
    try {
      await handle.writeFile(bytes)
    } finally {
      file.identity = await handle.stat({ bigint: true })
    }
  } finally {
    await handle.close()
    // Windows can defer the last-write timestamp until the final writer closes.
    if (file && process.platform === 'win32') {
      const closed = await lstat(path, { bigint: true })
      if (sameFile(closed, file.identity)) {
        file.identity = closed
      }
    }
  }
}

async function undoBatch(
  directory: ColleagueDirectory,
  batchPath: string,
  created: CreatedFile[]
): Promise<void> {
  // Never recurse. A replacement or a new file belongs to the user.
  for (const file of created) {
    try {
      await directory.verifyIdentity()
      if (await unchanged(file)) {
        await unlink(file.path)
      }
    } catch {
      // Leave ambiguous entries in place.
    }
  }
  await directory.verifyIdentity()
  await rmdir(batchPath)
}

async function copyFiles(
  directory: ColleagueDirectory,
  files: CopyRequest['files'],
  authorize: () => Promise<void>
): Promise<string[]> {
  const batch = await directory.startBatch()
  const created: CreatedFile[] = []
  const copies: string[] = []
  try {
    for (const [index, file] of files.entries()) {
      const name = copyName(file.name, index)
      await writeCopy(join(batch.base, name), file.bytes, created, directory, authorize)
      copies.push(join(batch.name, name))
    }
    await directory.verify()
    for (const [index, file] of created.entries()) {
      if (
        file.identity.size !== BigInt(files[index].bytes.byteLength) ||
        !(await unchanged(file))
      ) {
        throw new Error('Incomplete copy')
      }
    }
    await authorize()
    return copies
  } catch (error) {
    await undoBatch(directory, batch.path, created).catch(() => {})
    throw error
  }
}

export async function colleagueFolder(
  value: unknown,
  host: FolderHost
): Promise<ColleagueFolderResult> {
  const directory = new ColleagueDirectory()
  try {
    const input = parseColleagueFolderInput(value)
    if (!input) {
      throw new Error('Invalid request')
    }
    const authorize = async (): Promise<void> => {
      if (input.profileId !== (await host.activeProfileId())) {
        throw new Error('Inactive profile')
      }
    }
    await authorize()
    const folder = await directory.prepare(host.home(), input, authorize)
    if (input.action === 'copy') {
      return { folder, copies: await copyFiles(directory, input.files, authorize) }
    }
    if (input.action === 'reveal' && (await host.openFolder(folder))) {
      throw new Error('Cannot open folder')
    }
    await authorize()
    return { folder, copies: [] }
  } catch {
    // OS, profile and shell errors can contain absolute paths or user-provided names.
    throw new Error('colleague_folder_unavailable')
  } finally {
    await directory.close()
  }
}

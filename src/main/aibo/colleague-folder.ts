import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parseColleagueFolderInput,
  type ColleagueFolderInput,
  type ColleagueFolderResult,
  type FolderCategory
} from '../../shared/aibo/colleague-folder'
import { normalizeBrowserDownloadFilename } from '../../shared/browser/downloads/browser-download-filename'
import { ColleagueDirectory } from './colleague-directory'

type FolderHost = {
  home: () => string
  activeProfileId: () => string | undefined | Promise<string | undefined>
  openFolder: (folder: string) => Promise<string>
}
type CopyRequest = Extract<ColleagueFolderInput, { action: 'copy' }>
type CreatedFile = { path: string; identity: BigIntStats; category: FolderCategory | undefined }
const createOnly =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)

function copyName(name: string, index: number, base: string): string {
  // Keep room for the separator, ordinal and a possible .bin on older Windows tools.
  const maxLength = process.platform === 'win32' ? Math.min(96, 259 - base.length - 8) : 96
  if (maxLength < 8) {
    throw new Error('Folder path too long')
  }
  // The index survives case folding, Unicode normalization and component truncation.
  const leaf = normalizeBrowserDownloadFilename(
    name.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '_'),
    'win32',
    { maxLength, countsBytes: true }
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
  { bytes, category }: CopyRequest['files'][number],
  created: CreatedFile[],
  directory: ColleagueDirectory,
  authorize: () => Promise<void>
): Promise<void> {
  await authorize()
  await directory.verify()
  const handle = await open(path, createOnly, 0o600)
  let file: CreatedFile | undefined
  try {
    const identity = await handle.stat({ bigint: true })
    if (!identity.isFile() || identity.nlink !== 1n || identity.size !== 0n) {
      throw new Error('Unexpected file')
    }
    file = { path, identity, category }
    created.push(file)
    await authorize()
    await directory.verify()
    if (!(await unchanged(file))) {
      throw new Error('File changed')
    }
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

async function undoCopies(directory: ColleagueDirectory, created: CreatedFile[]): Promise<void> {
  // Never recurse. A replacement or a new file belongs to the user.
  for (const file of created) {
    try {
      await directory.verifyIdentity(file.category)
      if (await unchanged(file)) {
        await unlink(file.path)
      }
    } catch {
      // Leave ambiguous entries in place.
    }
  }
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
      const base = await directory.copyBase(batch, file.category, authorize)
      const name = copyName(file.name, index, base)
      await writeCopy(join(base, name), file, created, directory, authorize)
      copies.push(join(batch.name, file.category ?? '', name))
    }
    await authorize()
    await directory.verify()
    for (const [index, file] of created.entries()) {
      if (
        file.identity.size !== BigInt(files[index].bytes.byteLength) ||
        !(await unchanged(file))
      ) {
        throw new Error('Incomplete copy')
      }
    }
    return copies
  } catch (error) {
    await undoCopies(directory, created)
    await directory.removeEmptyBatch(batch).catch(() => {})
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

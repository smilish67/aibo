import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { openAuthorizedDocPreviewTarget } from '../../shared/document-preview/doc-preview-file-access'
import { readNodeFileHandleWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { deconflictCopyName } from '../../shared/file-import/import-copy-name'
import { ROOM_FILE_BYTES, type RoomFile } from '../../shared/workroom'
import { exportName, fileName, groupName, STALE } from './model'
import type { RoomSession, Stored } from './storage'

const BLOCK = 256 * 1024
const CHANGED = '가져오는 중 파일이 바뀌었어요. 원본을 다시 선택해 주세요.'

function localPath(path: string): string {
  if (
    !isAbsolute(path) ||
    path.includes('\0') ||
    path.split(/[\\/]/).includes('..') ||
    /^[\\/]{2}/.test(path) ||
    (process.platform === 'win32' && path.slice(2).includes(':'))
  )
    throw Error('이 컴퓨터에서 직접 선택한 일반 파일만 가져올 수 있어요.')
  return resolve(path)
}

function sameFile(left: Stats, right: Stats): boolean {
  return (
    left.isFile() &&
    right.isFile() &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.ctimeMs === right.ctimeMs &&
    left.mtimeMs === right.mtimeMs &&
    left.nlink === 1 &&
    right.nlink === 1
  )
}

async function* readBlocks(handle: FileHandle, size: number) {
  for (let offset = 0; offset < size; offset += BLOCK) {
    const length = Math.min(BLOCK, size - offset)
    const { buffer } = await readNodeFileHandleWithinLimit(handle, BLOCK, {
      regularFileOnly: true,
      window: { offset, length }
    })
    yield buffer
  }
}

/** Only the trusted native picker/drop bridge supplies paths, never an invoke payload. */
export async function importFile(
  session: RoomSession,
  root: string,
  path: string,
  group: string
): Promise<RoomFile> {
  const source = localPath(path)
  const name = fileName(basename(source))
  try {
    const before = await lstat(source)
    if (!before.isFile() || before.nlink !== 1)
      throw Error('폴더나 링크는 가져올 수 없어요. 원본 파일을 골라 주세요.')
    if (before.size > ROOM_FILE_BYTES) throw Error('파일 하나에 128MB까지 보관할 수 있어요.')
    const canonical = await realpath(source)
    if (isPathInsideOrEqual(root, canonical))
      throw Error('작업실 내부 저장소는 직접 첨부할 수 없어요.')
    const { handle, stats, canonicalTarget } = await openAuthorizedDocPreviewTarget({
      boundaryPath: dirname(source),
      entryPath: source,
      targetPath: source,
      authorizedRootPaths: [],
      implicitRootPath: null
    })
    try {
      if (canonicalTarget !== canonical || !sameFile(before, stats)) throw Error(CHANGED)
      const key = await session.put(stats.size, readBlocks(handle, stats.size))
      if (
        !sameFile(before, await handle.stat()) ||
        !sameFile(before, await lstat(source)) ||
        (await realpath(source)) !== canonical
      )
        throw Error(CHANGED)
      return await session.record(null, key, name, group, 'import')
    } finally {
      await handle.close()
    }
  } catch (error) {
    const message =
      error instanceof Error && !('code' in error) && /[가-힣]/.test(error.message)
        ? error.message
        : '원본 위치와 읽기 권한을 확인해 주세요.'
    throw Error('‘' + name + '’ ' + message)
  }
}

export async function choosePaths(): Promise<string[]> {
  const { dialog } = await import('electron')
  const result = await dialog.showOpenDialog({
    title: '작업실에 사본 보관',
    buttonLabel: '가져오기',
    properties: ['openFile', 'multiSelections', 'dontAddToRecent']
  })
  return result.canceled ? [] : result.filePaths
}

export async function chooseExport(file: RoomFile): Promise<string | undefined> {
  const { dialog } = await import('electron')
  const result = await dialog.showSaveDialog({
    title: '사본 내보내기',
    defaultPath: exportName(file),
    buttonLabel: '사본 저장',
    properties: ['createDirectory', 'dontAddToRecent']
  })
  return result.canceled ? undefined : result.filePath
}

export async function chooseGroupFolder(group: string): Promise<string | undefined> {
  const { dialog } = await import('electron')
  const result = await dialog.showOpenDialog({
    title: group + ' 프로젝트 사본을 넣을 위치',
    buttonLabel: '이곳에 새 폴더 만들기',
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent']
  })
  return result.canceled ? undefined : result.filePaths[0]
}

export function projectMembers(
  session: RoomSession,
  group: string,
  refs: ReadonlyMap<string, number>
): RoomFile[] {
  const files = session.list().filter((file) => file.group === group)
  if (
    !files.length ||
    files.length !== refs.size ||
    files.some((file) => refs.get(file.id) !== file.revision)
  )
    throw Error(STALE)
  return files
}

export async function writeGroup(
  session: RoomSession,
  root: string,
  group: string,
  refs: ReadonlyMap<string, number>,
  destination: string
) {
  const files = projectMembers(session, group, refs)
  const parent = await realpath(localPath(destination))
  if (isPathInsideOrEqual(root, parent))
    throw Error('작업실 내부 저장소 밖의 폴더를 선택해 주세요.')
  const base = fileName('아이보 - ' + groupName(group))
  for (let i = 1; i <= 1000; i++) {
    const folder = fileName(base + (i === 1 ? '' : ' (' + i + ')'))
    const directory = join(parent, folder)
    try {
      await mkdir(directory, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    const identity = await lstat(directory)
    let completed = 0
    const taken = new Set<string>()
    try {
      for (const file of files) {
        const current = await lstat(directory)
        if (
          !current.isDirectory() ||
          current.ino !== identity.ino ||
          current.dev !== identity.dev ||
          (await realpath(directory)) !== directory
        )
          throw Error(STALE)
        const name = await deconflictCopyName(exportName(file), async (candidate) =>
          taken.has(candidate.toLowerCase())
        )
        const item = session.get(file.id, file.revision)
        await writeExport(session, root, item, join(directory, name))
        taken.add(name.toLowerCase())
        completed++
      }
      return { folder, count: completed }
    } catch {
      // Never recursively remove a destination after users may have opened it or added files.
      throw Error(
        '내보내기를 중단했어요. ‘' +
          folder +
          '’ 폴더에 ' +
          files.length +
          '개 중 ' +
          completed +
          '개를 저장했어요. 남은 사본은 보관함에서 확인해 주세요.'
      )
    }
  }
  throw Error('같은 이름의 폴더가 많아요. 다른 위치를 선택해 주세요.')
}

/** The desktop dialog supplies the path. Even a mistaken selection cannot overwrite an original. */
export async function writeExport(
  session: RoomSession,
  root: string,
  item: Stored,
  destination: string
): Promise<string> {
  const selected = localPath(destination)
  const directory = await realpath(dirname(selected))
  if (isPathInsideOrEqual(root, directory))
    throw Error('작업실 내부 저장소 밖의 위치를 선택해 주세요.')
  const name = basename(selected)
  const suffix = extname(exportName(item.file))
  if (fileName(name) !== name || extname(name).toLowerCase() !== suffix.toLowerCase())
    throw Error('내보낼 파일의 원래 확장자를 유지해 주세요.')
  const output = join(directory, name)
  const out = await open(output, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST')
      throw Error('이미 파일이 있어요. 원본을 보존하려면 새 이름으로 내보내 주세요.')
    throw error
  })
  try {
    const stats = await out.stat()
    try {
      let written = 0
      for (const chunk of session.chunks(item)) {
        let offset = 0
        while (offset < chunk.length) {
          const { bytesWritten } = await out.write(chunk, offset, chunk.length - offset, written)
          if (!bytesWritten) throw Error('파일을 끝까지 내보내지 못했어요.')
          written += bytesWritten
          offset += bytesWritten
        }
      }
      await out.sync()
      if (!sameFile(await out.stat(), await lstat(output)))
        throw Error('저장하는 중 대상 파일이 바뀌었어요.')
      return name
    } catch (error) {
      const current = await lstat(output).catch(() => null)
      if (current && current.dev === stats.dev && current.ino === stats.ino && current.nlink === 1)
        await unlink(output).catch(() => {})
      throw error
    }
  } finally {
    await out.close()
  }
}

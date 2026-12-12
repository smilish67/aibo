import { createHash } from 'node:crypto'
import { readFile, mkdir, mkdtemp, rename, lstat, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { WHISPER_ZIP, modelName, type Installation, type Kit } from '../../shared/hearing'
import { ENGINE, ENGINE_FILES, LICENSES, MODELS } from './assets'
import { HearingFault, inspect, type HearingAsset } from './files'

import { cacheFile, chooseInstallFolder, download, digest, mismatch } from '../providers/download'

export function kitPath(folder: string, kit: Kit): string {
  return join(folder, 'windows-b5907-' + kit)
}

export { modelName }

export async function verifyEngine(folder: string, kit: Kit, signal: AbortSignal): Promise<void> {
  const allowed = new Set([...Object.keys(ENGINE_FILES), modelName(kit), 'LICENSE.txt'])
  const files = await readdir(folder, { withFileTypes: true })
  const error = '자동 설치한 음성 인식기가 변경됐어요. 설치 폴더를 확인해 주세요.'
  if (
    !(await lstat(folder)).isDirectory() ||
    files.length !== allowed.size ||
    files.some((file) => !file.isFile() || !allowed.has(file.name))
  )
    throw new HearingFault(error)
  for (const [name, hash] of Object.entries(ENGINE_FILES)) {
    const path = join(folder, name)
    if ((await lstat(path)).size > 2 * 1024 * 1024 || (await digest(path, signal)) !== hash)
      throw new HearingFault(error)
  }
}

export async function unpack(zip: Uint8Array, folder: string): Promise<void> {
  if (
    zip.length !== ENGINE.size ||
    createHash('sha256').update(zip).digest('hex') !== ENGINE.sha256
  ) {
    throw new HearingFault(mismatch)
  }
  const files = unzipSync(zip, {
    filter: (file) => {
      if (!file.name.startsWith('Release/') || file.originalSize > 2 * 1024 * 1024) return false
      return Object.hasOwn(ENGINE_FILES, file.name.slice('Release/'.length))
    }
  })
  for (const [name, hash] of Object.entries(ENGINE_FILES)) {
    const bytes = files['Release/' + name]
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash)
      throw new HearingFault(mismatch)
    await writeFile(join(folder, name), bytes, { flag: 'wx', mode: 0o700 })
  }
  await writeFile(join(folder, 'LICENSE.txt'), LICENSES, { flag: 'wx', mode: 0o600 })
}

export async function install(
  folder: string,
  kit: Kit,
  signal: AbortSignal,
  update: (status: Installation) => void,
  fromFolder = false
): Promise<{ program: HearingAsset; model: HearingAsset }> {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new HearingFault('자동 설치는 Windows x64에서 지원해요.')
  const model = MODELS[kit]
  const state: Installation = {
    kit,
    received: 0,
    total: model.size + ENGINE.size,
    phase: 'engine',
    cache: fromFolder
  }
  const advance = (bytes: number) => {
    state.received += bytes
    update({ ...state })
  }
  advance(0)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const target = kitPath(folder, kit)
  const exists = await lstat(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })
  if (!exists) {
    const source = fromFolder ? await chooseInstallFolder() : undefined
    signal.throwIfAborted()
    const stage = await mkdtemp(join(folder, '.install-'))
    try {
      const archive = join(stage, 'engine.zip')
      await download(ENGINE, archive, signal, advance, cacheFile(source, WHISPER_ZIP))
      await unpack(await readFile(archive), stage)
      await rm(archive)
      state.phase = 'model'
      advance(0)
      await download(
        model,
        join(stage, modelName(kit)),
        signal,
        advance,
        cacheFile(source, modelName(kit))
      )
      signal.throwIfAborted()
      await rename(stage, target)
    } finally {
      await rm(stage, { force: true, recursive: true }).catch(() => {})
    }
  }
  state.phase = 'verify'
  state.received = state.total
  advance(0)
  await verifyEngine(target, kit, signal)
  const program = await inspect('program', join(target, 'whisper-cli.exe'), signal)
  const file = await inspect('model', join(target, modelName(kit)), signal)
  if (file.digest !== model.sha256 || program.digest !== ENGINE_FILES['whisper-cli.exe']) {
    throw new HearingFault(mismatch)
  }
  return { program, model: file }
}

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { freemem } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import {
  DEVICE_MODEL,
  DEVICE_ZIP,
  type DeviceProgress,
  type DeviceStatus
} from '../../shared/providers'
import { CPU, CPU_FILES, LICENSES, MODEL, NOTICE } from './device-assets'
import type { DevicePaths } from './device-inference'
import {
  cacheFile,
  chooseInstallFolder,
  digest,
  download,
  DownloadFault,
  mismatch
} from './download'
import { active, ProviderFault } from './reply'

const modelFile = DEVICE_MODEL + '.gguf'
const noticeFile = 'AIBO-NOTICE.txt'
const archive = 'llama-cpu.zip'
const expected = new Set([
  ...Object.keys(CPU_FILES),
  ...Object.keys(LICENSES),
  modelFile,
  noticeFile
])
const changed = '설치 파일이 없거나 변경됐어요. 연결을 삭제한 뒤 다시 설치하세요.'
const unsupported = '이 PC에서 간편 설치하려면 Windows x64 환경이 필요해요.'
export const DEVICE_DOWNLOAD_BYTES =
  CPU.size + MODEL.size + Object.values(LICENSES).reduce((n, x) => n + x.size, 0)

export async function unpackCpu(zip: Uint8Array, folder: string): Promise<void> {
  if (zip.byteLength !== CPU.size || createHash('sha256').update(zip).digest('hex') !== CPU.sha256)
    throw new ProviderFault(mismatch)
  const files = unzipSync(zip, {
    filter: (f) => Object.hasOwn(CPU_FILES, f.name) && f.originalSize <= 10 * 1024 * 1024
  })
  for (const [file, hash] of Object.entries(CPU_FILES)) {
    const bytes = files[file]
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash)
      throw new ProviderFault(mismatch)
    await writeFile(join(folder, file), bytes, { flag: 'wx', mode: 0o700 })
  }
  await writeFile(join(folder, noticeFile), NOTICE, { flag: 'wx', mode: 0o600 })
}

/** Never follow an installation link or recursively remove other contents found in the directory. */
function removeKnown(folder: string): void {
  const info = lstatSync(folder, { throwIfNoEntry: false })
  if (!info) return
  const unsafe = '설치 폴더에 다른 파일이나 링크가 있어 삭제를 중단했어요. 직접 확인해 주세요.'
  if (!info.isDirectory()) throw new ProviderFault(unsafe)
  const all = readdirSync(folder, { withFileTypes: true })
  if (all.some((f) => !f.isFile() || (!expected.has(f.name) && f.name !== archive)))
    throw new ProviderFault(unsafe)
  for (const f of all) unlinkSync(join(folder, f.name))
  rmdirSync(folder)
}

type Progress = (value: DeviceProgress) => void
export interface DeviceStore {
  status(): DeviceStatus
  install(signal: AbortSignal, progress: Progress, fromFolder?: boolean): Promise<void>
  verify(signal: AbortSignal): Promise<DevicePaths>
  remove(): void
}

export class WindowsDeviceStore implements DeviceStore {
  private readonly installed: string
  private readonly stage: string
  private verifiedModel?: string

  constructor(
    private readonly root: string,
    private readonly choose: typeof chooseInstallFolder = chooseInstallFolder
  ) {
    this.installed = join(root, 'qwen3-1.7b-b13171')
    this.stage = join(root, '.aibo-qwen3-1.7b-b13171-download')
  }

  status(): DeviceStatus {
    return {
      supported: process.platform === 'win32' && process.arch === 'x64' && this.root !== ':memory:',
      lowMemory: freemem() < 3 * 1024 ** 3,
      remainingFiles:
        this.root !== ':memory:' && (existsSync(this.installed) || existsSync(this.stage))
    }
  }

  private async verifyAt(dir: string, signal: AbortSignal): Promise<DevicePaths> {
    active(signal)
    if (!(await lstat(dir)).isDirectory()) throw new ProviderFault(changed)
    const entries = await readdir(dir, { withFileTypes: true })
    if (
      entries.length !== expected.size ||
      entries.some((f) => !f.isFile() || !expected.has(f.name))
    )
      throw new ProviderFault(changed)
    for (const [name, sha] of Object.entries(CPU_FILES)) {
      const path = join(dir, name)
      const file = await lstat(path)
      if (!file.isFile() || file.size > 10 * 1024 * 1024 || (await digest(path, signal)) !== sha)
        throw new ProviderFault(changed)
    }
    for (const [name, item] of Object.entries(LICENSES)) {
      const path = join(dir, name)
      if ((await lstat(path)).size !== item.size || (await digest(path, signal)) !== item.sha256)
        throw new ProviderFault(changed)
    }
    const notice = join(dir, noticeFile)
    if (
      (await lstat(notice)).size !== Buffer.byteLength(NOTICE) ||
      (await readFile(notice, 'utf8')) !== NOTICE
    )
      throw new ProviderFault(changed)
    const model = join(dir, modelFile)
    const file = await lstat(model, { bigint: true })
    if (!file.isFile() || file.size !== BigInt(MODEL.size)) throw new ProviderFault(changed)
    // Re-hash on first use and after any observed identity, size or timestamp change.
    const signature = [
      file.dev,
      file.ino,
      file.ctimeNs,
      file.mtimeNs,
      file.birthtimeNs,
      file.size
    ].join(':')
    if (signature !== this.verifiedModel) {
      if ((await digest(model, signal)) !== MODEL.sha256) throw new ProviderFault(changed)
      this.verifiedModel = signature
    }
    active(signal)
    return { program: join(dir, 'llama-completion.exe'), model }
  }

  async verify(signal: AbortSignal): Promise<DevicePaths> {
    if (!this.status().supported) throw new ProviderFault(unsupported)
    try {
      return await this.verifyAt(this.installed, signal)
    } catch {
      active(signal)
      throw new ProviderFault(changed)
    }
  }

  async install(signal: AbortSignal, progress: Progress, fromFolder = false): Promise<void> {
    if (!this.status().supported) throw new ProviderFault(unsupported)
    const state: DeviceProgress = {
      phase: 'engine',
      received: 0,
      total: DEVICE_DOWNLOAD_BYTES,
      cache: fromFolder
    }
    const advance = (n: number) => {
      state.received += n
      progress({ ...state })
    }
    advance(0)
    try {
      active(signal)
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      if (existsSync(this.installed)) {
        state.phase = 'verify'
        advance(state.total)
        await this.verify(signal)
        return
      }
      const folder = fromFolder ? await this.choose() : undefined
      active(signal)
      removeKnown(this.stage)
      const space = await statfs(this.root)
      if (space.bavail * space.bsize < DEVICE_DOWNLOAD_BYTES + 65 * 1024 * 1024)
        throw new ProviderFault('설치에 필요한 여유 공간이 부족해요. 1.2GB 이상 확보하세요.')
      await mkdir(this.stage, { mode: 0o700 })
      try {
        const zip = join(this.stage, archive)
        await download(CPU, zip, signal, advance, cacheFile(folder, DEVICE_ZIP))
        active(signal)
        await unpackCpu(await readFile(zip), this.stage)
        await rm(zip)
        for (const [name, item] of Object.entries(LICENSES))
          await download(item, join(this.stage, name), signal, advance, cacheFile(folder, name))
        state.phase = 'model'
        advance(0)
        await download(
          MODEL,
          join(this.stage, modelFile),
          signal,
          advance,
          cacheFile(folder, modelFile)
        )
        state.phase = 'verify'
        advance(0)
        await this.verifyAt(this.stage, signal)
        active(signal)
        await rename(this.stage, this.installed)
      } finally {
        removeKnown(this.stage)
      }
    } catch (error) {
      active(signal)
      if (error instanceof DownloadFault) throw new ProviderFault(error.message)
      if (error instanceof ProviderFault) throw error
      if (fromFolder)
        throw new ProviderFault('모델 설치에 실패했어요. 설치 파일과 디스크 공간을 확인하세요.')
      throw new ProviderFault(
        '모델 설치를 완료하지 못했어요. 인터넷 연결과 디스크 공간을 확인하세요.'
      )
    }
  }

  remove(): void {
    if (this.root === ':memory:') return
    try {
      removeKnown(this.stage)
      removeKnown(this.installed)
      this.verifiedModel = undefined
    } catch (error) {
      if (error instanceof ProviderFault) throw error
      throw new ProviderFault(
        '모델 파일을 삭제하지 못했어요. 파일을 사용하는 프로그램을 닫고 다시 시도해 주세요.'
      )
    }
  }
}

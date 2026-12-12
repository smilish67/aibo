import { digest } from '../providers/download'
import { constants } from 'node:fs'
import { access, lstat, open, realpath } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { z } from 'zod'

export class HearingFault extends Error {}

export const fileSchema = z.strictObject({
  path: z.string().min(1).max(8192),
  size: z
    .number()
    .int()
    .positive()
    .max(4 * 1024 ** 3),
  mtime: z.number().finite(),
  digest: z.string().regex(/^[0-9a-f]{64}$/)
})
export type HearingAsset = z.infer<typeof fileSchema>
export type FileRole = 'program' | 'model'

export function localPath(path: string): boolean {
  return (
    isAbsolute(path) &&
    !/[\x00-\x1f]/.test(path) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(path))
  )
}

function checkName(role: FileRole, path: string): void {
  const name = basename(path)
  if (
    !localPath(path) ||
    (role === 'program'
      ? name.toLowerCase() !== (process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli')
      : !/\.bin$/i.test(name))
  ) {
    throw new HearingFault(
      '이 컴퓨터에 있는 whisper-cli 실행 파일과 GGML .bin 모델만 선택할 수 있어요.'
    )
  }
}

export async function inspect(
  role: FileRole,
  file: string,
  signal: AbortSignal
): Promise<HearingAsset> {
  checkName(role, file)
  const path = await realpath(file)
  checkName(role, path)
  const info = await lstat(path)
  if (
    !info.isFile() ||
    info.size < 1 ||
    info.size > (role === 'program' ? 256 * 1024 ** 2 : 4 * 1024 ** 3)
  ) {
    throw new HearingFault('선택한 파일이 올바르지 않거나 너무 커요.')
  }
  if (role === 'program') {
    await access(path, constants.X_OK)
  } else {
    const handle = await open(path, 'r')
    try {
      const header = Buffer.alloc(4)
      await handle.read(header, 0, 4, 0)
      if (header.toString('ascii') !== 'lmgg')
        throw new HearingFault('Whisper용 GGML 모델인지 확인하세요.')
    } finally {
      await handle.close()
    }
  }
  return { path, size: info.size, mtime: info.mtimeMs, digest: await digest(path, signal) }
}

export async function validateFile(
  role: FileRole,
  item: HearingAsset,
  signal: AbortSignal
): Promise<void> {
  checkName(role, item.path)
  const info = await lstat(item.path)
  if (
    !info.isFile() ||
    info.size !== item.size ||
    info.mtimeMs !== item.mtime ||
    (await realpath(item.path)) !== item.path ||
    (await digest(item.path, signal)) !== item.digest
  ) {
    throw new HearingFault('선택한 음성 인식 파일이 변경됐어요. 설정에서 다시 선택해 주세요.')
  }
}

export async function chooseFile(role: FileRole): Promise<string | null> {
  const { dialog } = await import('electron')
  const filters =
    role === 'model'
      ? [{ name: 'Whisper GGML', extensions: ['bin'] }]
      : process.platform === 'win32'
        ? [{ name: 'whisper-cli', extensions: ['exe'] }]
        : undefined
  const result = await dialog.showOpenDialog({
    properties: ['openFile', 'dontAddToRecent'],
    title: role === 'program' ? 'whisper-cli 실행 파일 선택' : 'Whisper GGML 모델 선택',
    filters
  })
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

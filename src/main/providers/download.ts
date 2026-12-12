import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export class DownloadFault extends Error {}

export async function digest(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return hash.digest('hex')
}

type Asset = { url: string; size: number; sha256: string }
export const mismatch = '설치 파일의 크기 또는 SHA-256이 달라 설치를 중단했어요.'

/** Only the main process chooses the source directory. The renderer passes a boolean. */
export async function chooseInstallFolder(): Promise<string> {
  const { dialog } = await import('electron')
  const result = await dialog.showOpenDialog({
    title: '받아 둔 설치 파일이 있는 폴더 선택',
    buttonLabel: '폴더 사용',
    properties: ['openDirectory', 'dontAddToRecent']
  })
  if (result.canceled || !result.filePaths[0])
    throw new DownloadFault('설치 폴더 선택을 취소했어요.')
  return result.filePaths[0]
}

type LocalFile = { folder: string; file: string }
export function cacheFile(folder: string | undefined, file: string): LocalFile | undefined {
  return folder === undefined ? undefined : { folder, file }
}

async function* readLocal(
  asset: Asset,
  source: LocalFile,
  signal: AbortSignal
): AsyncGenerator<Uint8Array> {
  const { folder, file } = source
  // Native drives and Windows' own WSL shares. Never accept an arbitrary SMB host.
  if (
    !isAbsolute(folder) ||
    /[\x00-\x1f]/.test(folder) ||
    (process.platform === 'win32' &&
      !/^(?:[a-z]:[\\/]|\\\\wsl(?:\.localhost|\$)\\[^\\]+\\)[^:]*$/i.test(folder)) ||
    !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(file)
  )
    throw new DownloadFault('이 PC에서 설치 파일이 있는 폴더를 선택하세요.')
  signal.throwIfAborted()
  try {
    const path = join(folder, file)
    if (!(await lstat(folder)).isDirectory()) throw new Error()
    const metadata = await lstat(path)
    if (!metadata.isFile()) throw new Error()
    if (metadata.size !== asset.size) throw new DownloadFault(mismatch)
    yield* createReadStream(path, { signal, highWaterMark: 256 * 1024 })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DownloadFault) throw error
    throw new DownloadFault(
      '선택한 폴더에서 ' + file + ' 파일을 읽을 수 없어요. 파일명과 권한을 확인하세요.'
    )
  }
}
const hosts = new Set([
  'github.com',
  'raw.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'huggingface.co',
  'cdn-lfs.huggingface.co',
  'cas-bridge.xethub.hf.co',
  'us.aws.cdn.hf.co',
  'eu.aws.cdn.hf.co',
  'us-east-1.aws.cdn.hf.co'
])

async function fetchAsset(
  source: string,
  signal: AbortSignal,
  request: typeof fetch
): Promise<Response> {
  let url = new URL(source)
  for (let redirect = 0; redirect <= 4; redirect++) {
    signal.throwIfAborted()
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !hosts.has(url.hostname)
    )
      break
    const response = await request(url, {
      signal,
      headers: { 'Accept-Encoding': 'identity' },
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store'
    })
    if (response.status === 200 && response.body) return response
    void response.body?.cancel().catch(() => {})
    const next = response.headers.get('location')
    if (!next || ![301, 302, 303, 307, 308].includes(response.status)) break
    url = new URL(next, url)
  }
  throw new DownloadFault('공식 다운로드 위치에 연결하지 못했어요. 인터넷 연결을 확인하세요.')
}

async function* readAsset(
  asset: Asset,
  signal: AbortSignal,
  request: typeof fetch | LocalFile
): AsyncGenerator<Uint8Array> {
  signal.throwIfAborted()
  if (typeof request !== 'function') {
    yield* readLocal(asset, request, signal)
    return
  }
  const response = await fetchAsset(asset.url, signal, request)
  const reader = response.body!.getReader()
  try {
    const advertised = response.headers.get('content-length')
    // Fetch reports the encoded Content-Length but exposes decoded bytes.
    if (
      advertised &&
      !response.headers.has('content-encoding') &&
      Number(advertised) !== asset.size
    )
      throw new DownloadFault(mismatch)
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      yield value
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** Both sources stream into a new file through the same byte limit and pinned SHA-256 check. */
export async function download(
  asset: Asset,
  path: string,
  signal: AbortSignal,
  advance: (bytes: number) => void,
  request: typeof fetch | LocalFile = fetch
): Promise<void> {
  signal.throwIfAborted()
  const handle = await open(path, 'wx', 0o600)
  let total = 0
  const hash = createHash('sha256')
  try {
    for await (const value of readAsset(asset, signal, request)) {
      signal.throwIfAborted()
      total += value.byteLength
      if (total > asset.size) throw new DownloadFault(mismatch)
      hash.update(value)
      await handle.writeFile(value)
      advance(value.byteLength)
    }
    signal.throwIfAborted()
    if (total !== asset.size || hash.digest('hex') !== asset.sha256)
      throw new DownloadFault(mismatch)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

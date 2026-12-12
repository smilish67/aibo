import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { request } from 'node:http'
import { basename, isAbsolute } from 'node:path'
import { MAKARA_PORT } from '../../shared/knowledge'

// Only main-process tests may substitute a dialog result and a loopback fixture port.
// The IPC surface never accepts a credential, path, command, URL or port.
export type MakaraRuntime = {
  chooseTokenFile: () => Promise<string | null>
  port?: number
  timeoutMs?: number
}

export const desktop: MakaraRuntime = {
  async chooseTokenFile() {
    const { dialog } = await import('electron')
    const answer = await dialog.showOpenDialog({
      title: '이 기기의 Makara 전용 인증 파일 선택',
      properties: ['openFile', 'showHiddenFiles', 'dontAddToRecent'],
      filters: [{ name: 'Makara 인증 파일', extensions: ['token'] }]
    })
    return answer.canceled ? null : (answer.filePaths[0] ?? null)
  }
}

const invalid =
  'Makara의 전용 .token 파일을 선택해 주세요. 소유자 인증 파일과 링크는 사용할 수 없어요.'
const insecure = '현재 사용자만 읽을 수 있는 Makara 인증 파일을 선택해 주세요.'
const format = /^[A-Za-z0-9_-]{24,256}$/
export async function loadCredential(path: string): Promise<string> {
  if (
    !isAbsolute(path) ||
    !/^[-a-zA-Z0-9_.]+\.token$/i.test(basename(path)) ||
    /^owner\.token$/i.test(basename(path))
  )
    throw Error(invalid)
  if (
    process.platform === 'win32' &&
    !/^(?:[a-z]:\\|\\\\(?:wsl\$|wsl\.localhost)\\[^\\]+\\)/i.test(path)
  )
    throw Error(invalid)
  try {
    const initial = await lstat(path)
    if (!initial.isFile() || initial.nlink !== 1 || initial.size > 1024 || initial.size < 24)
      throw Error(invalid)
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    const handle = await open(path, flags)
    try {
      const stat = await handle.stat()
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.dev !== initial.dev ||
        stat.ino !== initial.ino ||
        stat.size !== initial.size
      )
        throw Error(invalid)
      if (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o077))
        throw Error(insecure)
      const bytes = Buffer.alloc(1025)
      try {
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
        const token = bytes.toString('utf8', 0, bytesRead).trim()
        if (bytesRead !== stat.size || !format.test(token)) throw Error(invalid)
        return token
      } finally {
        bytes.fill(0)
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    throw Error(error instanceof Error && error.message === insecure ? insecure : invalid)
  }
}

type Action = 'status' | 'search' | 'read' | 'inspect-source' | 'propose'
const messages: Record<number, string> = {
  400: 'Makara가 입력을 받지 못했어요. 문서와 출처를 확인하세요.',
  401: 'Makara 인증이 만료됐어요. 전용 인증 파일을 다시 선택해 주세요.',
  403: '이 연결에는 요청한 범위 또는 출처를 사용할 권한이 없어요.',
  404: 'Makara 문서나 출처를 찾지 못했어요.',
  409: '다른 곳에서 내용을 바꿨어요. 내 원고를 복사한 뒤 최신 문서와 비교해 주세요.',
  410: '삭제되거나 정정된 출처가 있어요. 최신 문서를 확인해 주세요.',
  413: 'Makara의 요청 크기 한도를 넘었어요. 본문을 줄여 주세요.'
}
export const uncertain =
  '수정 결과를 확인할 수 없어요. 다시 보내기 전에 최신 문서를 직접 열어 확인해 주세요.'
const offline =
  '이 기기의 Makara 서버에 연결할 수 없어요. 서버 실행과 로컬 연결 설정을 확인해 주세요.'
export class MakaraFailure extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** Node HTTP with a numeric loopback destination. No renderer fetch, redirects or ambient proxy. */
export async function callMakara(
  runtime: MakaraRuntime,
  signal: AbortSignal,
  token: string,
  action: Action,
  args: object
): Promise<unknown> {
  if (signal.aborted) throw Error('Makara 연결이 종료됐어요.')
  const payload = Buffer.from(JSON.stringify(args), 'utf8')
  if (payload.length > 1024 * 1024) throw Error(messages[413])
  const write = action === 'propose'
  try {
    const result = await new Promise<unknown>((resolve, reject) => {
      const abort = AbortSignal.any([signal, AbortSignal.timeout(runtime.timeoutMs ?? 12_000)])
      const client = request(
        {
          protocol: 'http:',
          hostname: '127.0.0.1',
          port: runtime.port ?? MAKARA_PORT,
          method: 'POST',
          path: '/v1/' + action,
          agent: false,
          signal: abort,
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
            'Content-Length': payload.length,
            Connection: 'close'
          }
        },
        (response) => {
          response.on('error', reject)
          response.on('aborted', () => reject(Error()))
          if (response.statusCode !== 200) {
            const status = response.statusCode ?? 0
            reject(new MakaraFailure(status, messages[status] ?? (write ? uncertain : offline)))
            response.destroy()
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > 2 * 1024 * 1024) {
              reject(
                new MakaraFailure(
                  413,
                  write ? uncertain : '응답이 너무 커요. 한 문서씩 나누어 확인해 주세요.'
                )
              )
              response.destroy()
            } else chunks.push(chunk)
          })
          response.on('end', () => {
            try {
              if (!response.complete) throw Error()
              const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
              const value = JSON.parse(text)
              if (text.includes(token) || JSON.stringify(value).includes(token)) throw Error()
              resolve(value)
            } catch {
              reject(Error())
            }
          })
        }
      )
      client.on('error', reject)
      client.on('upgrade', (_, socket) => {
        socket.destroy()
        reject(Error())
      })
      client.end(payload)
    })
    return result
  } catch (error) {
    if (error instanceof MakaraFailure) throw error
    throw new MakaraFailure(0, write ? uncertain : offline)
  }
}

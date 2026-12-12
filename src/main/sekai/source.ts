import { constants } from 'node:fs'
import { open, lstat } from 'node:fs/promises'
import { get } from 'node:http'
import path from 'node:path'
import { maxBytes, readTickets, SekaiError } from './tickets'

export type SekaiRuntime = {
  chooseFile?: () => Promise<string | undefined>
  /** Inject a private ephemeral loopback server in tests. Never accepted via IPC. */
  port?: number
}
export async function chooseFile() {
  const { dialog } = await import('electron')
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: '세카이 개인 티켓 JSON 선택',
    properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: '개인 티켓 배열', extensions: ['json'] }]
  })
  return canceled ? undefined : filePaths[0]
}

export async function fromFile(file: string, signal: AbortSignal) {
  signal.throwIfAborted()
  if (
    !path.isAbsolute(file) ||
    path.extname(file).toLowerCase() !== '.json' ||
    /^[\\/]{2}/.test(file) ||
    (process.platform === 'win32' && file.slice(2).includes(':'))
  )
    throw new SekaiError('이 컴퓨터에 있는 JSON 파일을 선택해 주세요.')
  const before = await lstat(file)
  if (!before.isFile() || before.nlink !== 1 || before.size < 2 || before.size > maxBytes)
    throw new SekaiError('링크가 아닌 4MB 이내의 JSON 파일을 선택해 주세요.')
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const initial = await handle.stat()
    const changed = () =>
      new SekaiError('선택한 JSON 파일이 바뀌었어요. 파일을 다시 선택해 주세요.')
    if (
      !initial.isFile() ||
      initial.dev !== before.dev ||
      initial.ino !== before.ino ||
      initial.nlink !== 1 ||
      initial.size !== before.size ||
      initial.ctimeMs !== before.ctimeMs
    )
      throw changed()
    const data = Buffer.alloc(initial.size)
    let offset = 0
    while (offset < data.length) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
      if (!bytesRead) throw changed()
      offset += bytesRead
    }
    const final = await handle.stat()
    if (
      initial.size !== final.size ||
      initial.ctimeMs !== final.ctimeMs ||
      initial.mtimeMs !== final.mtimeMs
    )
      throw changed()
    signal.throwIfAborted()
    return readTickets(data)
  } finally {
    await handle.close()
  }
}

const prefix = Buffer.from('{"today":"####-##-##","chat_turns":[],"tasks":[')
const unexpected = () =>
  new SekaiError('세카이 목록의 형식이 달라 읽기를 멈췄어요. 개인 티켓 JSON을 선택해 주세요.')

// Stop at the first end-of-array outside strings. The rest of the response can
// include chats and offers, even in the same network chunk. Never decode it.
class Snapshot {
  private head = 0
  private position = 0
  private bytes = Buffer.alloc(16384)
  private size = 0
  private inRows = false
  private quoted = false
  private escaped = false
  push(chunk: Buffer) {
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i]
      if (!this.inRows) {
        if (++this.head > 256) throw unexpected()
        if (!this.quoted && [9, 10, 13, 32].includes(b)) continue
        const expected = prefix[this.position++]
        if (expected === 35 ? b < 48 || b > 57 : b !== expected) throw unexpected()
        if (b === 34) this.quoted = !this.quoted
        if (this.position === prefix.length) {
          this.bytes[this.size++] = b
          this.inRows = true
        }
        continue
      }
      if (this.size >= maxBytes)
        throw new SekaiError('세카이 목록이 4MB보다 커요. 개인 티켓 JSON을 나눠서 골라 주세요.')
      if (this.size === this.bytes.length) {
        const next = Buffer.alloc(Math.min(this.size * 2, maxBytes))
        this.bytes.copy(next)
        this.bytes = next
      }
      this.bytes[this.size++] = b
      if (this.escaped) {
        this.escaped = false
        continue
      }
      if (this.quoted && b === 92) {
        this.escaped = true
        continue
      }
      if (b === 34) {
        this.quoted = !this.quoted
        continue
      }
      if (this.quoted) continue
      if (b === 91) throw unexpected()
      if (b === 93) return this.bytes.subarray(0, this.size)
    }
    return undefined
  }
}

export async function fromLocal(signal: AbortSignal, port = 18769) {
  signal.throwIfAborted()
  const data = await new Promise<Buffer>((resolve, reject) => {
    const scanner = new Snapshot()
    const request = get(
      {
        hostname: '127.0.0.1',
        port,
        family: 4,
        path: '/api/snapshot',
        agent: false,
        headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', Connection: 'close' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)])
      },
      (response) => {
        const fail = (e: unknown) => {
          reject(e)
          response.destroy()
        }
        response.on('error', fail)
        if (
          response.statusCode !== 200 ||
          !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
            response.headers['content-type'] ?? ''
          ) ||
          (response.headers['content-encoding'] ?? 'identity') !== 'identity'
        ) {
          fail(unexpected())
          return
        }
        response.on('data', (chunk: Buffer) => {
          try {
            const result = scanner.push(chunk)
            if (result) {
              resolve(result)
              response.destroy()
            }
          } catch (e) {
            fail(e)
          }
        })
        response.on('end', () => reject(unexpected()))
        response.on('aborted', () => reject(unexpected()))
        response.on('close', () => reject(unexpected()))
      }
    )
    request.on('error', reject)
  })
  signal.throwIfAborted()
  return readTickets(data)
}

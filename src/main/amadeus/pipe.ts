import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { AmadeusLocation } from './location'
import { voiceWorker } from './worker'

type Process = ChildProcessByStdio<Writable, Readable, null>
export type StartSpeech = (location: AmadeusLocation) => Process
export class SpeechFault extends Error {}
export const disconnected =
  '아마데우스 음성 연결을 확인해 주세요. 설치 위치나 파일이 바뀌면 다시 승인해야 해요.'
export const interrupted = '아마데우스 음성 처리를 중단했어요.'
const failed = '아마데우스 음성을 실행하지 못했어요. 기존 설치와 기기 메모리를 확인해 주세요.'
const maxLine = 12 * 1024 * 1024

export const startSpeech: StartSpeech = ({ distribution, linuxPath }) => {
  const system = process.env.SystemRoot
  if (process.platform !== 'win32' || !system || !/^[a-z]:\\/i.test(system)) {
    throw new SpeechFault(disconnected)
  }
  const dir = win32.join(system, 'System32')
  return spawn(
    win32.join(dir, 'wsl.exe'),
    [
      '--distribution',
      distribution,
      '--cd',
      '/',
      '--exec',
      linuxPath + '/.venv/bin/python',
      '-I',
      '-S',
      '-B',
      '-u',
      '-c',
      voiceWorker
    ],
    {
      cwd: dir,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { SystemRoot: system, PATH: dir, WSLENV: '' }
    }
  )
}

interface Pending {
  id: string
  accept: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  size: number
  chunks: Buffer[]
}

export class VoicePipe {
  private pending?: Pending
  private closed = false
  private idle?: NodeJS.Timeout

  constructor(
    private readonly process: Process,
    private readonly removed: () => void
  ) {
    const fail = () => this.stop(failed)
    process.once('error', fail)
    process.once('close', fail)
    process.stdin.on('error', fail)
    process.stdout.on('error', fail)
    process.stdout.on('data', (chunk: Buffer) => this.read(chunk))
  }

  private read(chunk: Buffer) {
    const job = this.pending
    if (!job || (job.size += chunk.length) > maxLine) return this.stop(failed)
    job.chunks.push(chunk)
    const end = chunk.indexOf(10)
    if (end < 0) return
    if (end !== chunk.length - 1) return this.stop(failed)
    try {
      const value: unknown = JSON.parse(Buffer.concat(job.chunks, job.size).toString('utf8'))
      if (!value || typeof value !== 'object' || !('id' in value) || value.id !== job.id) {
        return this.stop(failed)
      }
      this.pending = undefined
      this.idle = setTimeout(() => this.stop(), 75_000)
      this.idle.unref()
      job.accept(value)
    } catch {
      this.stop(failed)
    }
  }

  async send(payload: Record<string, unknown>, signal: AbortSignal) {
    if (this.closed || signal.aborted || this.pending) throw new SpeechFault(interrupted)
    clearTimeout(this.idle)
    const abort = () => this.stop()
    signal.addEventListener('abort', abort, { once: true })
    try {
      return await new Promise<Record<string, unknown>>((accept, reject) => {
        const id = randomUUID()
        this.pending = { id, accept, reject, size: 0, chunks: [] }
        try {
          const line = JSON.stringify({ ...payload, id }) + '\n'
          if (Buffer.byteLength(line) >= 1_300_000) return this.stop(failed)
          this.process.stdin.write(line, 'utf8')
        } catch {
          this.stop(failed)
        }
      })
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  stop(message = interrupted) {
    if (this.closed) return
    this.closed = true
    this.removed()
    this.pending?.reject(new SpeechFault(message))
    this.pending = undefined
    clearTimeout(this.idle)
    // Closing the write end first also stops native inference on the Linux side.
    const child = this.process
    child.stdin.end()
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, 1500)
      timer.unref()
      child.once('close', () => clearTimeout(timer))
    }
  }
}

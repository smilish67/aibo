import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { AUDIO_RATE, FRAME_SIZE, MAX_SECONDS, type HearingLanguage } from '../../shared/hearing'
import { HearingFault } from './files'

const maxReply = 512 * 1024
const badAudio = '음성 데이터를 읽을 수 없어요. 마이크 입력을 다시 시도해 주세요.'
const badResult = '음성 인식 결과를 읽을 수 없어요. 선택한 프로그램과 모델을 확인해 주세요.'

export function serverEndpoint(input: string): string {
  const match =
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{0,4})(\/inference|\/v1\/audio\/transcriptions)\/?$/i.exec(
      input
    )
  if (!match || Number(match[2]) > 65535) {
    throw new HearingFault(
      '이 컴퓨터의 HTTP 주소와 포트, /inference 또는 /v1/audio/transcriptions 경로를 입력하세요.'
    )
  }
  return (
    'http://' +
    (match[1] === '[::1]' ? '[::1]' : '127.0.0.1') +
    ':' +
    match[2] +
    match[3].toLowerCase()
  )
}

/** Construct a canonical 16 kHz, signed 16-bit mono WAV. Do not pass arbitrary containers to the decoder. */
export function wav(pcm: Uint8Array): Buffer | null {
  if (
    pcm.byteLength < FRAME_SIZE * 2 * 10 ||
    pcm.byteLength > MAX_SECONDS * AUDIO_RATE * 2 ||
    pcm.byteLength % (FRAME_SIZE * 2) !== 0
  )
    throw new HearingFault(badAudio)
  const bytes = Buffer.from(pcm)
  let nonQuiet = 0
  for (let pos = 0; pos < bytes.length; pos += 2)
    if (Math.abs(bytes.readInt16LE(pos)) > 100) nonQuiet++
  if (nonQuiet < 800) return null
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(bytes.length + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(AUDIO_RATE, 24)
  header.writeUInt32LE(AUDIO_RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(bytes.length, 40)
  return Buffer.concat([header, bytes])
}

export function transcript(value: string): string {
  const text = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  if (text.length > 4096) throw new HearingFault(badResult)
  if (
    !/[\p{L}\p{N}]/u.test(text) ||
    /^(?:\[[^\]]+\]|\([^()]+\)|♪|\s)+$/u.test(text) ||
    /(.{4,32})\1{5}/u.test(text)
  )
    return ''
  return text
}

export async function fromServer(
  endpoint: string,
  model: string,
  language: HearingLanguage,
  audio: Buffer,
  signal: AbortSignal
): Promise<string> {
  const url = serverEndpoint(endpoint)
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(audio)], { type: 'audio/wav' }), 'voice.wav')
  form.set('response_format', 'json')
  if (language !== 'auto' || url.endsWith('/inference')) form.set('language', language)
  if (url.endsWith('/v1/audio/transcriptions')) form.set('model', model)
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      body: form,
      redirect: 'error',
      credentials: 'omit',
      signal
    })
  } catch {
    throw new HearingFault(
      '로컬 음성 인식 서버에 연결하지 못했어요. 실행 상태와 주소를 확인하세요.'
    )
  }
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new HearingFault('음성 인식 서버가 요청을 거절했어요. 경로와 모델 ID를 확인하세요.')
  }
  const reader = response.body.getReader()
  let bytes = 0
  const parts: Uint8Array[] = []
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxReply) throw new HearingFault(badResult)
      parts.push(value)
    }
    const result = z
      .object({ text: z.string() })
      .parse(JSON.parse(Buffer.concat(parts).toString('utf8')))
    return transcript(result.text)
  } catch {
    throw new HearingFault(badResult)
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function launch(
  program: string,
  model: string,
  language: HearingLanguage,
  audio: Buffer,
  signal: AbortSignal,
  cwd: string
): Promise<string> {
  signal.throwIfAborted()
  const threads = Math.max(1, Math.min(4, availableParallelism() - 1))
  const env: NodeJS.ProcessEnv = { OMP_NUM_THREADS: String(threads), LANG: 'C.UTF-8' }
  if (process.platform === 'win32') {
    env.SystemRoot = process.env.SystemRoot
    env.WINDIR = process.env.WINDIR
    if (env.SystemRoot) env.PATH = join(env.SystemRoot, 'System32')
    env.TEMP = cwd
    env.TMP = cwd
  }
  const args = [
    '-m',
    model,
    '-l',
    language,
    '-ng',
    '-np',
    '-nt',
    '-nf',
    '-t',
    String(threads),
    '-f',
    '-',
    '-oj',
    '-of',
    '-'
  ]
  return new Promise<string>((resolve, reject) => {
    const child = spawn(program, args, {
      env,
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const cancel = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    signal.addEventListener('abort', cancel, { once: true })
    const parts: Buffer[] = []
    let bytes = 0
    let failed = false
    child.on('error', () => {
      failed = true
    })
    child.stdin.on('error', () => {
      failed = true
    })
    child.stdout.on('error', () => {
      failed = true
      cancel()
    })
    child.stdout.on('data', (part: Buffer) => {
      bytes += part.length
      if (bytes > maxReply) {
        failed = true
        cancel()
      } else parts.push(part)
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', cancel)
      if (code !== 0 || failed || signal.aborted) {
        reject(
          new HearingFault(
            '음성 인식기를 실행하지 못했어요. 실행 파일과 모델을 확인하세요. Windows에서는 Visual C++ x64 런타임이 필요할 수 있어요.'
          )
        )
        return
      }
      try {
        const doc = z
          .object({ transcription: z.array(z.object({ text: z.string() })).max(1000) })
          .parse(JSON.parse(Buffer.concat(parts).toString('utf8')))
        resolve(transcript(doc.transcription.map((part) => part.text).join(' ')))
      } catch {
        reject(new HearingFault(badResult))
      }
    })
    child.stdin.end(audio)
  })
}

export async function fromCli(
  program: string,
  model: string,
  language: HearingLanguage,
  audio: Buffer,
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  // Recent whisper-cli accepts audio and emits JSON via pipes. A private cwd also isolates older builds.
  const cwd = await mkdtemp(join(tmpdir(), 'aibo-whisper-'))
  try {
    return await launch(program, model, language, audio, signal, cwd)
  } finally {
    await rm(cwd, { force: true, recursive: true, maxRetries: 2 }).catch(() => {})
  }
}

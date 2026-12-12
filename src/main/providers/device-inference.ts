import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelMessage } from '../../shared/providers'
import { active, cancelled, ProviderFault, type Reply } from './reply'

const prefix = '<|im_start|>'
const end = '<|im_end|>'
const assistant = prefix + 'assistant\n<think>\n\n</think>\n\n'
const maxPromptBytes = 7100
const malformed = '이 PC의 모델이 응답을 끝맺지 못했어요. 요청을 짧게 나눠 주세요.'

function frame(message: ModelMessage): string {
  const text = message.content
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replaceAll('<|', '‹|')
    .replace(/<(\/?think)>/gi, '‹$1›')
  return prefix + message.role + '\n' + text + end + '\n'
}

/** Qwen ChatML, sent through one stdin line. The static template emits data without evaluating it. */
export function devicePrompt(messages: ModelMessage[]): string {
  if (!messages.length || messages.at(-1)?.role !== 'user')
    throw new ProviderFault('마지막 요청을 확인하세요.')
  const instructions = messages
    .filter((m) => m.role === 'system')
    .map(frame)
    .join('')
  const history = messages.filter((m) => m.role !== 'system')
  const last = frame(history.pop()!)
  // A byte-level tokenizer cannot need more tokens than input bytes. Leave room for a reply.
  let space = maxPromptBytes - Buffer.byteLength(instructions + last + assistant)
  if (space < 0)
    throw new ProviderFault(
      '이 PC의 소형 모델에 보낼 내용이 길어요. 질문, 첨부 내용이나 캐릭터의 기억을 줄여 주세요.'
    )
  let prior = ''
  for (let i = history.length - 1; i >= 0;) {
    let entry = frame(history[i])
    if (history[i].role === 'assistant') {
      if (i === 0 || history[i - 1].role !== 'user') break
      entry = frame(history[--i]) + entry
    }
    i--
    space -= Buffer.byteLength(entry)
    if (space < 0) break
    prior = entry + prior
  }
  return (
    (instructions + prior + last + assistant).replaceAll('\\', '\\\\').replaceAll('\n', '\\n') +
    '\n'
  )
}

const controls = [end, '<|endoftext|>', prefix, '<think>', '</think>']
/** Strip only the pinned CLI's framing, including control tokens split across reads. */
export class DeviceOutput {
  private started = false
  private hidden = false
  private ended = false
  private pending = ''
  private bytes = 0
  constructor(private readonly reply: Reply) {}

  feed(text: string): void {
    this.bytes += Buffer.byteLength(text)
    if (this.bytes > 64 * 1024) throw new ProviderFault(malformed)
    this.pending += text.replaceAll('\r', '')
    if (!this.started) {
      if (this.pending.length < 3) return
      if (!this.pending.startsWith('\n> '))
        throw new ProviderFault('모델 실행 파일의 출력 형식을 확인하세요.')
      this.pending = this.pending.slice(3)
      this.started = true
    }
    while (this.pending && !this.ended) {
      const offset = this.pending.indexOf('<')
      if (offset !== 0) {
        const count = offset === -1 ? this.pending.length : offset
        if (!this.hidden) this.reply.append(this.pending.slice(0, count))
        this.pending = this.pending.slice(count)
        continue
      }
      const tag = controls.find((t) => this.pending.startsWith(t))
      if (!tag) {
        if (controls.some((t) => t.startsWith(this.pending))) return
        if (!this.hidden) this.reply.append('<')
        this.pending = this.pending.slice(1)
        continue
      }
      this.pending = this.pending.slice(tag.length)
      if (tag === '<think>') this.hidden = true
      else if (tag === '</think>') this.hidden = false
      else if (tag === prefix || this.hidden) throw new ProviderFault(malformed)
      else this.ended = true
    }
  }

  finish(): void {
    if (!this.ended || this.pending.trim() !== '[end of text]') throw new ProviderFault(malformed)
  }
}

export interface DevicePaths {
  program: string
  model: string
}

function execute(
  files: DevicePaths,
  cwd: string,
  input: string,
  signal: AbortSignal,
  reply: Reply
): Promise<void> {
  active(signal)
  const threads = String(Math.max(1, Math.min(4, availableParallelism() - 1)))
  const env: NodeJS.ProcessEnv = {
    HOME: cwd,
    USERPROFILE: cwd,
    TMP: cwd,
    TEMP: cwd,
    TMPDIR: cwd,
    LANG: 'C.UTF-8',
    LLAMA_CACHE: cwd,
    HF_HOME: cwd,
    HF_HUB_OFFLINE: '1',
    OMP_NUM_THREADS: threads
  }
  if (process.platform === 'win32') {
    env.SystemRoot = process.env.SystemRoot
    env.WINDIR = process.env.WINDIR
    if (env.SystemRoot) env.PATH = join(env.SystemRoot, 'System32')
  }
  const args = [
    '-m',
    files.model,
    '-ngl',
    '0',
    '-t',
    threads,
    '-tb',
    threads,
    '-c',
    '8192',
    '-n',
    '8128',
    '--simple-io',
    '--single-turn',
    '--offline',
    '--no-warmup',
    '--jinja',
    '--reasoning',
    'off',
    '--no-display-prompt',
    '--color',
    'off',
    '--no-perf',
    '--temp',
    '0.35',
    '-cnv',
    '--escape',
    '--chat-template',
    '{{ messages[-1].content }}',
    '--special',
    '--no-context-shift'
  ]
  return new Promise<void>((resolve, reject) => {
    const child = spawn(files.program, args, {
      cwd,
      env,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const output = new DeviceOutput(reply)
    const failed = new ProviderFault(
      '이 PC에서 모델을 실행하지 못했어요. 여유 메모리와 Windows Visual C++ x64 런타임을 확인하세요.'
    )
    let failure: Error | undefined
    const stop = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop, { once: true })
    child.on('error', () => {
      failure = failed
    })
    child.stdin.on('error', () => {
      failure = failed
      stop()
    })
    child.stdout.on('error', () => {
      failure = failed
      stop()
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (text: string) => {
      if (failure || signal.aborted) return
      try {
        output.feed(text)
      } catch (error) {
        failure = error instanceof ProviderFault ? error : failed
        stop()
      }
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) {
        reject(cancelled())
        return
      }
      if (code !== 0 || failure) {
        reject(failure ?? failed)
        return
      }
      try {
        output.finish()
        resolve()
      } catch (error) {
        reject(error)
      }
    })
    child.stdin.end(input, 'utf8')
  })
}

export async function runOnDevice(
  files: DevicePaths,
  messages: ModelMessage[],
  signal: AbortSignal,
  reply: Reply
): Promise<void> {
  active(signal)
  const input = devicePrompt(messages)
  const cwd = await mkdtemp(join(tmpdir(), 'aibo-qwen-'))
  try {
    await execute(files, cwd, input, signal, reply)
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 2 }).catch(() => {})
  }
}

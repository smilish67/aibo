import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentChoice, type BrainChoice } from '@aibo/protocol'
import { cleanEnv, launch, run, type Launch } from './host.ts'

export const defaultModel = 'gemini-4-neon-high'
export type ModelItem = { id: string; name: string }
export async function catalog(host: string, signal?: AbortSignal): Promise<ModelItem[]> {
  const raw = await run(await launch(host, 'agy', ['models'], tmpdir()), 22000, signal)
  const choices = new Map<string, string>()
  for (const line of raw.split(/\r?\n/)) {
    const fields = line.split('\t')
    if (fields.length !== 2) continue
    const [key, name] = fields.map((value) => value.trim())
    if (name && AgentChoice.shape.model.safeParse(key).success) choices.set(key, name.slice(0, 128))
  }
  return [...choices].map(([id, name]) => ({ id, name }))
}

export type ConnectionState =
  'ready' | 'unavailable' | 'missing_tool' | 'unsupported_model' | 'login_required' | 'timeout'

class BrainError extends Error {
  constructor(readonly status: Exclude<ConnectionState, 'ready'>) {
    super('agent_unavailable')
  }
}

// The companion uses one answer-only ACP exchange per turn in an empty folder.
// Never grant tool, file, permission or terminal requests. Agent terminals are
// a separate interactive surface whose launch is explicitly requested.
async function acp(cmd: Launch, model: string, input: string | null, cwd: string, signal: AbortSignal) {
  return new Promise<string>((complete, reject) => {
    const child = spawn(cmd.file, cmd.args, {
      cwd: cmd.cwd,
      windowsHide: true,
      env: cleanEnv(),
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    let sessionId = '',
      answer = '',
      total = 0,
      settled = false,
      pending = 0
    function end(ok = false, error: Exclude<ConnectionState, 'ready'> = 'unavailable') {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      lines.close()
      child.stdin.end()
      const killer = setTimeout(() => child.kill(), 1500)
      killer.unref()
      child.once('exit', () => clearTimeout(killer))
      if (ok && (input === null || answer.trim())) complete(answer.trim().slice(0, 16000))
      else reject(new BrainError(error))
    }
    const abort = () => end()
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', abort)
    child.stdin.once('error', abort)
    child.once('close', abort)
    child.stdout.on('data', (b: Buffer) => {
      total += b.length
      if (total > 4 * 1024 * 1024) end()
    })
    function write(data: object) {
      if (!settled) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
    }
    function request(id: number, method: string, params: object) {
      pending = id
      write({ id, method, params })
    }
    const openSession = () => request(2, 'session/new', { cwd, mcpServers: [] })
    lines.on('line', (line) => {
      if (settled) return
      try {
        const { id, method, result, error, params } = JSON.parse(line)
        if (method) {
          if (id !== undefined) {
            if (method === 'session/request_permission')
              write({ id, result: { outcome: { outcome: 'cancelled' } } })
            else write({ id, error: { code: -32601, message: 'Capability unavailable' } })
            return
          }
          if (pending === 5 && method === 'session/update' && params?.sessionId === sessionId) {
            const u = params.update
            if (
              u.sessionUpdate === 'agent_message_chunk' &&
              u.content?.type === 'text' &&
              typeof u.content.text === 'string'
            ) {
              answer += u.content.text
              if (answer.length > 64000) end()
            }
          }
          return
        }
        // Only advance the handshake for the reply we actually requested.
        // A diagnostic must never reach session/prompt, even on a stray reply.
        if (id !== pending) return end()
        if (error) return end(false, error.code === -32000 ? 'login_required' : 'unavailable')
        if (!result || typeof result !== 'object') return end()
        if (id === 1) {
          if (result.protocolVersion !== 1) return end()
          if (result.agentCapabilities?.auth?.status) request(6, 'auth/status', {})
          else openSession()
        } else if (id === 6) {
          if (result.state === 'unauthenticated') return end(false, 'login_required')
          openSession()
        } else if (id === 2) {
          sessionId = result.sessionId
          const available = result.models?.availableModels
          if (typeof sessionId !== 'string' || !sessionId || !Array.isArray(available)) return end()
          if (!available.some((m) => m?.modelId === model)) return end(false, 'unsupported_model')
          request(3, 'session/set_model', { sessionId, modelId: model })
        } else if (id === 3) request(4, 'session/set_mode', { sessionId, modeId: 'plan' })
        else if (id === 4) {
          if (input === null) return end(true)
          request(5, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: input }] })
        } else if (id === 5) end(result.stopReason === 'end_turn')
      } catch {
        end()
      }
    })
    if (signal.aborted) return end()
    request(1, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'Aibo', version: '1' }
    })
  })
}
async function codex(cmd: Launch, input: string, signal: AbortSignal) {
  return new Promise<string>((accept, reject) => {
    const child = spawn(cmd.file, cmd.args, {
      cwd: cmd.cwd,
      env: cleanEnv(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      signal
    })
    let bytes = 0,
      answer = ''
    child.once('error', reject)
    child.stdin.on('error', reject)
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 4 * 1024 * 1024) child.kill()
    })
    createInterface({ input: child.stdout }).on('line', (s) => {
      try {
        const event = JSON.parse(s)
        if (
          event.type === 'item.completed' &&
          event.item?.type === 'agent_message' &&
          typeof event.item.text === 'string'
        )
          answer = event.item.text.trim().slice(0, 16000)
      } catch {
        /* CLI notices are never part of an answer. */
      }
    })
    child.once('close', (code) =>
      code === 0 && answer ? accept(answer) : reject(new Error('agent_unavailable'))
    )
    child.stdin.end(input)
  })
}

async function withDirectory<T>(task: (dir: string) => Promise<T>) {
  const cwd = await mkdtemp(join(tmpdir(), 'aibo-brain-'))
  try {
    return await task(cwd)
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

async function agy(
  host: string,
  model: string | undefined,
  input: string | null,
  cwd: string,
  signal: AbortSignal
) {
  const cmd = await launch(
    host,
    'agy',
    ['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry'],
    cwd
  )
  const dir =
    host === 'local'
      ? cwd
      : await run({ ...cmd, args: [...cmd.args.slice(0, 5), '/bin/pwd'] }, 10000, signal)
  signal.throwIfAborted()
  return acp(cmd, model ?? defaultModel, input, dir, signal)
}

// Login status has no model or prompt arguments. Discard all account information.
function codexLogin(cmd: Launch, signal: AbortSignal) {
  return new Promise<ConnectionState>((resolve) => {
    const child = spawn(cmd.file, cmd.args, {
      cwd: cmd.cwd,
      env: cleanEnv(),
      windowsHide: true,
      signal,
      stdio: ['ignore', 'ignore', 'pipe']
    })
    let tail = ''
    child.stderr.setEncoding('utf8').on('data', (s: string) => {
      tail = (tail + s).slice(-512)
    })
    child.once('error', () => resolve('unavailable'))
    child.once('close', (code) =>
      resolve(
        code === 0
          ? 'ready'
          : code === 1 && /^not logged in\s*$/im.test(tail)
            ? 'login_required'
            : 'unavailable'
      )
    )
  })
}

export async function checkBrain(brain: BrainChoice, signal: AbortSignal): Promise<ConnectionState> {
  const deadline = AbortSignal.timeout(25000)
  const abort = AbortSignal.any([signal, deadline])
  try {
    const status = await withDirectory<ConnectionState>(async (cwd) => {
      abort.throwIfAborted()
      if (brain.agent === 'agy') {
        await agy(brain.host, brain.model, null, cwd, abort)
        return 'ready'
      }
      if (brain.agent !== 'codex') return 'missing_tool'
      const cmd = await launch(brain.host, 'codex', ['login', 'status'], cwd)
      abort.throwIfAborted()
      return codexLogin(cmd, abort)
    })
    abort.throwIfAborted()
    return status
  } catch (error) {
    if (deadline.aborted || (error instanceof Error && error.message === 'timed_out')) return 'timeout'
    if (error instanceof BrainError) return error.status
    if ((error as { code?: string })?.code === 'missing_tool') return 'missing_tool'
    return 'unavailable'
  }
}

export async function askBrain(host: string, brain: AgentChoice, input: string, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(90000)
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline
  return withDirectory(async (cwd) => {
    abort.throwIfAborted()
    if (brain.agent === 'agy') return agy(host, brain.model, input, cwd, abort)
    if (brain.agent === 'codex') {
      const args = [
        'exec',
        '--ephemeral',
        '--ignore-user-config',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--json',
        ...(brain.model ? ['--model', brain.model] : []),
        '-'
      ]
      return await codex(await launch(host, 'codex', args, cwd), input, abort)
    }
    throw new Error('unsupported_agent')
  })
}

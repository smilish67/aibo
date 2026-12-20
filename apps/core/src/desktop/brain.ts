import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentChoice } from '@aibo/protocol'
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

// The companion uses one answer-only ACP exchange per turn in an empty folder.
// Never grant tool, file, permission or terminal requests. Agent terminals are
// a separate interactive surface whose launch is explicitly requested.
async function acp(cmd: Launch, model: string, input: string, cwd: string, signal: AbortSignal) {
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
      settled = false
    function end(ok = false) {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      lines.close()
      child.stdin.end()
      const killer = setTimeout(() => child.kill(), 1500)
      killer.unref()
      child.once('exit', () => clearTimeout(killer))
      if (ok && answer.trim()) complete(answer.trim().slice(0, 16000))
      else reject(new Error('agent_unavailable'))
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
      write({ id, method, params })
    }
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
          if (method === 'session/update' && params?.sessionId === sessionId) {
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
        if (error) return end()
        if (id === 1) request(2, 'session/new', { cwd, mcpServers: [] })
        else if (id === 2) {
          sessionId = result.sessionId
          if (
            !sessionId ||
            !result.models?.availableModels?.some(
              (m: ModelItem & { modelId: string }) => m.modelId === model
            )
          )
            return end()
          request(3, 'session/set_model', { sessionId, modelId: model })
        } else if (id === 3) request(4, 'session/set_mode', { sessionId, modeId: 'plan' })
        else if (id === 4)
          request(5, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: input }] })
        else if (id === 5) end(result.stopReason === 'end_turn')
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

export async function askBrain(host: string, brain: AgentChoice, input: string, signal?: AbortSignal) {
  const cwd = await mkdtemp(join(tmpdir(), 'aibo-brain-'))
  const deadline = AbortSignal.timeout(90000)
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline
  try {
    abort.throwIfAborted()
    if (brain.agent === 'agy') {
      const cmd = await launch(
        host,
        'agy',
        ['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry'],
        cwd
      )
      const dir =
        host === 'local' ? cwd : await run({ ...cmd, args: [...cmd.args.slice(0, 5), '/bin/pwd'] })
      return await acp(cmd, brain.model ?? defaultModel, input, dir, abort)
    }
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
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

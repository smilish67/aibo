import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { AgentChoice } from '@aibo/protocol'
import { cleanEnv, launch, run, type Launch } from './host.ts'

// WSL starts wsl.exe in the Windows home. Ask the same distribution and --cd
// target for the Linux path before giving the folder to ACP.
export async function agentCwd(host: string, cmd: Launch, signal: AbortSignal) {
  if (host === 'local') return cmd.cwd
  const cwd = await run({ ...cmd, args: [...cmd.args.slice(0, 5), '/bin/pwd'] }, 10000, signal)
  if (!cwd.startsWith('/') || cwd.includes('\n')) throw Error('agent_unavailable')
  return cwd
}

export type AgentStep = {
  id: string
  kind: string
  title: string
  name: string
  args: Record<string, unknown>
  /** Files this step wrote, as reported by the agent. */
  changes: { path: string; before: string; after: string }[]
  done: boolean
  failed?: boolean
}
export type AgentPermission = {
  title: string
  kind: string
  command?: string
  /** A tool of a server that was connected to the agent, such as the ones this app lends it. */
  tool?: { server: string; name: string }
}
/** What one turn cost, as far as the agent says. */
export type AgentUsage = Partial<
  Record<'inputTokens' | 'outputTokens' | 'cachedReadTokens' | 'thoughtTokens' | 'totalTokens', number>
>
/** A picture or a page that is looked at as it is. */
export type AgentFile = { name: string; type: string; data: Buffer }
export type AgentEvents = {
  text: (chunk: string) => void
  step: (step: AgentStep) => void
  /** Whether it may. What cannot be undone is the user's own decision. */
  permission: (request: AgentPermission) => Promise<boolean>
}
type Options = {
  host: string
  model: string
  /** The working folder of the project the user has open. */
  folder: string
  /** A folder of our own that makes this one session ask before each command. */
  guard: string
  /** Without these the session has only the tools of the agent itself. */
  tools?: { url: string; token: string }
  instructions: string
}
/** Tools of a connected server go by a name of their own, such as mcp_aibo_find, or all through one
 * that says which. A server whose name was taken already has a mark behind it. */
function borrowed(name: unknown, args: any) {
  const { ServerName, ToolName } = args ?? {}
  const [, near, own] = /^mcp_(aibo(?:_[0-9a-f]{8})?|[^_]+)_(.+)$/.exec(String(name ?? '')) ?? []
  const [server, tool] = near ? [near, own] : [ServerName, ToolName]
  if (typeof server !== 'string' || typeof tool !== 'string') return
  return { server: server.replace(/^aibo_[0-9a-f]{8}$/, 'aibo'), name: tool }
}

type Turn = {
  events: AgentEvents
  resolve: (reason: 'done' | 'cancelled') => void
  reject: (error: Error) => void
  running: Set<string>
  asked: Set<string>
}

const quiet = 180_000
const working = 20 * 60_000
const idle = 30 * 60_000

// One conversation, one process, one folder. The process stays open between
// turns, so the agent keeps what it saw and answers without starting again.
export function createAgentSession({ host, model, folder, guard, tools, instructions }: Options) {
  const lifetime = new AbortController()
  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  let turn: Turn | undefined
  let timer: NodeJS.Timeout | undefined
  let write: (data: object) => void = () => {}
  let sessionId = ''
  let sees: { image?: boolean; embeddedContext?: boolean } = {}
  let sequence = 0
  let asking = 0
  let usage: AgentUsage | undefined

  function stop(error: Error) {
    if (lifetime.signal.aborted) return
    clearTimeout(timer)
    lifetime.abort()
    for (const { reject } of waiting.values()) reject(error)
    waiting.clear()
    turn?.reject(error)
    turn = undefined
  }
  const fail = () => stop(Error('agent_unavailable'))
  const close = () => stop(Error('agent_closed'))

  // A long build is silent for minutes, a dead connection is silent forever.
  // Nothing expires while the user is deciding.
  function watch() {
    clearTimeout(timer)
    if (lifetime.signal.aborted || asking) return
    const limit = !turn ? idle : turn.running.size ? working : quiet
    timer = setTimeout(() => (turn ? stop(Error('agent_timeout')) : close()), limit)
    timer.unref()
  }

  function request<T>(method: string, params: object) {
    return new Promise<T>((resolve, reject) => {
      if (lifetime.signal.aborted) return reject(Error('agent_closed'))
      waiting.set(++sequence, { resolve, reject })
      write({ id: sequence, method, params })
    })
  }

  async function permission(id: string | number, params: any) {
    const options: { optionId: string; kind: string }[] = Array.isArray(params?.options)
      ? params.options
      : []
    const pick = (kind: string) => options.find((o) => o?.kind === kind)?.optionId
    const step = params?.toolCall
    const command = step?.args?.CommandLine
    const tool = borrowed(step?.name, step?.args)
    let allowed = false
    if (turn) {
      turn.asked.add(String(step?.toolCallId ?? ''))
      asking++
      watch()
      allowed = await turn.events
        .permission({
          title: String(step?.title ?? '').slice(0, 4000),
          kind: String(step?.kind ?? 'other'),
          ...(typeof command === 'string' ? { command } : {}),
          ...(tool ? { tool } : {})
        })
        .catch(() => false)
      asking--
      watch()
    }
    const optionId = pick(allowed ? 'allow_once' : 'reject_once')
    if (!lifetime.signal.aborted)
      write({
        id,
        result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
      })
  }

  function receive(line: string) {
    if (lifetime.signal.aborted) return
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message?.jsonrpc !== '2.0') return
    watch()
    const { id, method, params } = message
    if (method !== undefined) {
      if (id !== undefined) {
        if (method === 'session/request_permission') void permission(id, params)
        else write({ id, error: { code: -32601, message: 'Capability unavailable' } })
        return
      }
      if (method !== 'session/update' || !turn || params?.sessionId !== sessionId) return
      const update = params.update
      switch (update?.sessionUpdate) {
        case 'agent_message_chunk':
          if (update.content?.type === 'text' && typeof update.content.text === 'string')
            turn.events.text(update.content.text)
          return
        case 'tool_call':
        case 'tool_call_update': {
          const step = String(update.toolCallId ?? '')
          if (!step) return
          const done = update.status === 'completed' || update.status === 'failed'
          if (done) turn.running.delete(step)
          else turn.running.add(step)
          watch()
          // The gate lives in the agent's own process. If it ever stops asking,
          // do not let a second command through unnoticed.
          if (update.name === 'run_command' && update.status === 'completed' && !turn.asked.has(step))
            return stop(Error('agent_unguarded'))
          turn.events.step({
            id: step,
            kind: String(update.kind ?? 'other'),
            title: String(update.title ?? ''),
            name: String(update.name ?? ''),
            args: update.args && typeof update.args === 'object' ? update.args : {},
            changes: (Array.isArray(update.content) ? update.content : []).flatMap((c: any) =>
              c?.type === 'diff' && typeof c.path === 'string'
                ? [{ path: c.path, before: String(c.oldText ?? ''), after: String(c.newText ?? '') }]
                : []
            ),
            done,
            ...(update.status === 'failed' ? { failed: true } : {})
          })
        }
      }
      return
    }
    const pending = waiting.get(id)
    if (!pending) return
    waiting.delete(id)
    if (message.error || !message.result || typeof message.result !== 'object')
      pending.reject(Error('agent_rejected'))
    else pending.resolve(message.result)
  }

  async function open() {
    const { signal } = lifetime
    const cmd = await launch(
      host,
      'agy',
      [
        'acp',
        '--stdio',
        '--include-default-customizations=false',
        '--disable-telemetry',
        '--add-dir',
        guard
      ],
      folder
    )
    const cwd = await agentCwd(host, cmd, signal)
    signal.throwIfAborted()
    const child = spawn(cmd.file, cmd.args, {
      cwd: cmd.cwd,
      env: cleanEnv(),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    child.once('close', fail)
    child.once('error', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('error', fail)
    lines.on('line', receive)
    signal.addEventListener(
      'abort',
      () => {
        lines.close()
        child.stdin.destroy()
        child.stdout.destroy()
        child.kill('SIGKILL')
      },
      { once: true }
    )
    write = (data) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
    }
    const starting = setTimeout(() => stop(Error('agent_timeout')), 45_000).unref()
    try {
      const hello = await request<any>('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'Aibo', version: '1' }
      })
      if (hello.protocolVersion !== 1) throw Error('agent_unavailable')
      sees = hello.agentCapabilities?.promptCapabilities ?? {}
      if (hello.agentCapabilities?.auth?.status) {
        const { state } = await request<any>('auth/status', {})
        if (state === 'unauthenticated') throw Error('login_required')
      }
      const session = await request<any>('session/new', {
        cwd,
        mcpServers: tools
          ? [
              {
                type: 'http',
                name: 'aibo',
                url: tools.url,
                headers: [{ name: 'authorization', value: 'Bearer ' + tools.token }]
              }
            ]
          : [],
        _meta: { antigravity: { systemPrompt: { append: instructions } } }
      })
      if (typeof session.sessionId !== 'string' || !session.sessionId) throw Error('agent_unavailable')
      sessionId = session.sessionId
      if (!session.models?.availableModels?.some((m: any) => m?.modelId === model))
        throw Error('unsupported_model')
      await request('session/set_model', { sessionId, modelId: model })
      await request('session/set_mode', { sessionId, modeId: 'auto' })
    } finally {
      clearTimeout(starting)
    }
  }

  let opening: Promise<void> | undefined
  /** Starting early hides the few seconds a process needs before its first word. */
  function ready() {
    if (lifetime.signal.aborted) return Promise.reject(Error('agent_closed'))
    opening ??= (async () => {
      if (!AgentChoice.shape.model.safeParse(model).success || !model) throw Error('unsupported_model')
      await open()
      watch()
    })().catch((error) => {
      stop(error instanceof Error ? error : Error('agent_unavailable'))
      throw error
    })
    return opening
  }

  function content({ name, type, data }: AgentFile) {
    const image = type.startsWith('image/')
    const bytes = data.toString('base64')
    if (!(image ? sees.image : sees.embeddedContext))
      return { type: 'text', text: `(material that can't be seen: ${name})` }
    return image
      ? { type: 'image', mimeType: type, data: bytes }
      : {
          type: 'resource',
          resource: { uri: 'file:///' + encodeURIComponent(name), mimeType: type, blob: bytes }
        }
  }

  async function prompt(input: string, events: AgentEvents, files: AgentFile[] = []) {
    if (turn) throw Error('agent_busy')
    if (Buffer.byteLength(input) > 256 * 1024) throw Error('input_too_large')
    const result = new Promise<'done' | 'cancelled'>((resolve, reject) => {
      turn = { events, resolve, reject, running: new Set(), asked: new Set() }
    })
    const current = turn!
    void ready()
      .then(() => {
        if (turn !== current) return
        watch()
        return request<any>('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: input }, ...files.map(content)]
        })
      })
      .then(
        (value) => {
          if (turn !== current) return
          turn = undefined
          watch()
          if (value?.usage && typeof value.usage === 'object') usage = value.usage
          const reason = value?.stopReason
          if (reason === 'cancelled') current.resolve('cancelled')
          else if (reason === 'refusal') current.reject(Error('agent_refused'))
          else current.resolve('done')
        },
        (error) => {
          if (turn !== current) return
          turn = undefined
          current.reject(error)
        }
      )
    return result
  }

  /** The user spoke again. Stop talking, but remember everything so far. */
  function interrupt() {
    if (!turn) return
    if (!sessionId) {
      const { resolve } = turn
      turn = undefined
      return resolve('cancelled')
    }
    const current = turn
    write({ method: 'session/cancel', params: { sessionId } })
    setTimeout(() => {
      if (turn === current) fail()
    }, 8000).unref()
  }

  return {
    ready,
    prompt,
    interrupt,
    close,
    get usage() {
      return usage
    },
    get busy() {
      return !!turn
    },
    get closed() {
      return lifetime.signal.aborted
    }
  }
}
export type AgentSession = ReturnType<typeof createAgentSession>

import { language, named, tr } from '@aibo/words'
import { gateFolder } from './gate.ts'
import { launch } from '../desktop/host.ts'
import { addresses, agentCwd, difference, speaker, type Speaker } from './lines.ts'
import {
  UsageLimit,
  type AgentFile,
  type AgentOptions,
  type AgentStep,
  type Connection,
  type Link,
  type Own,
  type Way
} from './way.ts'

// Antigravity's command line speaks the Agent Client Protocol. What it does beyond the protocol, or
// in a way of its own, is dealt with here and nowhere else.

/** Tools of a connected server go by a name of their own, such as mcp_aibo_find, or all through one
 * that says which. A server whose name was taken already has a mark behind it. */
function borrowed(name: unknown, args: any) {
  const { ServerName, ToolName } = args ?? {}
  const [, near, own] = /^mcp_(aibo(?:_[0-9a-f]{8})?|[^_]+)_(.+)$/.exec(String(name ?? '')) ?? []
  const [server, tool] = near ? [near, own] : [ServerName, ToolName]
  if (typeof server !== 'string' || typeof tool !== 'string') return
  return { server: server.replace(/^aibo_[0-9a-f]{8}$/, 'aibo'), name: tool }
}

/** Where an answer would stand, it says in a line of its own that its service will not go on. That is
 * nothing Aibo said, and nothing anybody should hear as if it were. */
export function troubleIn(text: string) {
  const [, said] = /^\s*⚠ ([^\n]+)\s*$/.exec(text) ?? []
  if (!said) return
  if (!/\b(?:quota|limit)\b/i.test(said)) return Error('agent_unavailable', { cause: said })
  const [, ...left] = /resets? in (?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i.exec(said) ?? []
  const [d, h, m, s] = left.map((n) => Number(n ?? 0))
  const wait = left.length ? ((d * 24 + h) * 60 + m) * 60 + s : 0
  return new UsageLimit(wait ? new Date(Date.now() + wait * 1000) : undefined)
}

/** Its program wraps up what the person says: the words end with the first of these marks, and the time
 * stands behind the second. Now and then a model writes on past its answer as if it were the program.
 * What comes from there on is meant for nobody, up to its next step. */
const wrapped = '</USER_REQUEST>\n<ADDITIONAL_METADATA>'
function itsWords(pass: (text: string) => void) {
  /** What may still become the marks. */
  let held = ''
  let past = false
  return {
    hear(text: string) {
      if (past) return
      held += text
      const at = held.indexOf(wrapped)
      past = at >= 0
      let sure = past ? at : Math.max(0, held.length - wrapped.length + 1)
      while (!past && !wrapped.startsWith(held.slice(sure))) sure++
      const said = held.slice(0, sure)
      held = past ? '' : held.slice(sure)
      if (said) pass(said)
    },
    end() {
      if (held) pass(held)
      held = ''
      past = false
    }
  }
}

const kinds: Record<string, AgentStep['kind']> = {
  search: 'search',
  fetch: 'page',
  edit: 'edit',
  execute: 'run',
  read: 'read'
}
/** Its own notebook lies there. What it writes down for itself is no step of the work. */
const notebook = (path: string) => /[/\\]\.gemini[/\\]/.test(path)

function stepOf(update: any): AgentStep | undefined {
  const id = String(update.toolCallId ?? '')
  if (!id) return
  const args = update.args && typeof update.args === 'object' ? update.args : {}
  const text = (...keys: string[]) =>
    keys.map((key) => args[key]).find((value): value is string => typeof value === 'string' && !!value)
  const path = text('Path', 'AbsolutePath', 'TargetFile', 'DirectoryPath', 'SearchPath')
  const url = text('Url', 'url')
  const name = String(update.name ?? '')
  const kind =
    /^aibo\b|^mcp|mcp_/i.test(name) || text('ServerName')
      ? 'tool'
      : url && update.kind !== 'search'
        ? 'page'
        : (kinds[update.kind] ?? 'other')
  const command = text('CommandLine')
  return {
    id,
    kind: (path && notebook(path)) || update.kind === 'think' ? 'tool' : kind,
    // The hook in the folder of ours watches this one tool. One that was refused has failed.
    ...(name === 'run_command' && update.status === 'completed' ? { ran: true } : {}),
    label: text('toolSummary') ?? String(update.title ?? ''),
    ...(kind === 'search' ? { query: text('query', 'Query') ?? '' } : {}),
    ...(url ? { url } : {}),
    ...(path ? { path } : {}),
    ...(command ? { command } : {}),
    pages: kind === 'edit' ? [] : addresses(JSON.stringify(args).replace(/\\["nrt]/g, ' ')),
    changes: (Array.isArray(update.content) ? update.content : []).flatMap((c: any) =>
      c?.type === 'diff' && typeof c.path === 'string' && !notebook(c.path)
        ? [{ path: c.path, ...difference(String(c.oldText ?? ''), String(c.newText ?? '')) }]
        : []
    ),
    done: update.status === 'completed' || update.status === 'failed',
    ...(update.status === 'failed' ? { failed: true } : {})
  }
}

/** What a conversation has of its own: the server through which the app lends its tools, and rules. A
 * copy of another one takes them in the place of those it was copied with. */
const equipped = ({ tools, instructions }: Own) => ({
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
  ...(instructions ? { _meta: { antigravity: { systemPrompt: { append: instructions } } } } : {})
})

type Member = { sessionId: string; link: Link; hear: (update: any) => void }

/** One program carries several conversations. Each is told only what is its own, and the program lives
 * as long as one of them does. */
function program() {
  const over = new AbortController()
  const members = new Set<Member>()
  let peer: Speaker
  /** What the program says about itself when it starts, for every conversation on it. */
  const facts: { cwd?: string; sees?: { image?: boolean; embeddedContext?: boolean } } = {}

  async function permission(member: Member | undefined, id: string | number, params: any) {
    const options: { optionId: string; kind: string }[] = Array.isArray(params?.options)
      ? params.options
      : []
    const step = params?.toolCall
    const { CommandLine: command, Cwd: at } = step?.args ?? {}
    const tool = borrowed(step?.name, step?.args)
    const allowed = await member?.link.permission(String(step?.toolCallId ?? ''), {
      title: String(step?.title ?? '').slice(0, 4000),
      ...(step?.kind === 'execute' ? { runs: true } : {}),
      ...(typeof command === 'string' ? { command } : {}),
      ...(typeof at === 'string' ? { at } : {}),
      ...(tool ? { tool } : {})
    })
    const kind = allowed ? 'allow_once' : 'reject_once'
    const optionId = options.find((o) => o?.kind === kind)?.optionId
    peer.write({
      id,
      result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
    })
  }

  /** The conversation is let go of, while the program goes on for the others. */
  function discard(sessionId: string) {
    if (!sessionId) return
    peer.write({ method: 'session/cancel', params: { sessionId } })
    peer.request('session/close', { sessionId }).catch(() => {
      /* the program is gone, and the conversation with it */
    })
  }

  return {
    facts,
    signal: over.signal,
    discard,
    request: <T = any>(method: string, params: object) => peer.request<T>(method, params),
    write: (message: object) => peer.write(message),
    join(member: Member) {
      members.add(member)
      member.link.signal.addEventListener(
        'abort',
        () => {
          members.delete(member)
          if (members.size) discard(member.sessionId)
          else over.abort(member.link.signal.reason)
        },
        { once: true }
      )
    },
    start(cmd: Parameters<typeof speaker>[0]) {
      const link = {
        signal: over.signal,
        stop: (error: Error) => [...members].forEach((member) => member.link.stop(error)),
        // What it says is a sign of life only for the conversation it is about.
        alive() {}
      }
      peer = speaker(
        cmd,
        link,
        ({ id, method, params }) => {
          const all = [...members]
          const member = all.find(({ sessionId }) => sessionId && sessionId === params?.sessionId)
          // A helper the program starts by itself may go by a name nobody here knows. It lives for one
          // of them, and with a single one it is clear whom to ask.
          for (const { link } of member ? [member] : all) link.alive()
          if (id !== undefined) {
            if (method === 'session/request_permission')
              void permission(member ?? (all.length === 1 ? all[0] : undefined), id, params)
            else peer.write({ id, error: { code: -32601, message: 'Capability unavailable' } })
          } else if (method === 'session/update') member?.hear(params.update)
        },
        { jsonrpc: '2.0' }
      )
    }
  }
}

type Program = ReturnType<typeof program>

/** `begin` gets the conversation from the program, as a new one or as a copy of another. */
function conversation(
  shared: Program,
  options: AgentOptions,
  link: Link,
  begin: () => Promise<any>
): Connection {
  const { model, answers } = options
  let trouble = ''
  const words = itsWords((text) => link.text(text))
  const member: Member = {
    sessionId: '',
    link,
    hear(update) {
      if (update?.sessionUpdate === 'agent_message_chunk') {
        const text = update.content?.type === 'text' && update.content.text
        if (typeof text !== 'string') return
        if (troubleIn(text)) trouble = text
        else words.hear(text)
      } else if (/^tool_call(_update)?$/.test(update?.sessionUpdate)) {
        words.end()
        const step = stepOf(update)
        if (step) link.step(step)
      }
    }
  }
  shared.join(member)

  function content({ name, type, data }: AgentFile) {
    const image = type.startsWith('image/')
    const bytes = data.toString('base64')
    if (!(image ? shared.facts.sees?.image : shared.facts.sees?.embeddedContext))
      return { type: 'text', text: `(material that can't be seen: ${name})` }
    return image
      ? { type: 'image', mimeType: type, data: bytes }
      : {
          type: 'resource',
          resource: { uri: 'file:///' + encodeURIComponent(name), mimeType: type, blob: bytes }
        }
  }

  return {
    async open() {
      const { sessionId } = await begin()
      if (typeof sessionId !== 'string' || !sessionId) throw Error('agent_unavailable')
      member.sessionId = sessionId
      // It was closed while the program was still making it.
      if (link.signal.aborted) return shared.discard(sessionId)
      await shared.request('session/set_model', { sessionId, modelId: model })
      await shared.request('session/set_mode', { sessionId, modeId: answers ? 'plan' : 'auto' })
    },
    async prompt(input, files) {
      trouble = ''
      const { stopReason, usage } = await shared.request('session/prompt', {
        sessionId: member.sessionId,
        prompt: [{ type: 'text', text: input }, ...files.map(content)]
      })
      words.end()
      if (usage && typeof usage === 'object') link.usage(usage)
      // A turn that was answered has a price.
      if (trouble && !usage) throw troubleIn(trouble)!
      if (trouble) link.text(trouble)
      if (stopReason === 'refusal') throw Error('agent_refused')
      return stopReason === 'cancelled' ? 'cancelled' : 'done'
    },
    cancel: () => shared.write({ method: 'session/cancel', params: { sessionId: member.sessionId } }),
    split(own, other) {
      const { sessionId } = member
      const { cwd } = shared.facts
      return conversation(shared, { ...options, ...own }, other, () =>
        shared.request('session/fork', { sessionId, cwd, ...equipped(own) })
      )
    }
  }
}

/** Starts the program and asks it for its first conversation. */
async function first(
  shared: Program,
  { host, model, data, folder, tools, instructions, answers }: AgentOptions
) {
  if (!model) throw Error('unsupported_model')
  const { signal } = shared
  const cmd = await launch(
    host,
    'agy',
    [
      'acp',
      '--stdio',
      '--include-default-customizations=false',
      '--disable-telemetry',
      // A folder of our own that makes this one session ask before each command.
      ...(answers ? ['--sandbox'] : ['--add-dir', await gateFolder(data, host)])
    ],
    folder
  )
  const cwd = (shared.facts.cwd = await agentCwd(host, cmd, signal))
  shared.start(cmd)
  const hello = await shared.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: 'Aibo', version: '1' }
  })
  if (hello.protocolVersion !== 1) throw Error('agent_unavailable')
  shared.facts.sees = hello.agentCapabilities?.promptCapabilities ?? {}
  if (hello.agentCapabilities?.auth?.status) {
    const { state } = await shared.request('auth/status', {})
    if (state === 'unauthenticated') throw Error('login_required')
  }
  const session = await shared
    .request('session/new', { cwd, ...equipped({ tools, instructions }) })
    .catch((error) => {
      throw error.cause?.code === -32000 ? Error('login_required') : error
    })
  if (!session.models?.availableModels?.some((m: any) => m?.modelId === model))
    throw Error('unsupported_model')
  return session
}

export const agy: Way = {
  notes: () => [
    'A tool whose definition came along with a skill you call at once, without reading its file: with call_mcp_tool, ServerName aibo.',
    `toolSummary and toolAction of a tool are shown to the user as they are. Write there briefly in ${named[language()]} what you are doing. For example: ${tr('Running the tests, Checking the installed version')}.`
  ],
  // Every other tool it knows by name only, and reads up on when it wants it.
  atHand: { 'antigravity/alwaysLoad': true },
  adds: ['toolSummary', 'toolAction'],
  sees: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
  own: true,
  // It hangs up after three minutes, whatever it hears in the meantime.
  waits: 150_000,
  connect(options, link) {
    const shared = program()
    return conversation(shared, options, link, () => first(shared, options))
  }
}

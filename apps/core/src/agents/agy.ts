import { language, named, tr } from '@aibo/words'
import { gateFolder } from './gate.ts'
import { launch } from '../desktop/host.ts'
import { addresses, agentCwd, difference, speaker, type Speaker } from './lines.ts'
import { UsageLimit, type AgentFile, type AgentStep, type Way } from './way.ts'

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
  connect({ host, model, data, folder, tools, instructions, answers }, link) {
    let peer: Speaker
    let sessionId = ''
    let sees: { image?: boolean; embeddedContext?: boolean } = {}
    let trouble = ''

    async function permission(id: string | number, params: any) {
      const options: { optionId: string; kind: string }[] = Array.isArray(params?.options)
        ? params.options
        : []
      const step = params?.toolCall
      const { CommandLine: command, Cwd: at } = step?.args ?? {}
      const tool = borrowed(step?.name, step?.args)
      const allowed = await link.permission(String(step?.toolCallId ?? ''), {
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

    return {
      async open() {
        if (!model) throw Error('unsupported_model')
        const { signal } = link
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
        const cwd = await agentCwd(host, cmd, signal)
        peer = speaker(
          cmd,
          link,
          ({ id, method, params }) => {
            if (id !== undefined) {
              if (method === 'session/request_permission') void permission(id, params)
              else peer.write({ id, error: { code: -32601, message: 'Capability unavailable' } })
              return
            }
            if (method !== 'session/update' || params?.sessionId !== sessionId) return
            const { update } = params
            if (update?.sessionUpdate === 'agent_message_chunk') {
              const text = update.content?.type === 'text' && update.content.text
              if (typeof text !== 'string') return
              if (troubleIn(text)) trouble = text
              else link.text(text)
            } else if (/^tool_call(_update)?$/.test(update?.sessionUpdate)) {
              const step = stepOf(update)
              if (step) link.step(step)
            }
          },
          { jsonrpc: '2.0' }
        )
        const hello = await peer.request<any>('initialize', {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'Aibo', version: '1' }
        })
        if (hello.protocolVersion !== 1) throw Error('agent_unavailable')
        sees = hello.agentCapabilities?.promptCapabilities ?? {}
        if (hello.agentCapabilities?.auth?.status) {
          const { state } = await peer.request<any>('auth/status', {})
          if (state === 'unauthenticated') throw Error('login_required')
        }
        const session = await peer
          .request<any>('session/new', {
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
            ...(instructions
              ? { _meta: { antigravity: { systemPrompt: { append: instructions } } } }
              : {})
          })
          .catch((error) => {
            throw error.cause?.code === -32000 ? Error('login_required') : error
          })
        if (typeof session.sessionId !== 'string' || !session.sessionId) throw Error('agent_unavailable')
        sessionId = session.sessionId
        if (!session.models?.availableModels?.some((m: any) => m?.modelId === model))
          throw Error('unsupported_model')
        await peer.request('session/set_model', { sessionId, modelId: model })
        await peer.request('session/set_mode', { sessionId, modeId: answers ? 'plan' : 'auto' })
      },
      async prompt(input, files) {
        trouble = ''
        const { stopReason, usage } = await peer.request<any>('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: input }, ...files.map(content)]
        })
        if (usage && typeof usage === 'object') link.usage(usage)
        // A turn that was answered has a price.
        if (trouble && !usage) throw troubleIn(trouble)!
        if (trouble) link.text(trouble)
        if (stopReason === 'refusal') throw Error('agent_refused')
        return stopReason === 'cancelled' ? 'cancelled' : 'done'
      },
      cancel: () => peer.write({ method: 'session/cancel', params: { sessionId } })
    }
  }
}

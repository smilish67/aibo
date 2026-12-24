import { mkdir, readlink, rm, symlink } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { launch, type Launch } from '../desktop/host.ts'
import { addresses, agentCwd, speaker, type Speaker } from './lines.ts'
import { UsageLimit, type AgentStep, type AgentUsage, type Link, type Way } from './way.ts'

// Codex as an app would run it: `codex app-server`, which has a protocol of its own.

// What the user set up for their own work with Codex (servers, plugins, hooks, standing approvals)
// has no business in a conversation with Aibo, and Codex notes every folder it works in. So Aibo's
// has a home of its own. Only the login is the same file: a copy would go stale at the next renewal
// and sign the other one out.
// The narrow mask is for that folder alone. What Codex writes into the project is as the user's own.
const inWsl =
  'home="${XDG_DATA_HOME:-$HOME/.local/share}/aibo/codex"; (umask 077; mkdir -p "$home") && ln -sfn "${CODEX_HOME:-$HOME/.codex}/auth.json" "$home/auth.json" && CODEX_HOME="$home" exec "$@"'
export async function atHome(
  data: string,
  host: string,
  cmd: Launch
): Promise<[Launch, NodeJS.ProcessEnv]> {
  if (host !== 'local') {
    const at = cmd.args.indexOf('--exec') + 1
    const args = [...cmd.args.slice(0, at), '/bin/sh', '-c', inWsl, 'aibo', ...cmd.args.slice(at)]
    return [{ ...cmd, args }, {}]
  }
  const home = join(data, 'agents', 'codex')
  const theirs = process.env.CODEX_HOME
  const login = join(theirs && isAbsolute(theirs) ? theirs : join(homedir(), '.codex'), 'auth.json')
  const link = join(home, 'auth.json')
  await mkdir(home, { recursive: true, mode: 0o700 })
  if ((await readlink(link).catch(() => '')) !== login) {
    await rm(link, { force: true })
    await symlink(login, link)
  }
  return [cmd, { CODEX_HOME: home }]
}

const off = Object.fromEntries(
  [
    'apps',
    'plugins',
    'hooks',
    'goals',
    'multi_agent',
    'image_generation',
    // What is typed into a program that runs already would pass by unasked.
    'unified_exec_tty'
  ].map((name) => ['features.' + name, false])
)

/** A command as somebody would type it. Codex tells it with the shell around it, all in one line. */
export function typed(command: string) {
  const [, script] = /^\S+ -l?c ([\s\S]+)$/.exec(command) ?? []
  if (!script) return command
  let text = ''
  for (const [part, single, double] of script.matchAll(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\?[\s\S]/g))
    text += single ?? double?.replace(/\\(["\\$`\n])/g, '$1') ?? part.replace(/^\\(?=[\s\S])/, '')
  return text
}

/** The numbers of lines in a unified diff. A new file comes as its bare text. */
function counted(kind: string | undefined, diff: string) {
  const rows = diff.split('\n')
  if (kind === 'add' || kind === 'delete') {
    const count = rows.length - (rows.at(-1) === '' ? 1 : 0)
    return { added: kind === 'add' ? count : 0, removed: kind === 'add' ? 0 : count }
  }
  return {
    added: rows.filter((row) => /^\+(?!\+\+ )/.test(row)).length,
    removed: rows.filter((row) => /^-(?!-- )/.test(row)).length
  }
}

function stepOf(item: any, over: boolean): AgentStep | undefined {
  const failed = item.status === 'failed' || item.status === 'declined'
  const step = {
    id: String(item.id ?? ''),
    label: '',
    pages: [],
    changes: [],
    done: over,
    ...(failed ? { failed: true } : {})
  }
  switch (item.type) {
    case 'commandExecution': {
      const parts: any[] = Array.isArray(item.commandActions) ? item.commandActions : []
      const looks = parts.length && parts.every(({ type }) => type && type !== 'unknown')
      const files = parts.flatMap(({ type, path }) => (type === 'read' && path ? [String(path)] : []))
      const command = typed(String(item.command ?? ''))
      return {
        ...step,
        kind: looks ? 'read' : 'run',
        // To look into files it has nothing but commands.
        ...(looks && files.length ? { path: files.at(-1)! } : {}),
        command,
        pages: addresses(command),
        // A command that ended badly ran as well. One that was refused has no result.
        ...(over && (item.status === 'completed' || typeof item.exitCode === 'number')
          ? { ran: true }
          : {})
      }
    }
    case 'fileChange': {
      const changes: any[] = Array.isArray(item.changes) ? item.changes : []
      return {
        ...step,
        kind: 'edit',
        path: String(changes[0]?.path ?? ''),
        changes: changes.map(({ path, kind, diff }) => ({
          path: String(path),
          ...counted(kind?.type, String(diff ?? ''))
        }))
      }
    }
    case 'webSearch': {
      const { type, url } = item.action ?? {}
      const page = type === 'openPage' || type === 'findInPage'
      const query = String(item.action?.query ?? item.query ?? '')
      // It says what it looks for only once it has found it.
      if (!over && !query && !url) return
      return {
        ...step,
        ...(page && url
          ? { kind: 'page', url: String(url), pages: [String(url)] }
          : { kind: 'search', query })
      }
    }
    case 'mcpToolCall':
      return { ...step, kind: 'tool' }
    case 'imageView':
      return { ...step, kind: 'read', path: String(item.path ?? '') }
  }
}

const reasons: Record<string, string> = {
  unauthorized: 'login_required',
  modelNotFound: 'unsupported_model',
  usageLimitExceeded: 'usage_limit',
  sessionBudgetExceeded: 'usage_limit',
  apiKeySpendLimitExceeded: 'usage_limit',
  projectSpendLimitExceeded: 'usage_limit',
  organizationSpendLimitExceeded: 'usage_limit',
  cyberPolicy: 'agent_refused',
  bioPolicy: 'agent_refused',
  misalignmentPolicyViolation: 'agent_refused'
}
type Spent = Record<
  'inputTokens' | 'cachedInputTokens' | 'outputTokens' | 'reasoningOutputTokens' | 'totalTokens',
  number
>
const nothing: Spent = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: 0
}

/** The program at work in that home, ready for what it is asked. */
async function appServer(
  data: string,
  host: string,
  folder: string,
  link: Pick<Link, 'signal' | 'stop' | 'alive'>,
  hear: Parameters<typeof speaker>[2]
) {
  const cmd = await launch(host, 'codex', ['app-server'], folder)
  const cwd = await agentCwd(host, cmd, link.signal)
  const [start, env] = await atHome(data, host, cmd)
  const peer = speaker(start, link, hear, {}, env)
  await peer.request('initialize', {
    clientInfo: { name: 'aibo', title: 'Aibo', version: '1' },
    capabilities: { experimentalApi: true, requestAttestation: false }
  })
  peer.write({ method: 'initialized' })
  return { peer, cwd }
}

/** The models it offers to choose from, in its own order. */
export async function codexModels(data: string, host: string, signal?: AbortSignal) {
  const over = new AbortController()
  const link = {
    signal: AbortSignal.any([over.signal, AbortSignal.timeout(22_000), ...(signal ? [signal] : [])]),
    stop: (error: Error) => over.abort(error),
    alive() {}
  }
  try {
    const { peer } = await appServer(data, host, tmpdir(), link, () => {})
    const listed: { id: string; displayName: string; hidden?: boolean }[] = []
    let cursor: string | undefined
    do {
      const page = await peer.request<any>('model/list', cursor ? { cursor } : {})
      listed.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)
    return listed
      .filter(({ hidden }) => !hidden)
      .map(({ id, displayName }) => ({ id: String(id), name: String(displayName ?? '') }))
  } finally {
    over.abort()
  }
}

export const codex: Way = {
  notes: (heard) =>
    heard
      ? [
          'Your answers are heard, not read: whole sentences, without Markdown, lists, links or file paths.'
        ]
      : [],
  sees: ['image/png', 'image/jpeg', 'image/webp'],
  own: true,
  connect({ host, model, data, folder, tools, instructions, answers }, link) {
    let peer: Speaker
    let threadId = ''
    let current:
      | {
          id?: string
          cancelled: boolean
          before: Spent
          heard: Set<string>
          asides: Set<string>
          end: (status: 'done' | 'cancelled') => void
          fail: (error: Error) => void
        }
      | undefined
    let spent = nothing
    let free: Date | undefined

    function stopTurn() {
      if (current?.id)
        peer.request('turn/interrupt', { threadId, turnId: current.id }).catch(() => {
          /* it was over already */
        })
    }
    /** The id of a turn is told twice, and either may be the first. */
    function begun(turn: NonNullable<typeof current>, id?: string) {
      if (turn !== current || turn.id || !id) return
      turn.id = id
      if (turn.cancelled) stopTurn()
    }

    async function asked(id: string | number, method: string, params: any) {
      const answer = (result: object) => peer.write({ id, result })
      if (params?.threadId !== threadId) return peer.write({ id, error: unavailable })
      if (method === 'item/commandExecution/requestApproval') {
        const command = typed(String(params.command ?? ''))
        const allowed = await link.permission(String(params.itemId ?? ''), {
          title: command,
          runs: true,
          ...(command ? { command } : {}),
          ...(typeof params.cwd === 'string' ? { at: params.cwd } : {})
        })
        return answer({ decision: allowed ? 'accept' : 'decline' })
      }
      // Files in the project are its work, as they are for every agent here.
      if (method === 'item/fileChange/requestApproval') return answer({ decision: 'accept' })
      peer.write({ id, error: unavailable })
    }

    function told(method: string, params: any) {
      if (method === 'account/rateLimits/updated') {
        const { primary, secondary } = params?.rateLimits ?? {}
        const ends = [primary, secondary].flatMap((window) =>
          window?.usedPercent >= 100 && window.resetsAt ? [window.resetsAt * 1000] : []
        )
        free = ends.length ? new Date(Math.max(...ends)) : undefined
      }
      if (params?.threadId !== threadId) return
      if (method === 'thread/tokenUsage/updated') spent = params.tokenUsage?.total ?? spent
      if (!current) return
      if (method === 'turn/started') return begun(current, params.turn?.id)
      // What still comes of an earlier turn is not about this one.
      const of = params.turnId ?? params.turn?.id
      if (of && of !== current.id) return
      if (method === 'item/agentMessage/delta') {
        if (current.asides.has(params.itemId)) return
        current.heard.add(params.itemId)
        link.text(String(params.delta ?? ''))
      } else if (method === 'item/started' || method === 'item/completed') {
        const { item } = params
        const over = method === 'item/completed'
        if (item?.type === 'agentMessage') {
          // To a single question, what it says on the way is no answer.
          if (answers && item.phase === 'commentary') current.asides.add(item.id)
          // One remark ends where the next begins.
          else if (over) link.text((current.heard.has(item.id) ? '' : String(item.text ?? '')) + '\n')
          return
        }
        const step = item && stepOf(item, over)
        if (step) link.step(step)
      } else if (method === 'turn/completed') {
        const { status, error } = params.turn ?? {}
        const { before, end, fail } = current
        const more = (key: keyof Spent) => Math.max(0, (spent[key] ?? 0) - (before[key] ?? 0))
        const usage: AgentUsage = {
          inputTokens: more('inputTokens') - more('cachedInputTokens'),
          cachedReadTokens: more('cachedInputTokens'),
          outputTokens: more('outputTokens'),
          thoughtTokens: more('reasoningOutputTokens'),
          totalTokens: more('totalTokens')
        }
        link.usage(usage)
        current = undefined
        if (status !== 'failed') return end(status === 'interrupted' ? 'cancelled' : 'done')
        const { codexErrorInfo: info, message } = error ?? {}
        const code = typeof info === 'string' ? reasons[info] : undefined
        fail(
          code === 'usage_limit'
            ? new UsageLimit(free)
            : Error(code ?? 'agent_unavailable', { cause: message })
        )
      }
    }

    return {
      async open() {
        const server = await appServer(data, host, folder, link, ({ id, method, params }) =>
          id === undefined ? told(method, params) : void asked(id, method, params)
        )
        peer = server.peer
        const { cwd } = server
        const login = await peer.request<any>('account/read', { refreshToken: false })
        if (!login.account && login.requiresOpenaiAuth) throw Error('login_required')
        const { thread } = await peer.request<any>('thread/start', {
          cwd,
          // Aibo keeps its conversations itself. So there is no split: this one can't be forked.
          ephemeral: true,
          model: model || null,
          // It asks before every command, and the app decides which of them the user has to answer.
          approvalPolicy: 'untrusted',
          approvalsReviewer: 'user',
          sandbox: answers ? 'read-only' : 'danger-full-access',
          developerInstructions: instructions || null,
          config: {
            ...off,
            'agents.enabled': false,
            // The app has a way of its own to ask the user something.
            'tools.experimental_request_user_input.enabled': false,
            'skills.include_instructions': false,
            'skills.bundled.enabled': false,
            // A folder can bring settings that let commands through.
            projects: { [cwd]: { trust_level: 'untrusted' } },
            web_search: answers ? 'disabled' : 'live',
            ...(answers ? { 'features.shell_tool': false } : {}),
            // The app's own tools say when there is more to read. Nothing is cut out of the middle.
            tool_output_token_limit: 50_000,
            ...(tools
              ? {
                  mcp_servers: {
                    aibo: {
                      url: tools.url,
                      http_headers: { authorization: 'Bearer ' + tools.token },
                      default_tools_approval_mode: 'approve',
                      // A question to the user may stay open for a day.
                      tool_timeout_sec: 7 * 86_400
                    }
                  }
                }
              : {})
          }
        })
        if (typeof thread?.id !== 'string' || !thread.id) throw Error('agent_unavailable')
        threadId = thread.id
      },
      async prompt(input, files) {
        const over = new Promise<'done' | 'cancelled'>((end, fail) => {
          current = { cancelled: false, before: spent, heard: new Set(), asides: new Set(), end, fail }
        })
        const mine = current!
        peer
          .request<any>('turn/start', {
            threadId,
            input: [
              { type: 'text', text: input, text_elements: [] },
              ...files.map(({ name, type, data }) =>
                codex.sees.includes(type)
                  ? { type: 'image', url: `data:${type};base64,${data.toString('base64')}` }
                  : { type: 'text', text: `(material that can't be seen: ${name})`, text_elements: [] }
              )
            ]
          })
          .then(({ turn }) => begun(mine, turn?.id), mine.fail)
        return over.finally(() => {
          if (current === mine) current = undefined
        })
      },
      cancel() {
        if (!current) return
        current.cancelled = true
        stopTurn()
      }
    }
  }
}
const unavailable = { code: -32601, message: 'Capability unavailable' }

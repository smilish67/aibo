import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isAbsolute } from 'node:path'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { Job, Request, Response } from '../apps/core/src/relay/schema.ts'

const exec = promisify(execFile)
const cli = () => process.env.ORCA_CLI_COMMAND || (process.platform === 'linux' ? 'orca-ide' : 'orca')
const handle = z.string().regex(/^term_[a-zA-Z0-9_-]+$/)
const codes = { ctrlC: '\x03', tab: '\t', arrowUp: '\x1b[A', arrowDown: '\x1b[B' } as const
const stale = () => {
  throw new Error('session_gone')
}
type Session = {
  id: string
  handle: string
  title: string
  screen?: { cursor: string; text: string; ts: number }
}
type Runner = (...args: string[]) => Promise<Record<string, unknown>>
export async function orca(...args: string[]) {
  const { stdout } = await exec(cli(), [...args, '--environment', 'local', '--json'], {
    windowsHide: true,
    timeout: 14000,
    maxBuffer: 2_000_000,
    env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' }
  })
  return z
    .object({ ok: z.literal(true), result: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(stdout)).result
}

/** All IDs crossing the network refer only to shells opened by this relay instance. */
export async function orcaHost(selector: string, run: Runner = orca) {
  if (!/^(?:id|path|folder|identity):\S/.test(selector))
    throw Error('An explicit worktree selector is required')
  const target = z
    .object({ id: z.string().min(1), path: z.string().min(1) })
    .parse((await run('worktree', 'show', '--worktree', selector)).worktree)
  const sessions = new Map<string, Session>()
  let serial = 0
  const terminal = async (op: string, ...args: string[]) => run('terminal', op, ...args)
  async function invoke(job: Job): Promise<unknown> {
    if (job.op === 'list') return Array.from(sessions.values(), ({ id, title }) => ({ id, title }))
    if (job.op === 'status') {
      if (!isAbsolute(target.path)) throw Error('rejected')
      const { stdout } = await exec(
        'git',
        [
          '--no-optional-locks',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.quotePath=false',
          'status',
          '--short',
          '--branch'
        ],
        { cwd: target.path, timeout: 12000, maxBuffer: 1_000_000 }
      )
      return stdout.trim().slice(0, 30000)
    }
    if (job.op === 'create') {
      if (sessions.size >= 16) throw Error('busy')
      const title = 'Aibo · ' + ++serial,
        id = randomUUID()
      const { terminal: receipt } = await terminal(
        'create',
        '--worktree',
        'id:' + target.id,
        '--title',
        title
      )
      const result = z.object({ handle, worktreeId: z.string() }).parse(receipt)
      if (result.worktreeId !== target.id) throw Error('rejected')
      sessions.set(id, { id, title, handle: result.handle })
      return { id, title }
    }
    const session = sessions.get(job.id) ?? stale()
    const which = ['--terminal', session.handle]
    if (job.op === 'close') {
      await terminal('close', ...which)
      sessions.delete(job.id)
      return { ok: true }
    }
    if (job.op === 'read') {
      if (!session.screen || Date.now() - session.screen.ts > 400) {
        const { terminal: frame } = await terminal('read', ...which, '--screen', '--limit', '500')
        const screen = z.object({ tail: z.array(z.string()), handle, status: z.string() }).parse(frame)
        if (screen.handle !== session.handle || screen.status === 'exited') {
          sessions.delete(job.id)
          stale()
        }
        const text = screen.tail.join('\n').slice(-300000)
        session.screen = {
          cursor: createHash('sha256').update(text).digest('hex'),
          text,
          ts: Date.now()
        }
      }
      const { text, cursor } = session.screen
      return { text: cursor === job.cursor ? '' : text, cursor, reset: cursor !== job.cursor }
    }
    delete session.screen
    // The argument vector is never passed through a local shell. Full commands clear
    // any pending line first, including commands recalled with the arrow keys.
    const argv =
      job.op === 'key'
        ? job.key === 'ctrlC'
          ? ['--interrupt']
          : ['--text', codes[job.key]]
        : job.enter
          ? ['--text', '\x15' + job.text, '--enter']
          : ['--text', job.text]
    const { send } = await terminal('send', ...which, ...argv)
    if (
      !z.object({ accepted: z.literal(true), handle: z.literal(session.handle) }).safeParse(send).success
    )
      throw Error('rejected')
    return { ok: true }
  }
  let queue = Promise.resolve<unknown>(undefined)
  return (job: Job) => {
    const next = () => invoke(Job.parse(job))
    queue = queue.then(next, next)
    return queue
  }
}

export function upstream(origin: string) {
  const url = new URL(origin)
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  )
    throw Error('Use loopback or a private HTTPS origin')
  return url
}
export function pair(
  origin: string,
  key: string,
  projectId: string,
  host: Awaited<ReturnType<typeof orcaHost>>
) {
  const url = upstream(origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/api/relay'
  const socket = new WebSocket(url, {
    headers: { authorization: 'Bearer ' + key, 'x-aibo-project': projectId },
    maxPayload: 32768,
    handshakeTimeout: 12000,
    perMessageDeflate: false
  })
  socket.on('message', async (bytes, binary) => {
    if (binary) return socket.close(1008)
    let req
    try {
      req = Request.parse(JSON.parse(bytes.toString()))
    } catch {
      return socket.close(1008)
    }
    const { job, requestId } = req
    let reply
    try {
      reply = { requestId, ok: true, data: await host(job) }
    } catch (error) {
      const code = (error as Error)?.message
      reply = {
        requestId,
        ok: false,
        code: ['session_gone', 'busy', 'rejected'].includes(code) ? code : 'orca_unavailable'
      }
    }
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(Response.parse(reply)))
  })
  return socket
}

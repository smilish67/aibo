import { timingSafeEqual, randomUUID, randomBytes } from 'node:crypto'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyRequest } from 'fastify'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { access, projectKeys, projectRoot } from '../desk/access.ts'
import { getArea } from '../desk/areas.ts'
import { embedded, localGitStatus, operator } from '../desktop/host.ts'
import { digest } from '../security/identity.ts'
import type { AssistantTools } from '../assistant/index.ts'
import { installTerminal, type TerminalTools } from '../assistant/terminal.ts'
import { Done, Frame, Input, Job, Response, Session } from './schema.ts'

/** Only a host process with direct read access to the private volume can pair. */
async function hostKey(root: string) {
  const dir = join(root, '.secrets'),
    file = join(dir, 'relay')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  try {
    await writeFile(file, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const value = (await readFile(file, 'utf8')).trim()
  if (!/^[\w-]{43}$/.test(value)) throw Error('Invalid relay key file')
  return value
}

type Waiter = { finish: (value: unknown) => void; fail: (error: Error) => void }
type Peer = { ws: WebSocket; alive: boolean; owner: string; pending: Map<string, Waiter> }
const sessions = projectRoot + '/terminal/sessions'
const sessionId = (req: FastifyRequest) => projectKeys.extend({ id: z.uuid() }).parse(req.params).id
const readOnly = new Set([
  'pwd',
  'date',
  'ls',
  'git status',
  'git status --short',
  'git log -5 --oneline'
])
export function classify(input: Input) {
  if ('key' in input) return input.key === 'ctrlC' ? 1 : 0
  if (input.enter && readOnly.has(input.text)) return 0
  if (input.enter && ['npm test', 'npm run typecheck', 'npm run verify'].includes(input.text)) return 1
  return 2
}
function label(input: Input) {
  if ('key' in input) return tr('Terminal shortcut {key}', { key: input.key })
  if (classify(input) < 2) return tr('Run {text} in the terminal', { text: input.text })
  const command = /^[A-Za-z0-9._-]{1,40}(?= |$)/.exec(input.text)?.[0] ?? tr('typed text')
  return tr('Terminal {note} · {command} · {digest}', {
    note: input.enter ? tr('run§terminal') : tr('input§terminal'),
    command,
    digest: digest(input.text).slice(0, 8)
  })
}

export async function installRelay(ctx: Context): Promise<AssistantTools & TerminalTools> {
  const { app, db } = ctx
  const secret = Buffer.from('Bearer ' + (await hostKey(ctx.dataRoot)))
  const clients = new Map<string, Peer>()
  const identity = new WeakMap<FastifyRequest, { projectId: string; owner: string }>()
  const authenticate = (req: FastifyRequest) => {
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (
      req.headers.origin ||
      req.headers['sec-fetch-site'] ||
      auth.byteLength !== secret.byteLength ||
      !timingSafeEqual(auth, secret)
    )
      fail(401, 'invalid_pairing')
  }
  async function projects() {
    return db.rows<{
      id: string
      userId: string
      name: string
      keyPrefix: string
    }>(sql`SELECT p.id,p.name,p.key_prefix AS "keyPrefix",wm.user_id AS "userId"
      FROM projects p JOIN workspace_members wm ON wm.workspace_id=p.workspace_id
      WHERE wm.role='owner' AND p.archived_at IS NULL AND wm.user_id=(SELECT id FROM users ORDER BY created_at,id LIMIT 1)
      ORDER BY p.name,p.id`)
  }
  app.get('/api/relay/projects', async (req) => {
    authenticate(req)
    return (await projects()).map(({ id, name, keyPrefix }) => ({ id, name, keyPrefix }))
  })
  app.get(
    '/api/relay',
    {
      websocket: true,
      preValidation: async (req) => {
        authenticate(req)
        const projectId = Id.parse(req.headers['x-aibo-project'])
        const owner = (await projects()).find((x) => x.id === projectId)?.userId
        if (!owner) fail(403, 'unavailable_project')
        if (clients.has(projectId)) fail(409, 'already_paired')
        identity.set(req, { projectId, owner })
      }
    },
    (ws, req) => {
      const target = identity.get(req)
      if (!target || clients.has(target.projectId)) return ws.close(1008)
      const peer: Peer = { ws, alive: true, owner: target.owner, pending: new Map() }
      clients.set(target.projectId, peer)
      ws.on('pong', () => {
        peer.alive = true
      })
      ws.on('message', (raw, binary) => {
        if (binary) return ws.close(1008)
        try {
          const parsed = Response.parse(JSON.parse(raw.toString()))
          const task = peer.pending.get(parsed.requestId)
          if (!task) return
          if (parsed.ok) task.finish(parsed.data)
          else
            task.fail(
              Object.assign(new Error(), {
                code: parsed.code,
                statusCode: parsed.code === 'session_gone' ? 404 : parsed.code === 'busy' ? 429 : 503
              })
            )
        } catch {
          ws.close(1008)
        }
      })
      const close = () => {
        if (clients.get(target.projectId) === peer) clients.delete(target.projectId)
        for (const work of peer.pending.values())
          work.fail(Object.assign(new Error(), { statusCode: 503, code: 'relay_unavailable' }))
      }
      ws.on('error', close)
      ws.on('close', close)
    }
  )
  const health = setInterval(() => {
    for (const c of clients.values()) {
      if (!c.alive) c.ws.terminate()
      else if (c.ws.readyState === WebSocket.OPEN) {
        c.alive = false
        c.ws.ping()
      }
    }
  }, 20000)
  health.unref()
  app.addHook('preClose', async () => {
    clearInterval(health)
    for (const c of clients.values()) c.ws.terminate()
    secret.fill(0)
  })
  function peer(a: Actor, p: string) {
    if (a.role !== 'owner') fail(403, 'owner_only')
    const c = clients.get(p)
    if (!c || c.ws.readyState !== WebSocket.OPEN) fail(503, 'relay_unavailable')
    if (a.user.id !== c.owner) fail(403, 'operator_only')
    return c
  }
  async function rpc<T extends z.ZodType>(c: Peer, job: Job, schema: T): Promise<z.infer<T>> {
    if (c.pending.size >= 24 || c.ws.bufferedAmount > 128000) fail(429, 'relay_busy')
    if (c.ws.readyState !== WebSocket.OPEN) fail(503, 'relay_unavailable')
    const requestId = randomUUID()
    const body = JSON.stringify({ requestId, job: Job.parse(job) })
    let timer: NodeJS.Timeout | undefined
    try {
      const reply = await new Promise<unknown>((finish, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), { statusCode: 504, code: 'relay_timeout' })),
          18000
        )
        timer.unref()
        c.pending.set(requestId, { finish, fail: reject })
        c.ws.send(body, (err) => {
          if (err) reject(Object.assign(new Error(), { statusCode: 503, code: 'relay_unavailable' }))
        })
      })
      const result = schema.safeParse(reply)
      if (!result.success) fail(502, 'relay_bad_response')
      return result.data
    } finally {
      clearTimeout(timer)
      c.pending.delete(requestId)
    }
  }
  app.get(sessions, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    return rpc(peer(actor, projectId), { op: 'list' }, z.array(Session).max(16))
  })
  app.post(sessions, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const c = peer(actor, projectId)
    await ctx.security.guard(actor, {
      action: 'terminal.create',
      tier: 1,
      label: tr('Open an Orca terminal'),
      projectId
    })
    return rpc(c, { op: 'create' }, Session)
  })
  app.get(sessions + '/:id', async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const { cursor } = z.object({ cursor: Id.optional() }).parse(req.query)
    return rpc(peer(actor, projectId), { op: 'read', id: sessionId(req), cursor }, Frame)
  })
  app.post(sessions + '/:id/input', async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const c = peer(actor, projectId)
    const id = sessionId(req),
      input = Input.parse(req.body)
    const job: Job =
      'key' in input
        ? { op: 'key', id, key: input.key }
        : { op: 'submit', id, text: input.text, enter: input.enter }
    await ctx.security.guard(actor, {
      tier: classify(input),
      action: 'terminal.input',
      label: label(input),
      payload: job,
      projectId,
      approvalId: input.approvalId
    })
    const result = await rpc(c, job, Done)
    if ('text' in input)
      await ctx.hooks.transcript?.(actor, id, {
        role: 'tool',
        projectId,
        text: tr('Orca: {label}', { label: label(input) })
      })
    return result
  })
  app.delete(sessions + '/:id', async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const id = sessionId(req),
      c = peer(actor, projectId)
    const { approvalId } = z.object({ approvalId: Id.optional() }).parse(req.query)
    await ctx.security.guard(actor, {
      tier: 2,
      action: 'terminal.close',
      label: tr('End an Orca session'),
      payload: { id },
      projectId,
      approvalId
    })
    return rpc(c, { op: 'close', id }, Done)
  })
  return {
    ...installTerminal(ctx, (a, p) => {
      if (!clients.has(p)) return
      const c = peer(a, p)
      // Pin this connection across list, selection and persistence. A replacement
      // peer may represent an entirely different worktree for the same project.
      return {
        current: () => clients.get(p) === c && c.ws.readyState === WebSocket.OPEN,
        list: async () => (await rpc(c, { op: 'list' }, z.array(Session).max(16))).map((s) => s.id),
        create: async () => (await rpc(c, { op: 'create' }, Session)).id,
        verify: async (id) => {
          // Only the relay's read operation checks whether a listed shell exited.
          // Discard the frame here. No terminal output enters assistant context.
          await rpc(c, { op: 'read', id }, Frame)
        }
      }
    }),
    read: async (a, p, task) => {
      if (task !== 'status') return
      const local = embedded()
      if (local && !(await operator(db, a))) fail(403, 'operator_only')
      if (!local && !clients.has(p))
        return { text: tr('No Orca is connected to this project. Connect the terminal on the host.') }
      await ctx.security.guard(a, {
        tier: 0,
        action: 'terminal.status',
        label: tr('Look up the Git state'),
        projectId: p
      })
      if (local) {
        const area = await getArea(db, a, p, a.areaId ?? 'main')
        if (!area?.folder) return { text: tr('No folder belongs to this work area.') }
        if (area.host !== 'local')
          return { text: tr('The Git state can be read only in local work areas of this PC.') }
        const text = await localGitStatus(area.folder).catch(() =>
          tr("Couldn't read the Git state. Check the folder of the work area and that Git is installed.")
        )
        return { text }
      }
      const value = await rpc(peer(a, p), { op: 'status' }, z.string().max(30000))
      return { text: value || tr('No changed files in the working tree.') }
    }
  }
}

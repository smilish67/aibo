import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { Id, Label, Slug, type Role, type User } from '@aibo/protocol'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { installPcWelcome } from './pc-welcome.ts'
import { viaPhone } from '../desktop/door.ts'
import { phoneAccess } from '../desktop/phone.ts'
import { fail, type Actor, type Context, type Principal } from '../contract.ts'

const cookieName = 'aibo_session'
const lifetime = 7 * 86400
const credentials = z.strictObject({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(1024)
})
export const workspaceInput = z.strictObject({ name: Label, slug: Slug })
export const now = () => new Date().toISOString()
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const nonce = () => randomBytes(32).toString('base64url')

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 ** 2 }, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  })
}

export async function newWorkspace(tx: Query, userId: string, name: string, slug: string) {
  const id = randomUUID()
  const row = await tx.one(sql`INSERT INTO workspaces (id,name,slug) VALUES (${id},${name},${slug})
    ON CONFLICT (slug) DO NOTHING RETURNING id`)
  if (!row) fail(409, 'slug_taken')
  await tx.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (${id},${userId},'owner')`
  )
  return { id, name, slug, role: 'owner' }
}

export async function startSession(tx: Query, userId: string, seconds = lifetime) {
  const token = nonce()
  const deviceId = randomUUID()
  await tx.rows(sql`DELETE FROM auth_sessions WHERE expires_at<=${now()}`)
  await tx.rows(sql`INSERT INTO auth_sessions(token_hash,user_id,device_id,expires_at)
           VALUES (${digest(token)},${userId},${deviceId},${new Date(Date.now() + seconds * 1000).toISOString()})`)
  return { token, deviceId }
}

function sessionHash(req: FastifyRequest) {
  const tokens = req.headers.cookie
    ?.split(';')
    .map((c) => c.trim())
    .filter((c) => c.startsWith(cookieName + '='))
  if (tokens?.length !== 1) return
  const token = tokens[0].slice(cookieName.length + 1)
  if (/^[\w-]{43}$/.test(token)) return digest(token)
}

export async function membership(
  db: Query,
  p: Principal,
  workspaceId: string,
  write = false,
  projectId?: string
): Promise<Actor> {
  Id.parse(workspaceId)
  const member = await db.one<{ role: Role }>(sql`SELECT role FROM workspace_members
    WHERE workspace_id=${workspaceId} AND user_id=${p.user.id}`)
  if (!member || (write && member.role === 'guest')) fail(403, 'forbidden')
  if (projectId !== undefined) {
    Id.parse(projectId)
    if (
      !(await db.one(sql`SELECT id FROM projects WHERE workspace_id=${workspaceId} AND id=${projectId}`))
    )
      fail(404, 'project_not_found')
  }
  return { user: p.user, deviceId: p.deviceId, workspaceId, role: member.role }
}

/** The person is still who they were when they asked, and still signed in on that device. */
export async function activeSession(ctx: Context, a: Actor, p: string) {
  const principal = await membership(ctx.db, a, a.workspaceId, true, p || undefined)
  if (principal.role !== a.role) fail(403, 'membership_changed')
  const now = new Date().toISOString()
  if (
    !(await ctx.db.one(
      sql`SELECT 1 FROM auth_sessions WHERE user_id=${a.user.id} AND device_id=${a.deviceId} AND expires_at>${now}`
    ))
  )
    fail(401, 'unauthenticated')
}

export function identity({ app, db, dataRoot }: Context, revoke: (deviceId: string) => void) {
  installPcWelcome({ app, db, dataRoot }, revoke)
  app.addHook('onReady', async () => phoneAccess({ app })?.onRevoke(revoke))
  const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : undefined
  if (origin && !/^https?:\/\//.test(origin)) throw Error('Invalid PUBLIC_ORIGIN')
  const cookie = (token: string) =>
    cookieName +
    '=' +
    token +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    (token ? lifetime : 0) +
    (origin?.startsWith('https:') ? '; Secure' : '')

  app.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.url?.startsWith('/api/')) return
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
    const incoming = req.headers.origin
    const { ws } = req
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
    const site = req.headers['sec-fetch-site']
    // Over the private network the page has a secure address of its own.
    const phone = viaPhone(req.raw)?.origin
    const expected = phone ?? origin ?? 'http://' + req.headers.host
    if (
      (incoming !== undefined &&
        (incoming !== expected ||
          (!phone &&
            !origin &&
            !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(expected)))) ||
      // A browser always says where it comes from. Only a program can bring a key instead.
      (ws && !incoming && !req.headers.authorization) ||
      (unsafe &&
        ((site && site !== 'same-origin' && site !== 'none') ||
          (!incoming && req.headers.referer && !req.headers.referer.startsWith(expected + '/')) ||
          (!incoming && req.headers['sec-fetch-mode'])))
    )
      fail(403, 'origin_denied')
  })

  async function principal(req: FastifyRequest): Promise<Principal> {
    const hash = sessionHash(req)
    if (!hash) fail(401, 'unauthenticated')
    const row = await db.one<
      User & { deviceId: string }
    >(sql`SELECT u.id,u.name,u.email,u.avatar_url AS "avatarUrl",s.device_id AS "deviceId"
      FROM auth_sessions s JOIN users u ON s.user_id=u.id
      WHERE s.token_hash=${hash} AND s.expires_at>${now()}`)
    if (!row) fail(401, 'unauthenticated')
    const { deviceId, ...user } = row
    // The sign-in of a window is of no use at the phone's door.
    if (viaPhone(req.raw) && !phoneAccess({ app })?.knows(deviceId)) fail(401, 'unauthenticated')
    return { user, deviceId }
  }
  async function actor(req: FastifyRequest, workspaceId: string, write = false, projectId?: string) {
    return membership(db, await principal(req), workspaceId, write, projectId)
  }

  // Bound simultaneous memory-hard derivations and abusive login bursts.
  const attempts = new Map<string, { reset: number; count: number }>()
  let active = 0
  for (const register of [true, false]) {
    app.post(
      register ? '/api/auth/register' : '/api/auth/login',
      { bodyLimit: 8192 },
      async (req, reply) => {
        const body = req.body
        req.body = undefined
        const { email, password, name } = register
          ? credentials.extend({ name: Label }).parse(body)
          : { ...credentials.parse(body), name: undefined }
        const burst = attempts.get(req.ip)
        if (!burst || burst.reset <= Date.now()) {
          for (const [ip, value] of attempts) if (value.reset <= Date.now()) attempts.delete(ip)
          attempts.set(req.ip, { reset: Date.now() + 60000, count: 1 })
        } else if (++burst.count > 30) fail(429, 'try_later')
        if (active >= 2) fail(429, 'try_later')
        active++
        try {
          let user: User
          let passwordHash: string
          if (name !== undefined) {
            const salt = nonce()
            passwordHash =
              'scrypt-v1$' + salt + '$' + (await derive(password, salt)).toString('base64url')
            user = {
              id: randomUUID(),
              email,
              name,
              avatarUrl: null
            }
          } else {
            const row = await db.one<User & { password_hash: string }>(
              sql`SELECT id,email,name,avatar_url AS "avatarUrl",password_hash FROM users WHERE email=${email}`
            )
            const [version, salt, key] = row?.password_hash.split('$') ?? []
            const candidate = await derive(password, salt ?? nonce())
            const expected = Buffer.from(key ?? '', 'base64url')
            if (
              !row ||
              version !== 'scrypt-v1' ||
              candidate.length !== expected.length ||
              !timingSafeEqual(candidate, expected)
            )
              fail(401, 'invalid_credentials')
            user = { id: row.id, name: row.name, email, avatarUrl: row.avatarUrl }
          }
          const old = sessionHash(req)
          const { previous, token, deviceId } = await db.transaction(async (tx) => {
            if (register) {
              if (
                !(await tx.one(sql`INSERT INTO users(id,email,name,password_hash) VALUES (${user.id},${email},${user.name},${passwordHash})
              ON CONFLICT(email) DO NOTHING RETURNING id`))
              )
                fail(409, 'email_taken')
              await newWorkspace(tx, user.id, user.name, 'personal-' + user.id)
            }
            const previous = old
              ? await tx.one<{ device_id: string }>(
                  sql`DELETE FROM auth_sessions WHERE token_hash=${old} RETURNING device_id`
                )
              : undefined
            return { previous, ...(await startSession(tx, user.id)) }
          })
          if (previous) revoke(previous.device_id)
          reply.header('Set-Cookie', cookie(token))
          return { user, deviceId }
        } finally {
          active--
        }
      }
    )
  }
  app.get('/api/auth/me', (req) => principal(req))
  app.post('/api/auth/logout', async (req, reply) => {
    const hash = sessionHash(req)
    const row = hash
      ? await db.one<{ device_id: string }>(
          sql`DELETE FROM auth_sessions WHERE token_hash=${hash} RETURNING device_id`
        )
      : undefined
    if (row) revoke(row.device_id)
    reply.header('Set-Cookie', cookie(''))
    return { ok: true }
  })
  return { principal, actor }
}

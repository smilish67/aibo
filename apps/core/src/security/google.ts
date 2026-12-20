import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { FastifyReply } from 'fastify'
import * as google from '../../../../packages/adapters/src/google/index.ts'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, nonce, now } from './identity.ts'

function configuration() {
  const {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    GOOGLE_REDIRECT_URI: redirect,
    AIBO_TIMEZONE: timeZone = 'Asia/Seoul',
    PUBLIC_ORIGIN: origin
  } = process.env
  if (!clientId || !clientSecret || !redirect) return
  try {
    const url = new URL(redirect)
    if (
      url.href !== url.origin + '/api/google/callback' ||
      (origin && url.origin !== new URL(origin).origin)
    )
      return
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      return
    new Intl.DateTimeFormat('en', { timeZone })
    return { clientId, clientSecret, redirect, timeZone }
  } catch {
    return
  }
}

function vault(config: google.Config) {
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      process.env.GOOGLE_TOKEN_KEY || config.clientSecret,
      config.clientId,
      'aibo/google/v1',
      32
    )
  )
  function seal(value: string, scope: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(scope))
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  }
  function open(value: string, scope: string) {
    try {
      const packed = Buffer.from(value, 'base64url')
      const cipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12))
      cipher.setAAD(Buffer.from(scope))
      cipher.setAuthTag(packed.subarray(12, 28))
      return Buffer.concat([cipher.update(packed.subarray(28)), cipher.final()]).toString('utf8')
    } catch {
      throw new google.Reauthorize()
    }
  }
  return { seal, open }
}

type Agenda = { period: 'today' | 'tomorrow' | 'week' | 'nextWeek'; at: number }
type Query = 'today' | 'week' | 'drive' | Agenda | { fileIds: string[] }
type Reading =
  | { kind: 'calendar'; timeZone: string; items: Awaited<ReturnType<typeof google.calendar>> }
  | Awaited<ReturnType<typeof agenda>>
  | { kind: 'drive'; items: Awaited<ReturnType<typeof google.drive>> }
  | { kind: 'error'; code: 'google_unavailable' | 'google_not_configured' | 'google_reauth' }
const readers = new WeakMap<Context, (userId: string, query: Query) => Promise<Reading>>()

const point = z.union([
  z.object({ date: z.iso.date() }),
  z.object({ dateTime: z.iso.datetime({ offset: true }) })
])
const appointment = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  summary: z.string().nullish(),
  start: point,
  end: point
})

// The public Calendar adapter only reads the current day/week. Pin the
// assistant's window across OAuth retries and the Sunday-to-Monday handoff.
async function agenda(access: string, { period, at }: Agenda, timeZone: string) {
  const unit = period === 'week' || period === 'nextWeek' ? 'week' : 'today'
  const current = google.calendarRange(unit, timeZone, at)
  const window =
    period === 'tomorrow' || period === 'nextWeek'
      ? google.calendarRange(unit, timeZone, Date.parse(current.timeMax))
      : current
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const from = local.format(Date.parse(window.timeMin))
  const until = local.format(Date.parse(window.timeMax))
  const params = new URLSearchParams({
    ...window,
    timeZone,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '2500',
    fields: 'nextPageToken,items(id,summary,start,end,status)'
  })
  const items: { title: string; start: string; end: string }[] = []
  const signal = AbortSignal.timeout(10000)
  for (let page = 0; page < 20; page++) {
    const response = await fetch(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events?' + params,
      {
        headers: { Authorization: 'Bearer ' + access },
        redirect: 'error',
        signal
      }
    )
    if (response.status === 401) throw new google.Reauthorize()
    if (!response.ok) throw Error('google_unavailable')
    const result = await response.json()
    for (const entry of result.items ?? []) {
      const parsed = appointment.safeParse(entry)
      if (!parsed.success || parsed.data.status === 'cancelled') continue
      const { summary, start, end } = parsed.data
      const title = summary?.trim() || '제목 없음'
      if ('date' in start && 'date' in end) {
        // Google all-day dates are local, with an exclusive end date.
        if (start.date < until && end.date > from && start.date < end.date)
          items.push({ title, start: start.date, end: end.date })
      } else if ('dateTime' in start && 'dateTime' in end) {
        const a = new Date(start.dateTime).toISOString()
        const b = new Date(end.dateTime).toISOString()
        if (a < window.timeMax && b > window.timeMin && a < b) items.push({ title, start: a, end: b })
      }
    }
    if (!result.nextPageToken) return { kind: 'agenda' as const, timeZone, from, until, items }
    params.set('pageToken', result.nextPageToken)
  }
  throw Error('google_unavailable')
}

/** Never expose the vault, tokens, or credentials to the assistant. */
export async function readPersonal(
  ctx: Context,
  actor: Actor,
  projectId: string,
  query: Query
): Promise<Reading> {
  await ctx.security.guard(actor, {
    tier: 0,
    action: 'google.read',
    projectId,
    label: 'Google 자료 확인'
  })
  const read = readers.get(ctx)
  return read ? read(actor.user.id, query) : { kind: 'error', code: 'google_not_configured' }
}

export function installGoogle(ctx: Context) {
  const { app, db, security } = ctx
  const config = configuration()
  const crypto = config && vault(config)
  const refreshes = new Map<string, Promise<google.Tokens>>()
  const boardReads = new Map<string, Map<string, Promise<Reading>>>()
  async function load(userId: string) {
    const connection = await db.one<{ token_ciphertext: string }>(
      sql`SELECT token_ciphertext FROM google_connections WHERE user_id=${userId}`
    )
    if (!connection || !crypto) throw new google.Reauthorize()
    const ciphertext = connection.token_ciphertext
    const tokens: google.Tokens = JSON.parse(crypto.open(ciphertext, 'tokens:' + userId))
    return { tokens, ciphertext }
  }

  async function refresh(userId: string, stale: string) {
    if (!config || !crypto) throw new google.Reauthorize()
    const { tokens, ciphertext } = await load(userId)
    if (tokens.access !== stale && tokens.expires > Date.now() + 60000) return tokens
    const updated = await google.exchange(config, { refresh: tokens.refresh })
    const sealed = crypto.seal(JSON.stringify(updated), 'tokens:' + userId)
    const saved =
      await db.one(sql`UPDATE google_connections SET token_ciphertext=${sealed},updated_at=${now()}
      WHERE user_id=${userId} AND token_ciphertext=${ciphertext} RETURNING user_id`)
    return saved ? updated : (await load(userId)).tokens
  }
  function renew(userId: string, stale: string) {
    const active = refreshes.get(userId)
    if (active) return active
    const job = refresh(userId, stale).finally(() => refreshes.delete(userId))
    refreshes.set(userId, job)
    return job
  }

  async function degrade(userId: string, err: unknown): Promise<Extract<Reading, { kind: 'error' }>> {
    if (!(err instanceof google.Reauthorize)) return { kind: 'error', code: 'google_unavailable' }
    const spaces = await db.rows<{ workspace_id: string }>(
      sql`SELECT workspace_id FROM workspace_members WHERE user_id=${userId}`
    )
    for (const row of spaces)
      await security.publish({ workspaceId: row.workspace_id, userId }, { type: 'google:reauth' })
    return { kind: 'error', code: 'google_reauth' }
  }
  function respond(reply: FastifyReply, reading: Reading) {
    if (reading.kind !== 'error') return reading.items
    return reply.code(reading.code === 'google_reauth' ? 409 : 503).send({ code: reading.code })
  }
  function disabled(reply: FastifyReply) {
    return reply.code(503).send({ code: 'google_not_configured' })
  }

  app.get('/api/google/start', { exposeHeadRoute: false }, async (req, reply) => {
    const { user, deviceId } = await security.principal(req)
    if (!config || !crypto) return disabled(reply)
    const state = nonce(),
      verifier = nonce(),
      hash = digest(state)
    const sealed = crypto.seal(verifier, 'state:' + hash + ':' + user.id + ':' + deviceId)
    await db.transaction(async (tx) => {
      await tx.rows(sql`DELETE FROM oauth_states WHERE expires_at<=${now()}`)
      await tx.rows(sql`INSERT INTO oauth_states(state_hash,user_id,device_id,verifier,expires_at)
        VALUES (${hash},${user.id},${deviceId},${sealed},${new Date(Date.now() + 600000).toISOString()})`)
    })
    return reply.redirect(google.authorize(config, state, verifier))
  })
  app.get('/api/google/callback', { exposeHeadRoute: false }, async (req, reply) => {
    const { user, deviceId } = await security.principal(req)
    if (!config || !crypto) return disabled(reply)
    const params = z
      .object({
        state: z.string().length(43),
        code: z.string().min(1).max(8192).optional(),
        error: z.string().optional()
      })
      .parse(req.query)
    const hash = digest(params.state)
    const row = await db.one<{ verifier: string }>(sql`DELETE FROM oauth_states WHERE state_hash=${hash}
      AND user_id=${user.id} AND device_id=${deviceId} AND expires_at>${now()} RETURNING verifier`)
    if (!row) fail(400, 'invalid_state')
    try {
      if (!params.code || params.error) throw new google.Reauthorize()
      const verifier = crypto.open(row.verifier, 'state:' + hash + ':' + user.id + ':' + deviceId)
      const tokens = await google.exchange(config, { code: params.code, verifier })
      const sealed = crypto.seal(JSON.stringify(tokens), 'tokens:' + user.id)
      await db.rows(sql`INSERT INTO google_connections(user_id,token_ciphertext) VALUES(${user.id},${sealed})
        ON CONFLICT(user_id) DO UPDATE SET token_ciphertext=excluded.token_ciphertext,updated_at=${now()}`)
      boardReads.delete(user.id)
      return reply.redirect('/')
    } catch (err) {
      return respond(reply, await degrade(user.id, err))
    }
  })
  async function read(
    userId: string,
    query: Exclude<Query, { fileIds: string[] }> | { fileIds: string[]; signal: AbortSignal }
  ): Promise<Reading> {
    if (!config) return { kind: 'error', code: 'google_not_configured' }
    const { timeZone } = config
    const job = async (access: string): Promise<Reading> => {
      if (typeof query === 'object') {
        if ('period' in query) return agenda(access, query, timeZone)
        return { kind: 'drive', items: await google.driveFiles(access, query.fileIds, query.signal) }
      }
      return query === 'drive'
        ? { kind: 'drive', items: await google.drive(access) }
        : { kind: 'calendar', timeZone, items: await google.calendar(access, query, timeZone) }
    }
    try {
      const { tokens } = await load(userId)
      if (tokens.expires <= Date.now() + 60000)
        return await job((await renew(userId, tokens.access)).access)
      try {
        return await job(tokens.access)
      } catch (err) {
        if (!(err instanceof google.Reauthorize)) throw err
        return await job((await renew(userId, tokens.access)).access)
      }
    } catch (err) {
      return degrade(userId, err)
    }
  }
  readers.set(ctx, (userId, query) => {
    if (typeof query === 'string' || 'period' in query) return read(userId, query)
    const ids = [...new Set(query.fileIds.filter(google.driveId))]
    if (!ids.length) return Promise.resolve({ kind: 'drive', items: [] })
    // Concurrent reloads from WS, focus and drag share work, never completed
    // results. Each new read must observe revocation, renames and OAuth changes.
    const key = ids.sort().join(',')
    const pending = boardReads.get(userId) ?? new Map<string, Promise<Reading>>()
    const active = pending.get(key)
    if (active) return active
    // Bound board latency even when the shared OAuth refresh itself stalls.
    const signal = AbortSignal.timeout(1800)
    let timer: NodeJS.Timeout
    const unavailable: Reading = { kind: 'error', code: 'google_unavailable' }
    const deadline = new Promise<Reading>((resolve) => {
      timer = setTimeout(() => resolve(unavailable), 2000)
    })
    const job = Promise.race([read(userId, { fileIds: ids, signal }), deadline])
      .catch(() => unavailable)
      .finally(() => {
        clearTimeout(timer)
        pending.delete(key)
        if (!pending.size && boardReads.get(userId) === pending) boardReads.delete(userId)
      })
    pending.set(key, job)
    boardReads.set(userId, pending)
    return job
  })
  app.get('/api/google/calendar', async (req, reply) => {
    const { user } = await security.principal(req)
    const { range } = z
      .strictObject({ range: z.enum(['today', 'week']).default('today') })
      .parse(req.query)
    return respond(reply, await read(user.id, range))
  })
  app.get('/api/google/drive', async (req, reply) => {
    const { user } = await security.principal(req)
    return respond(reply, await read(user.id, 'drive'))
  })
}

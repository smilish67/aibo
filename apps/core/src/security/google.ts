import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { language, tr } from '@aibo/words'
import { timeZone as here } from '../apps/clock.ts'
import * as google from '../../../../packages/adapters/src/google/index.ts'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, nonce, now } from './identity.ts'

function configuration() {
  const {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    GOOGLE_REDIRECT_URI: redirect,
    AIBO_TIMEZONE: timeZone = here(),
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
/** Whether a Google account can be connected here at all. */
export const googleHere = () => !!configuration()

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

// A first visit needs a connect action in the inbox, not an expiry alert on every device.
class NotLinked extends google.Reauthorize {}
const returnToInbox = '/#google-inbox'
const returnToBriefing = '/mobile/#google-briefing'
const browser = (req: FastifyRequest) => req.headers.accept?.includes('text/html')

function consentError(reply: FastifyReply, status: number, mobile = false) {
  // Only fixed, same-origin links. Do not reflect codes, state or provider messages.
  const message =
    status === 400
      ? tr('The request to connect ran out, or you are signed in on another device.')
      : status === 503
        ? tr("Google can't be reached. Try again in a moment.")
        : tr("Couldn't connect the Google account.")
  return reply
    .code(status)
    .header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    .type('text/html; charset=utf-8')
    .send(
      `<!doctype html><html lang="${language()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
        `<title>${tr('Connect a Google account')}</title><main><h1>` +
        message +
        '</h1>' +
        `<p><a href="/api/google/start${mobile ? '?from=mobile' : ''}">${tr('Reconnect')}</a></p>` +
        `<a href="${mobile ? returnToBriefing : '/'}">${tr('Back to Aibo')}</a></main></html>`
    )
}

const periods = z.enum(['today', 'tomorrow', 'week', 'nextWeek'])
type Agenda = { period: z.infer<typeof periods>; at: number }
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
  htmlLink: z.string().nullish(),
  start: point,
  end: point
})

function eventLink(value?: string | null) {
  if (!value || !URL.canParse(value)) return
  const url = new URL(value)
  if (
    url.protocol === 'https:' &&
    (url.hostname === 'google.com' || url.hostname.endsWith('.google.com')) &&
    !url.username &&
    !url.password
  )
    return url.href
}

// Pin both inbox and assistant windows across OAuth retries and the Sunday-to-Monday handoff.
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
    fields: 'nextPageToken,items(id,summary,start,end,htmlLink,status)'
  })
  const items: Awaited<ReturnType<typeof google.calendar>> = []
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
      const { id, summary, start, end, htmlLink } = parsed.data
      const event = { id, title: summary?.trim() || tr('Untitled'), url: eventLink(htmlLink) }
      if ('date' in start && 'date' in end) {
        // Google all-day dates are local, with an exclusive end date.
        if (start.date < until && end.date > from && start.date < end.date)
          items.push({ ...event, start: start.date, end: end.date })
      } else if ('dateTime' in start && 'dateTime' in end) {
        const a = new Date(start.dateTime).toISOString()
        const b = new Date(end.dateTime).toISOString()
        if (a < window.timeMax && b > window.timeMin && a < b) items.push({ ...event, start: a, end: b })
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
    label: tr('Check material on Google')
  })
  const read = readers.get(ctx)
  return read ? read(actor.user.id, query) : { kind: 'error', code: 'google_not_configured' }
}

export function installGoogle(ctx: Context) {
  const { app, db, security } = ctx
  const config = configuration()
  const crypto = config && vault(config)
  const refreshes = new Map<string, Promise<google.Tokens>>()
  // Relinking invalidates outstanding reads for every surface, including
  // assistant replies and live Drive cards. Keep no completed Google data here.
  const activeReads = new Map<string, { pending: number }>()
  const boardReads = new Map<string, Map<string, Promise<Reading>>>()
  async function load(userId: string) {
    const connection = await db.one<{ token_ciphertext: string }>(
      sql`SELECT token_ciphertext FROM google_connections WHERE user_id=${userId}`
    )
    if (!connection || !crypto) throw new NotLinked()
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
    const job = refresh(userId, stale).finally(() => {
      if (refreshes.get(userId) === job) refreshes.delete(userId)
    })
    refreshes.set(userId, job)
    return job
  }

  async function degrade(userId: string, err: unknown): Promise<Extract<Reading, { kind: 'error' }>> {
    if (!(err instanceof google.Reauthorize)) return { kind: 'error', code: 'google_unavailable' }
    if (err instanceof NotLinked) return { kind: 'error', code: 'google_reauth' }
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

  // The OS browser can start without the desktop's Aibo session. Route through
  // its own login, never forward a session cookie or resume a code across devices.
  async function consentUser(req: FastifyRequest) {
    try {
      return await security.principal(req)
    } catch (error) {
      if (browser(req) && (error as { code?: string }).code === 'unauthenticated') return
      throw error
    }
  }

  app.get('/api/google/start', { exposeHeadRoute: false }, async (req, reply) => {
    const mobile = (req.query as { from?: unknown }).from === 'mobile'
    const principal = await consentUser(req)
    if (!principal || ((!config || !crypto) && browser(req)))
      return reply.redirect(mobile ? returnToBriefing : returnToInbox)
    if (!config || !crypto) return disabled(reply)
    const { user, deviceId } = principal
    const state = nonce(),
      verifier = nonce(),
      hash = digest(state)
    // Keep the originating surface alongside the server-held verifier. The
    // verifier itself is base64url and cannot contain the colon separator.
    const sealed = crypto.seal(
      mobile ? 'mobile:' + verifier : verifier,
      'state:' + hash + ':' + user.id + ':' + deviceId
    )
    await db.transaction(async (tx) => {
      await tx.rows(sql`DELETE FROM oauth_states WHERE expires_at<=${now()}`)
      await tx.rows(sql`INSERT INTO oauth_states(state_hash,user_id,device_id,verifier,expires_at)
        VALUES (${hash},${user.id},${deviceId},${sealed},${new Date(Date.now() + 600000).toISOString()})`)
    })
    return reply.redirect(google.authorize(config, state, verifier))
  })
  app.get('/api/google/callback', { exposeHeadRoute: false }, async (req, reply) => {
    const principal = await consentUser(req)
    if (!principal || ((!config || !crypto) && browser(req))) return reply.redirect(returnToInbox)
    if (!config || !crypto) return disabled(reply)
    const { user, deviceId } = principal
    const input = z
      .object({
        state: z.string().length(43),
        code: z.string().min(1).max(8192).optional(),
        error: z.string().optional()
      })
      .safeParse(req.query)
    if (!input.success) {
      if (browser(req)) return consentError(reply, 400)
      throw input.error
    }
    const params = input.data
    const hash = digest(params.state)
    const row = await db.one<{ verifier: string }>(sql`DELETE FROM oauth_states WHERE state_hash=${hash}
      AND user_id=${user.id} AND device_id=${deviceId} AND expires_at>${now()} RETURNING verifier`)
    if (!row) {
      if (browser(req)) return consentError(reply, 400)
      fail(400, 'invalid_state')
    }
    let mobile = false
    try {
      const ticket = crypto.open(row.verifier, 'state:' + hash + ':' + user.id + ':' + deviceId)
      mobile = ticket.startsWith('mobile:')
      if (!params.code || params.error) throw new google.Reauthorize()
      const verifier = mobile ? ticket.slice('mobile:'.length) : ticket
      const tokens = await google.exchange(config, { code: params.code, verifier })
      const sealed = crypto.seal(JSON.stringify(tokens), 'tokens:' + user.id)
      await db.rows(sql`INSERT INTO google_connections(user_id,token_ciphertext) VALUES(${user.id},${sealed})
        ON CONFLICT(user_id) DO UPDATE SET token_ciphertext=excluded.token_ciphertext,updated_at=${now()}`)
      boardReads.delete(user.id)
      activeReads.delete(user.id)
      refreshes.delete(user.id)
      return reply.redirect(browser(req) ? (mobile ? returnToBriefing : returnToInbox) : '/')
    } catch (err) {
      const failure = await degrade(user.id, err)
      if (browser(req)) return consentError(reply, failure.code === 'google_reauth' ? 409 : 503, mobile)
      return respond(reply, failure)
    }
  })
  async function read(
    userId: string,
    query: Exclude<Query, { fileIds: string[] }> | { fileIds: string[]; signal: AbortSignal }
  ): Promise<Reading> {
    if (!config) return { kind: 'error', code: 'google_not_configured' }
    const { timeZone } = config
    const group = activeReads.get(userId) ?? { pending: 0 }
    activeReads.set(userId, group)
    group.pending++
    const current = () => activeReads.get(userId) === group
    const expired: Reading = { kind: 'error', code: 'google_unavailable' }
    const job = async (access: string): Promise<Reading> => {
      if (!current()) return expired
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
      if (!current()) return expired
      let result: Reading
      if (tokens.expires <= Date.now() + 60000) {
        result = await job((await renew(userId, tokens.access)).access)
      } else {
        try {
          result = await job(tokens.access)
        } catch (err) {
          if (!current()) return expired
          if (!(err instanceof google.Reauthorize)) throw err
          result = await job((await renew(userId, tokens.access)).access)
        }
      }
      return current() ? result : expired
    } catch (err) {
      return current() ? await degrade(userId, err) : expired
    } finally {
      if (--group.pending === 0 && current()) activeReads.delete(userId)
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
  async function inbox(
    req: FastifyRequest,
    query: Agenda | 'drive' | 'today' | 'week'
  ): Promise<Reading> {
    const {
      user: { id: userId },
      deviceId
    } = await security.principal(req)
    // A different tab may have replaced the session cookie while this inbox was open.
    const expected = req.headers['x-aibo-device']
    if (expected !== undefined && expected !== deviceId) fail(401, 'unauthenticated')
    return read(userId, query)
  }
  app.get('/api/google/agenda', async (req, reply) => {
    const { period } = z.strictObject({ period: periods }).parse(req.query)
    const result = await inbox(req, { period, at: Date.now() })
    if (result.kind !== 'agenda') return respond(reply, result)
    const { timeZone, from, until, items } = result
    return { timeZone, from, until, items }
  })
  app.get('/api/google/calendar', async (req, reply) => {
    const { range } = z
      .strictObject({ range: z.enum(['today', 'week']).default('today') })
      .parse(req.query)
    return respond(reply, await inbox(req, range))
  })
  app.get('/api/google/drive', async (req, reply) => {
    return respond(reply, await inbox(req, 'drive'))
  })
}

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { FastifyReply, FastifyRequest } from 'fastify'
import * as google from '../../../../packages/adapters/src/google/index.ts'
import { sql } from '../../db/connect.ts'
import { fail, type Context } from '../contract.ts'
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

export function installGoogle({ app, db, security }: Context) {
  const config = configuration()
  const crypto = config && vault(config)
  const refreshes = new Map<string, Promise<google.Tokens>>()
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

  async function degrade(userId: string, reply: FastifyReply, err: unknown) {
    if (!(err instanceof google.Reauthorize)) return reply.code(503).send({ code: 'google_unavailable' })
    const spaces = await db.rows<{ workspace_id: string }>(
      sql`SELECT workspace_id FROM workspace_members WHERE user_id=${userId}`
    )
    for (const row of spaces)
      await security.publish({ workspaceId: row.workspace_id, userId }, { type: 'google:reauth' })
    return reply.code(409).send({ code: 'google_reauth' })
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
      return reply.redirect('/')
    } catch (err) {
      return degrade(user.id, reply, err)
    }
  })
  async function read(
    req: FastifyRequest,
    reply: FastifyReply,
    job: (access: string, config: google.Config) => Promise<unknown>
  ) {
    const { user } = await security.principal(req)
    if (!config) return disabled(reply)
    try {
      const { tokens } = await load(user.id)
      if (tokens.expires <= Date.now() + 60000)
        return await job((await renew(user.id, tokens.access)).access, config)
      try {
        return await job(tokens.access, config)
      } catch (err) {
        if (!(err instanceof google.Reauthorize)) throw err
        return await job((await renew(user.id, tokens.access)).access, config)
      }
    } catch (err) {
      return degrade(user.id, reply, err)
    }
  }
  app.get('/api/google/calendar', async (req, reply) => {
    const { range } = z
      .strictObject({ range: z.enum(['today', 'week']).default('today') })
      .parse(req.query)
    return read(req, reply, (access, config) => google.calendar(access, range, config.timeZone))
  })
  app.get('/api/google/drive', async (req, reply) => read(req, reply, google.drive))
}

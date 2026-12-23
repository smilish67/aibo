import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import multipart from '@fastify/multipart'
import { ZodError } from 'zod'
import { sql } from '../db/connect.ts'
import type { Database } from '../db/connect.ts'
import type { Context, Module } from './contract.ts'
import { fail } from './contract.ts'
import { installLanguage } from './language.ts'
import { startLife } from './life.ts'
import { protocolVersion } from '@aibo/protocol'

export async function createApp(
  db: Database,
  modules: Module[] = [],
  dataRoot = process.env.DATA_ROOT ?? './data'
) {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: false })
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } })
  await app.register(multipart, { limits: { fileSize: 32 * 1024 * 1024, files: 1, fields: 10 } })
  // Never echo request bodies, framework errors or database diagnostics.
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ code: 'invalid_input' })
    const err = error as { statusCode?: number; code?: string; extra?: Record<string, unknown> }
    const status = err.statusCode ?? 500
    if (status >= 400 && status < 500)
      return reply.code(status).send({ code: err.code ?? 'invalid_request', ...err.extra })
    // Service unavailability is actionable in the shells. Forward only stable codes,
    // never an upstream response body, host error, token or stack trace.
    if ([502, 503, 504].includes(status) && err.code && /^[a-z][a-z0-9_]{1,63}$/.test(err.code))
      return reply.code(status).send({ code: err.code })
    return reply.code(500).send({ code: 'internal_error' })
  })
  app.get('/health', async (_req, reply) => {
    try {
      const row = await db.one<{ count: number }>(
        sql`SELECT CAST(count(*) AS INTEGER) AS count FROM aibo_migrations`
      )
      if (!row?.count) throw Error('No migrations')
      return {
        status: 'ok',
        database: db.dialect,
        migrations: Number(row.count),
        protocol: protocolVersion
      }
    } catch {
      return reply.code(503).send({ status: 'unavailable' })
    }
  })
  const deny = async () => fail(503, 'security_not_ready')
  const ctx: Context = {
    app,
    db,
    dataRoot,
    hooks: {},
    security: { actor: deny, principal: deny, guard: deny, publish: deny, challenge: deny }
  }
  startLife(app)
  installLanguage(ctx)
  for (const install of modules) await install(ctx)
  app.addHook('onClose', async () => db.close())
  return app
}

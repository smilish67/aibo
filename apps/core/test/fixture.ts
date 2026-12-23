import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import type { TestContext } from 'node:test'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import type { Actor, Context, Module } from '../src/contract.ts'
import { fail } from '../src/contract.ts'
import type { ServerEvent } from '@aibo/protocol'

/** A private, disposable principal for isolated service tests. No production registration. */
export async function fixture(t: TestContext, modules: Module[], directory?: string, testUrl?: string) {
  const data = directory ?? (await mkdtemp(join(tmpdir(), 'aibo-test-')))
  const db = await connect(testUrl ?? 'sqlite::memory:')
  const actor: Actor = {
    user: { id: randomUUID(), name: 'Owner', email: 'owner@example.invalid' },
    deviceId: randomUUID(),
    role: 'owner',
    workspaceId: randomUUID()
  }
  const w = actor.workspaceId,
    u = actor.user.id,
    p = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${u},${testUrl ? u + '@example.invalid' : actor.user.email},'Owner','!')`
  )
  await db.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${w},'Aibo',${testUrl ? w : 'aibo'})`)
  await db.rows(sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${u},'owner')`)
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${p},${w},'DR','드래곤')`
  )
  let ctx!: Context
  const events: ServerEvent[] = []
  const app = await createApp(
    db,
    [
      async (c) => {
        ctx = c
        c.security = {
          principal: async () => actor,
          actor: async (_req, id, write, pid) => {
            if (id !== w || (write && actor.role === 'guest') || (pid && pid !== p))
              fail(403, 'forbidden')
            // A scoped test actor can move to another simulated device. Give
            // each such device a revocable session like a production login.
            await db.rows(sql`INSERT INTO auth_sessions(token_hash,user_id,device_id,expires_at)
              VALUES(${'fixture-' + actor.deviceId},${actor.user.id},${actor.deviceId},${new Date(Date.now() + 3600000).toISOString()})
              ON CONFLICT(token_hash) DO NOTHING`)
            return actor
          },
          publish: async (_audience, event) => {
            events.push(event)
          },
          guard: async (_a, input) => {
            if (input.tier === 2) fail(409, 'approval_required')
          },
          challenge: async () => fail(409, 'approval_required')
        }
      },
      ...modules
    ],
    data
  )
  t.after(async () => {
    await app.close()
    if (!directory) await rm(data, { recursive: true, force: true })
  })
  return { app, db, actor, ctx, events, data, w, u, p, base: '/api/workspaces/' + w }
}

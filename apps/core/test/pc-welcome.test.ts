import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installConversation } from '../src/assistant/conversation.ts'
import type { Context } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'

const secret = () => randomBytes(32).toString('hex')
const account = () => ({ name: '검수', email: randomUUID() + '@test.invalid', password: secret() })
const cookie = (token?: string) => ({ cookie: 'aibo_session=' + token })

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-welcome-'))
  const servers: { close(): Promise<void> }[] = []
  t.after(async () => {
    for (const app of servers) await app.close()
    await rm(root, { recursive: true, force: true })
  })
  return async (onPC?: boolean) => {
    const db = await connect('sqlite:' + join(root, 'test.sqlite'))
    // Stand in for the private utility bootstrap only. The security module,
    // routes, credential checks and SQLite transactions are the real ones.
    const native = {
      run: async (_action: string): Promise<{ state: string; token?: string }> => {
        throw Error('No native capability')
      }
    }
    let ctx!: Context
    const app = await createApp(
      db,
      [
        async ({ app }) => {
          if (onPC !== undefined) app.decorate('pcWelcome', native)
        },
        installSecurity,
        async (c) => {
          ctx = c
          installConversation(c)
        }
      ],
      root
    )
    servers.push(app)
    await app.ready()
    return { app, db, ctx, run: native.run }
  }
}

test('hosted Core has no PC route or header-based access', async (t) => {
  const { app, db } = await (await fixture(t))()
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const headers = { 'x-aibo-local': secret() }
  assert.equal((await fetch(origin + '/api/auth/pc-welcome', { method: 'POST', headers })).status, 404)
  assert.equal((await fetch(origin + '/api/auth/me', { headers })).status, 401)
  assert.equal(await db.one(sql`SELECT 1 FROM users`), undefined)
})

test('the owner of this PC enters without a password, always as the same person', async (t) => {
  const open = await fixture(t)
  const first = await open(true)
  assert.equal((await first.run('status')).state, 'new')
  assert.equal((await first.run('continue')).state, 'unavailable')
  const made = await Promise.all([first.run('create'), first.run('create')])
  assert.deepEqual(
    made.map((r) => r.state),
    ['ready', 'ready']
  )
  const headers = cookie(made[1].token)
  const { user, deviceId } = (await first.app.inject({ url: '/api/auth/me', headers })).json()
  assert.equal((await first.db.rows(sql`SELECT id FROM users`)).length, 1)
  const spaces = (await first.app.inject({ url: '/api/workspaces', headers })).json()
  assert.deepEqual(
    spaces.map((w: { role: string }) => w.role),
    ['owner']
  )
  // Somewhere to work is ready, and pressing twice did not make two of them.
  const work = async (app: typeof first.app, h: typeof headers) =>
    (await app.inject({ url: '/api/workspaces/' + spaces[0].id + '/projects', headers: h }))
      .json()
      .map((p: { name: string }) => p.name)
  assert.deepEqual(await work(first.app, headers), ['내 작업'])
  // The door stays private: nothing about it answers over HTTP.
  assert.equal(
    (await first.app.inject({ method: 'POST', url: '/api/auth/pc-welcome', headers })).statusCode,
    404
  )
  for (const password of ['', secret()])
    assert.notEqual(
      (
        await first.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: user.email, password }
        })
      ).statusCode,
      200
    )
  await first.app.close()

  const second = await open(false)
  assert.equal((await second.run('status')).state, 'returning')
  const again = cookie((await second.run('continue')).token)
  const me = (await second.app.inject({ url: '/api/auth/me', headers: again })).json()
  assert.equal(me.user.id, user.id)
  assert.notEqual(me.deviceId, deviceId)
  assert.deepEqual(await work(second.app, again), ['내 작업'])
  assert.equal((await second.app.inject({ url: '/api/auth/me', headers })).statusCode, 401)
})

test('a profile made with an email and password opens as its first account', async (t) => {
  const open = await fixture(t)
  const before = await open()
  const register = async (payload: ReturnType<typeof account>) =>
    (await before.app.inject({ method: 'POST', url: '/api/auth/register', payload })).json().user.id
  const owner = await register(account())
  await register(account())
  await before.app.close()
  const { app, run } = await open(false)
  const headers = cookie((await run('continue')).token)
  assert.equal((await app.inject({ url: '/api/auth/me', headers })).json().user.id, owner)
})

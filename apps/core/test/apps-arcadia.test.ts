import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import type { Actor, Context } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installApps } from '../src/apps/index.ts'
import { runScheduledApps } from '../src/apps/runtime.ts'
import { assistant } from '../src/assistant/index.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { runDreaming } from '../src/arcadia/memory.ts'
import { localDay } from '../src/apps/clock.ts'

process.env.AIBO_TIMEZONE = 'Asia/Seoul'
const at = new Date('2038-05-01T18:00:12Z')
const rule = '항상 결과를 요약해 줘'
async function server(data: string) {
  const db = await connect(process.env.AIBO_TRACK_G_TEST_DB || 'sqlite:' + join(data, 'shared.db'))
  let ctx!: Context
  const app = await createApp(
    db,
    [
      installSecurity,
      installDesk,
      assistant({}, async () => null),
      installApps,
      installArcadia,
      async (c) => {
        ctx = c
      }
    ],
    data
  )
  await app.ready()
  return { app, ctx, db }
}
async function appendTurns(ctx: Context, actor: Actor, projectId: string) {
  await Promise.all(
    Array.from({ length: 12 }, () =>
      ctx.hooks.transcript!(actor, 'shared', { role: 'user', projectId, text: rule })
    )
  )
}
async function tick(ctx: Context) {
  const scheduled = await runScheduledApps(ctx, at)
  const claimed = await runDreaming(ctx, at)
  return { scheduled, claimed }
}

// Exercise two actual Core processes, independent pools, a shared data volume
// and the real membership/guard implementation. No listener or public network.
if (process.argv.includes('--replica')) {
  const { app, ctx } = await server(process.argv.at(-1)!)
  process.send!('ready')
  const [{ actor, projectId }] = await once(process, 'message')
  await appendTurns(ctx, actor, projectId)
  process.send!('written')
  await once(process, 'message')
  const result = await tick(ctx)
  await app.close()
  process.send!(result)
  process.disconnect()
} else
  test(
    'two Core processes share append locks, schedule claims and approved memory',
    { timeout: 30000 },
    async (t) => {
      const data = await mkdtemp(join(tmpdir(), 'aibo-replicas-'))
      const { app, ctx, db } = await server(data)
      const child = fork(fileURLToPath(import.meta.url), ['--replica', data], {
        execArgv: ['--import', 'tsx']
      })
      const done = once(child, 'exit')
      t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill()
        await done
        await app.close()
        await rm(data, { recursive: true, force: true })
      })
      const receive = async () =>
        Promise.race([
          once(child, 'message').then(([v]) => v),
          done.then(() => {
            throw Error('replica exited early')
          })
        ])
      assert.equal(await receive(), 'ready')
      const account = await app.inject({
        url: '/api/auth/register',
        method: 'POST',
        payload: {
          email: randomUUID() + '@example.invalid',
          name: '테스트',
          password: randomBytes(20).toString('hex')
        }
      })
      assert.equal(account.statusCode, 200)
      const headers = { cookie: account.cookies[0].name + '=' + account.cookies[0].value }
      const w = (await app.inject({ url: '/api/workspaces', headers })).json()[0].id
      const actor: Actor = { ...account.json(), workspaceId: w, role: 'owner' }
      const base = '/api/workspaces/' + w
      const post = async (path: string, payload: object) => {
        const res = await app.inject({ url: base + path, headers, method: 'POST', payload })
        assert.equal(res.statusCode, 200, path)
        return res.json()
      }
      const p = (await post('/projects', { name: '시험', keyPrefix: 'GT' })).id
      await post('/projects/' + p + '/instructions', {
        projectId: p,
        id: randomUUID(),
        prompt: '5분마다 API 비용을 확인하는 도구를 만들어 줘'
      })
      const [card] = (await app.inject({ url: base + '/projects/' + p + '/board', headers })).json()
      assert.equal(card.cardType, 'artifact')
      const { id } = (await ctx.hooks.promote!(actor, p, card.id)) as { id: string }
      assert.equal((await app.inject(base + '/apps')).statusCode, 401)
      assert.equal((await app.inject(base + '/arcadia/notes')).statusCode, 401)
      const settings = await app.inject({
        url: base + '/apps/' + id + '/kv',
        headers,
        method: 'PATCH',
        payload: { daily_limit_usd: 60 }
      })
      assert.equal(settings.json().daily_limit_usd, 60)
      const first = receive()
      child.send({ actor, projectId: p })
      await appendTurns(ctx, actor, p)
      assert.equal(await first, 'written')
      const log = await readFile(
        join(data, 'arcadia', w, actor.user.id, 'transcripts', localDay(new Date()), 'shared.jsonl'),
        'utf8'
      )
      assert.equal(
        new Set(
          log
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line).nonce)
        ).size,
        24
      )
      const second = receive()
      child.send('tick')
      const [a, b] = await Promise.all([tick(ctx), second])
      assert.equal(a.scheduled + b.scheduled, 1)
      assert.notEqual(a.claimed, b.claimed)
      assert.equal((await done)[0], 0)
      const qs = (await app.inject({ url: base + '/arcadia/questions', headers })).json()
      assert.equal(qs.length, 1)
      assert.equal(qs[0].status, 'pending')
      assert.equal(await ctx.hooks.context!(actor), '')
      await post('/arcadia/questions/' + qs[0].id, { decision: 'accept' })
      assert.ok((await ctx.hooks.context!(actor)).includes(rule))
      assert.equal(
        (await db.one(sql`SELECT last_status FROM global_apps WHERE id=${id}`))?.last_status,
        'no_data'
      )
      const result = await post('/mcp', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_daily_spend' }
      })
      assert.equal(result.result.structuredContent.daily_limit_usd, 60)
    }
  )

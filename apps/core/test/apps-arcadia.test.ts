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
import { insertCard } from '../src/desk/board.ts'
import { installWork } from '../src/work/index.ts'
import { installApps } from '../src/apps/index.ts'
import { runScheduledApps } from '../src/apps/runtime.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Arguments, Decision } from '../src/assistant/toolkit.ts'
import { fixture } from './fixture.ts'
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
      assistant(
        {},
        async () => null,
        async () => ({
          name: 'artifact',
          args: { kind: 'tool', metric: 'spend', title: '지출 점검', cron: '*/5 * * * *' }
        })
      ),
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
      ctx.hooks.transcript!(actor, 'shared', {
        role: 'user',
        projectId,
        text: rule,
        bindCandidate: (offer: import('../src/arcadia/files.ts').Nominate) => offer('summary')
      })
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
} else {
  test('artifact decisions isolate personal sources, query current issues and reject invalid drafts', async (t) => {
    const script: Decision[] = []
    let syntheses = 0
    const companion = assistant(
      {},
      async (_actor, input) => {
        syntheses++
        assert.equal(input.purpose, 'artifact')
        assert.equal(input.history.length, 0)
        assert.equal(input.context, '')
        return null
      },
      async () => script.shift()
    )
    const { app, actor, db, p, base, ctx } = await fixture(t, [
      installDesk,
      installWork,
      companion,
      installApps
    ])
    const root = base + '/projects/' + p
    async function api(url: string, payload?: object) {
      const result = await app.inject({ method: payload ? 'POST' : 'GET', url, payload })
      assert.equal(result.statusCode, 200)
      return result.json()
    }
    function ask(args: Arguments<'artifact'>, blockIds: string[] = []) {
      script.push({ name: 'artifact', args })
      return api(root + '/instructions', {
        id: randomUUID(),
        projectId: p,
        prompt: '이번 결과',
        blockIds
      })
    }
    for (const cron of [undefined, 'invalid', '*/7 * * * *']) {
      const result = await ask({ kind: 'tool', metric: 'progress', title: '진행률', cron })
      assert.match(result.text, /주기/)
    }
    await ask({ kind: 'tool', title: '미지정', cron: '0 9 * * *' })
    await ask({ kind: 'subtitle', title: '자막', body: '00:00:01,000 -->' })
    assert.deepEqual(await api(root + '/board'), [])

    const issue = await api(root + '/issues', { title: '인쇄 확인', dueDate: '2040-06-01' })
    const output = { kind: 'document', title: '현황' } as const
    await ask({ ...output, source: 'issues' })
    const [report] = await api(root + '/board')
    assert.ok(report.payload.text.includes(issue.issueKey + ' · 인쇄 확인'))
    assert.ok(report.payload.text.includes(issue.dueDate))
    assert.equal(report.personal, undefined)
    const privateCard = await insertCard(db, actor, p, {
      cardType: 'material',
      personal: true,
      payload: { title: '개인 메모', text: '공유 제외' }
    })
    const selection = [report.id, privateCard.id]
    const reply = await ask({ ...output, source: 'selection' }, selection)
    const derived = (await api(root + '/board')).find((c: { id: string }) => c.id === reply.links[0].id)
    assert.equal(derived.personal, true)
    assert.ok(derived.payload.text.includes('공유 제외'))
    assert.equal(syntheses, 1)

    await ask({ kind: 'tool', title: '진행률', metric: 'progress', cron: '*/15 * * * *' })
    const [tool] = await api(base + '/apps/catalog')
    assert.equal(tool.schedule, '*/15 * * * *')
    assert.deepEqual(await api(base + '/apps'), [])
    const card = (await api(root + '/board')).find(
      (c: { payload: { manifest?: unknown } }) => c.payload.manifest
    )
    const { id } = (await ctx.hooks.promote!(actor, p, card.id)) as { id: string }
    const at = new Date('2040-06-01T09:15:03Z')
    assert.equal(await runScheduledApps(ctx, at), 1)
    assert.equal(await runScheduledApps(ctx, at), 0)
    assert.deepEqual(await api(base + '/apps/' + id + '/kv'), { progress_ratio: 0 })
    const completed = (await api(root + '/states')).find(
      (s: { stateGroup: string }) => s.stateGroup === 'completed'
    )
    await api(root + '/issues', { title: '출력', stateId: completed.id })
    assert.equal(await runScheduledApps(ctx, new Date(at.getTime() + 900000)), 1)
    assert.deepEqual(await api(base + '/apps/' + id + '/kv'), { progress_ratio: 1 / 2 })
  })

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
      const request = {
        projectId: p,
        id: randomUUID(),
        prompt: '5분마다 API 비용을 확인하는 도구를 만들어 줘'
      }
      const instructions = '/projects/' + p + '/instructions'
      const saved = await post(instructions, request)
      assert.deepEqual(await post(instructions, request), saved)
      const cards = (await app.inject({ url: base + '/projects/' + p + '/board', headers })).json()
      assert.equal(cards.length, 1)
      const [card] = cards
      assert.equal(card.cardType, 'artifact')
      assert.equal(saved.links[0].id, card.id)
      assert.equal(card.payload.manifest.schedule, '*/5 * * * *')
      assert.deepEqual((await app.inject({ url: base + '/apps', headers })).json(), [])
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
}

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sql } from '../db/connect.ts'
import { installApps } from '../src/apps/index.ts'
import { checkDefinition } from '../src/apps/checks.ts'
import { randomUUID } from 'node:crypto'
import { runScheduledApps } from '../src/apps/runtime.ts'
import { localDay } from '../src/apps/clock.ts'
import { installDesk } from '../src/desk/index.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import type { AppManifest } from '@aibo/protocol'
import { fixture } from './fixture.ts'
import type { GuardInput } from '../src/contract.ts'

const doc = readFileSync(new URL('../../../docs/AIBO-HANDOVER-SPEC.md', import.meta.url), 'utf8')
const manifest = JSON.parse(doc.split('## 7. ')[1].split('```')[1])

test('Core startup triggers both background jobs in the configured local minute', async (t) => {
  const previous = process.env.AIBO_TIMEZONE
  process.env.AIBO_TIMEZONE = 'America/New_York'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = previous
  })
  const at = new Date('2036-01-01T08:00:12Z')
  t.mock.timers.enable({ apis: ['Date'], now: at })
  const { app, ctx, db, p, u, actor, base } = await fixture(t, [installApps, installArcadia])
  await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
    VALUES('watchdog',${p},'artifact',${JSON.stringify({ manifest })},0,0,${u})`)
  await ctx.hooks.promote!(actor, p, 'watchdog')
  for (const session of ['first', 'second'])
    await ctx.hooks.transcript!(actor, session, {
      role: 'user',
      projectId: p,
      bindCandidate: (offer: import('../src/arcadia/files.ts').Nominate) => offer('summary'),
      text: '항상 문장을 짧게 써 줘'
    })
  await app.ready()
  const [job] = (await app.inject(base + '/apps')).json()
  assert.equal(job.lastRunAt, at.toISOString())
  assert.equal(job.lastStatus, 'no_data')
  const [question] = (await app.inject(base + '/arcadia/questions')).json()
  assert.equal(question.shownDate, '2036-01-01')
  assert.equal(question.status, 'pending')
  assert.equal(await ctx.hooks.context!(actor), '')
})

async function setup(t: TestContext) {
  const f = await fixture(t, [installApps, installDesk])
  const { actor, ctx, p, app, base } = f
  // Finish the startup minute tick before the fixture promotes its first app.
  await app.ready()
  const guards: GuardInput[] = []
  ctx.security.guard = async (_actor, input) => {
    guards.push(input)
  }
  const artifact = async (spec: object, cardType = 'artifact') => {
    // Deliberately corrupted definitions can only be seeded internally.
    const id = randomUUID()
    await f.db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
      VALUES(${id},${p},${cardType},${JSON.stringify({ manifest: spec })},0,0,${actor.user.id})`)
    return id
  }
  const block = await artifact(manifest)
  const promote = (id = block) => ctx.hooks.promote!(actor, p, id)
  const registered = (await promote()) as { id: string }
  const path = base + '/apps/' + registered.id
  const api = async (
    suffix: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' = 'GET',
    payload?: object
  ) => app.inject({ method, url: path + suffix, payload })
  return { ...f, path, guards, api, block, promote, artifact, id: registered.id }
}

test('§7 registered manifest only, DB card scope, idempotent promotion, no script execution', async (t) => {
  // It says our words, in the language of whoever looks. All else is as the document has it.
  const { manifest: ours } = checkDefinition('spend', manifest.name, manifest.schedule)
  const wordless = ({ mcpTools, mobileSheet, ...rest }: AppManifest) => ({
    ...rest,
    tools: mcpTools.map(({ name }) => name),
    widgets: mobileSheet.widgets.map(({ label: _, ...widget }) => widget)
  })
  assert.deepEqual(wordless(ours), wordless(manifest))
  const { app, base, id, ctx, block, actor, p, promote, artifact, db, events } = await setup(t)
  const list = async () => (await app.inject(base + '/apps')).json()
  const expected = {
    id,
    slug: manifest.id,
    name: manifest.name,
    manifest: ours,
    enabled: true,
    lastRunAt: null,
    lastStatus: null
  }
  assert.deepEqual(await list(), [expected])
  assert.deepEqual(await promote(), expected)
  assert.ok(events.some((e) => e.type === 'app:changed' && e.appId === id))
  await assert.rejects(promote(await artifact(manifest, 'material')), { code: 'artifact_not_found' })
  for (const bad of [
    { entrypoint: './uploaded.ts' },
    { schedule: '*/7 * * * *' },
    { id: 'unknown' },
    { mcpTools: [...manifest.mcpTools, { name: 'exec', description: '실행' }] }
  ]) {
    await assert.rejects(promote(await artifact({ ...manifest, ...bad })), { code: 'unregistered_app' })
  }
  await assert.rejects(promote(await artifact(manifest)), { code: 'app_already_registered' })
  await assert.rejects(ctx.hooks.promote!(actor, 'foreign', block))
  await assert.rejects(ctx.hooks.promote!({ ...actor, workspaceId: 'other' }, p, block))
  await assert.rejects(ctx.hooks.promote!({ ...actor, role: 'guest' }, p, block))
  await db.rows(sql`UPDATE board_cards SET payload_json='{}' WHERE id=${block}`)
  await assert.rejects(promote())
  assert.deepEqual(await list(), [expected])
  assert.equal((await app.inject('/api/workspaces/wrong/apps/' + id + '/kv')).statusCode, 403)
})

test('mobile sheet limits, owner snapshot, read-only spend, manual check, notifications and role checks', async (t) => {
  const { api, actor, guards, app, base, events, id, db } = await setup(t)
  assert.deepEqual((await api('/kv')).json(), { daily_limit_usd: 50, spend_ratio: null })
  assert.equal((await api('/tools/run_cost_check', 'POST', {})).json().status, 'no_data')
  for (const payload of [
    {},
    { daily_limit_usd: 19 },
    { daily_limit_usd: 21 },
    { daily_limit_usd: 85 },
    { daily_limit_usd: '50' },
    { spend_ratio: 1 },
    { daily_limit_usd: 25, extra: true }
  ])
    assert.equal((await api('/kv', 'PATCH', payload)).statusCode, 400)
  const data = { date: localDay(new Date()), providers: { first: 10.25, second: 14.75 } }
  assert.equal((await api('/spend', 'PUT', { ...data, date: '2000-01-01' })).statusCode, 400)
  assert.equal((await api('/spend', 'PUT', data)).json().spend_ratio, 0.5)
  assert.deepEqual((await api('/kv', 'PATCH', { daily_limit_usd: 25 })).json(), {
    daily_limit_usd: 25,
    spend_ratio: 1
  })
  const before = events.length
  const response = await api('/tools/get_daily_spend', 'POST', {})
  assert.equal(guards.at(-1)?.tier, 0)
  assert.equal(events.length, before)
  assert.deepEqual(response.json(), {
    ...data,
    totalUsd: 25,
    daily_limit_usd: 25,
    spend_ratio: 1,
    status: 'over_limit'
  })
  assert.equal((await api('/tools/run_cost_check', 'POST', {})).statusCode, 200)
  assert.equal(guards.at(-1)?.tier, 1)
  assert.deepEqual(events.at(-1), { type: 'app:changed', appId: id })
  const row = (await app.inject(base + '/apps')).json()[0]
  assert.equal(row.lastStatus, 'over_limit')
  assert.ok(Date.parse(row.lastRunAt))
  assert.equal(
    (await db.one(sql`SELECT value_json FROM global_app_kv WHERE app_id=${id} AND key='spend_ratio'`))
      ?.value_json,
    '1'
  )
  actor.role = 'member'
  assert.equal((await api('/spend', 'PUT', data)).statusCode, 403)
  actor.role = 'guest'
  assert.equal((await api('/kv', 'PATCH', { daily_limit_usd: 20 })).statusCode, 403)
  assert.equal((await api('/tools/get_daily_spend', 'POST', {})).statusCode, 200)
  assert.equal((await api('/tools/run_cost_check', 'POST', {})).statusCode, 403)
})

test('MCP JSON-RPC and HTTP use the same registered, gated tools and empty argument schemas', async (t) => {
  const { app, base, api, actor, guards } = await setup(t)
  const rpc = async (method: string, params: object = {}) =>
    (
      await app.inject({
        url: base + '/mcp',
        method: 'POST',
        payload: { jsonrpc: '2.0', id: 1, method, params }
      })
    ).json()
  assert.ok((await rpc('initialize')).result.capabilities.tools)
  assert.equal(
    (await api('/mcp', 'POST', { jsonrpc: '2.0', method: 'notifications/initialized' })).statusCode,
    202
  )
  assert.equal((await rpc('unexpected')).error.code, -32601)
  const list = await rpc('tools/list')
  assert.equal(list.id, 1)
  assert.deepEqual(
    list.result.tools.map((v: { name: string }) => v.name),
    ['get_daily_spend', 'run_cost_check']
  )
  assert.equal(
    (await rpc('tools/call', { name: 'run_cost_check', arguments: {} })).result.structuredContent.status,
    'no_data'
  )
  assert.equal(guards.at(-1)?.tier, 1)
  assert.equal((await rpc('tools/call', { name: 'get_daily_spend' })).result.isError, false)
  assert.equal(guards.at(-1)?.tier, 0)
  assert.equal((await rpc('tools/call', { name: 'exec' })).error.code, -32602)
  assert.equal(
    (await rpc('tools/call', { name: 'run_cost_check', arguments: { tier: 0 } })).error.code,
    -32602
  )
  assert.equal((await api('/tools/run_cost_check', 'POST', { tier: 0 })).statusCode, 400)
  assert.equal((await api('/tools/exec', 'POST', {})).statusCode, 404)
  actor.role = 'guest'
  assert.equal((await rpc('tools/list')).result.tools.length, 1)
  assert.equal((await rpc('tools/call', { name: 'run_cost_check' })).error.code, -32602)
  actor.role = 'owner'
  assert.equal((await api('', 'PATCH', { enabled: false })).statusCode, 200)
  assert.deepEqual((await rpc('tools/list')).result.tools, [])
  assert.equal((await api('/tools/run_cost_check', 'POST', {})).statusCode, 409)
})

test('cron fires on five-minute boundaries, deduplicates, and respects disablement and revoked owners', async (t) => {
  const { api, ctx, db, actor, events } = await setup(t)
  const tick = (minute: number) => runScheduledApps(ctx, new Date(Date.UTC(2035, 2, 1, 12, minute, 21)))
  assert.equal(await tick(4), 0)
  const before = events.length
  assert.equal(
    (await Promise.all([tick(5), tick(5), tick(5)])).reduce((a, b) => a + b),
    1
  )
  assert.equal(events.length, before + 1)
  assert.equal(await tick(5), 0)
  assert.equal(await tick(10), 1)
  await api('', 'PATCH', { enabled: false })
  assert.equal(await tick(15), 0)
  await api('', 'PATCH', { enabled: true })
  await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${actor.user.id}`)
  assert.equal(await tick(20), 0)
})

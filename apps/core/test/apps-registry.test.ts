import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { sql } from '../db/connect.ts'
import { appsModule, installApps } from '../src/apps/index.ts'
import { Registry, type Builtin } from '../src/apps/registry.ts'
import { production, runScheduledApps } from '../src/apps/runtime.ts'
import { costWatchdog } from '../src/apps/worker.ts'
import { fixture } from './fixture.ts'

// No such module exists. Only this test supplies an implementation for this manifest.
const probe: Builtin = {
  manifest: {
    id: 'probe',
    name: '시험',
    version: '2.0.0',
    schedule: '*/3 * * * *',
    entrypoint: './probe.mjs',
    mcpTools: [
      { name: 'advance', description: '증가' },
      { name: 'inspect', description: '조회' }
    ],
    mobileSheet: {
      widgets: [
        { type: 'slider', key: 'increment', min: 1, max: 3, step: 1 },
        { type: 'progress', key: 'ratio', label: '진행률' },
        { type: 'action', tool: 'advance', label: '실행' }
      ]
    }
  },
  initial: { increment: 1, counter: 0 },
  settings: z.strictObject({ increment: z.int().min(1).max(3) }),
  widgets: ({ increment, counter }) => ({ increment, ratio: Number(counter) / 10 }),
  scheduledTool: 'advance',
  tools: {
    advance: {
      tier: 1,
      run({ increment, counter }) {
        return {
          data: { status: 'advanced' },
          updates: { counter: Number(counter) + Number(increment) }
        }
      }
    },
    inspect: { tier: 0, run: ({ counter }) => ({ data: { status: 'read', counter } }) }
  }
}

test('production pins §7 and registration rejects ambiguous names or missing policies', () => {
  assert.throws(() => production.resolve(probe.manifest), { code: 'unregistered_app' })
  const padded = { ...costWatchdog.manifest, name: costWatchdog.manifest.name + ' ' }
  assert.throws(() => production.resolve(padded), { code: 'unregistered_app' })
  assert.throws(() => new Registry([probe, probe]), /Duplicate app id/)
  const alias = { ...probe, manifest: { ...probe.manifest, id: 'alias' } }
  assert.throws(() => new Registry([probe, alias]), /Duplicate MCP tool/)
  assert.throws(() => new Registry([{ ...probe, tools: {} }]), /policy/)
  assert.throws(() => new Registry([{ ...probe, scheduledTool: 'inspect' }]), /scheduled tool/)
})

test('empty workspaces never inherit runtime examples. Only actually emitted registered manifests may be promoted', async (t) => {
  for (const [install, expected] of [
    [installApps, [costWatchdog.manifest]],
    [appsModule(new Registry([costWatchdog, probe])), [costWatchdog.manifest, probe.manifest]]
  ] as const) {
    const { app, actor, base, events, db, p } = await fixture(t, [install])
    const url = base + '/apps/catalog'
    assert.deepEqual((await app.inject({ url })).json(), [])
    for (const manifest of [costWatchdog.manifest, probe.manifest])
      await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
      VALUES(${manifest.id},${p},'artifact',${JSON.stringify({ manifest })},0,0,${actor.user.id})`)
    actor.role = 'guest'
    const response = await app.inject({ url })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), expected)
    assert.deepEqual((await app.inject({ url: base + '/apps' })).json(), [])
    assert.deepEqual(events, [])
    assert.equal((await app.inject({ url: '/api/workspaces/other/apps/catalog' })).statusCode, 403)
    assert.equal((await app.inject({ url, method: 'POST' })).statusCode, 404)
  }
})

async function setup(t: TestContext) {
  const at = (minute: number) => new Date(Date.UTC(2035, 1, 1, 12, minute, 5))
  t.mock.timers.enable({ apis: ['Date'], now: at(1) })
  const registry = new Registry([costWatchdog, probe])
  const f = await fixture(t, [appsModule(registry)])
  const { actor, ctx, app, db, p, w, base } = f
  await app.ready()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES('member','member@example.invalid','회원','!')`
  )
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},'member','member')`
  )
  async function promote({ manifest }: Builtin) {
    await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
      VALUES(${manifest.id},${p},'artifact',${JSON.stringify({ manifest })},0,0,${actor.user.id})`)
    const { id } = (await ctx.hooks.promote!(actor, p, manifest.id)) as { id: string }
    return id
  }
  const watch = await promote(costWatchdog)
  actor.user.id = 'member'
  actor.role = 'member'
  const id = await promote(probe)
  const tick = (minute: number) => runScheduledApps(ctx, at(minute), registry)
  const api = (
    id: string,
    suffix: string,
    method: 'GET' | 'PATCH' | 'POST' | 'PUT' = 'GET',
    payload?: object
  ) => app.inject({ url: base + (id ? '/apps/' + id : '') + suffix, method, payload })
  const rpc = async (id: string, name?: string, extras = {}) =>
    (
      await api(id, '/mcp', 'POST', {
        jsonrpc: '2.0',
        id: 1,
        method: name ? 'tools/call' : 'tools/list',
        params: { name, ...extras }
      })
    ).json()
  const tools = async (id = '') =>
    (await rpc(id)).result.tools.map((tool: { name: string }) => tool.name)
  const history: [string, unknown][] = []
  ctx.hooks.transcript = async (_, session, event) => {
    history.push([session, event.text])
  }
  return { ...f, id, watch, api, rpc, tools, history, tick, at }
}

test('app and workspace scopes expose only promoted tools and apply server tiers and KV schemas', async (t) => {
  const { id, watch, api, rpc, tools, history, actor, ctx, u } = await setup(t)
  assert.deepEqual(await tools(), ['get_daily_spend', 'run_cost_check', 'advance', 'inspect'])
  assert.deepEqual(await tools(id), ['advance', 'inspect'])
  assert.deepEqual(await tools(watch), ['get_daily_spend', 'run_cost_check'])
  assert.equal((await rpc(watch, 'advance')).error.code, -32602)
  assert.equal((await api(id, '/tools/run_cost_check', 'POST', {})).statusCode, 404)
  assert.equal((await api(id, '/tools/constructor', 'POST', {})).statusCode, 404)
  assert.equal((await rpc(id, 'advance', { tier: 0 })).error.code, -32602)
  for (const input of [
    { increment: 4 },
    { counter: 100 },
    { increment: 2, ratio: 1 },
    { daily_limit_usd: 50 }
  ])
    assert.equal((await api(id, '/kv', 'PATCH', input)).statusCode, 400)
  assert.equal((await api(watch, '/kv', 'PATCH', { increment: 2 })).statusCode, 400)
  const oversized = { padding: 'x'.repeat(16384) }
  assert.equal((await api(id, '/kv', 'PATCH', oversized)).statusCode, 413)
  assert.equal((await api('', '/mcp', 'POST', oversized)).statusCode, 413)
  assert.deepEqual((await api(id, '/kv', 'PATCH', { increment: 2 })).json(), { increment: 2, ratio: 0 })
  const tiers: number[] = []
  ctx.security.guard = async (_, input) => {
    tiers.push(input.tier)
  }
  assert.equal(
    (await rpc('', 'advance', { _meta: { tier: 0 } })).result.structuredContent.status,
    'advanced'
  )
  assert.equal((await rpc(id, 'inspect')).result.structuredContent.counter, 2)
  assert.deepEqual(tiers, [1, 0])
  assert.deepEqual(history, [
    [id, 'advance advanced'],
    [id, 'inspect read']
  ])
  assert.deepEqual((await api(id, '/kv')).json(), { increment: 2, ratio: 0.2 })
  assert.deepEqual((await api(watch, '/kv')).json(), { daily_limit_usd: 50, spend_ratio: null })
  actor.user.id = u
  actor.role = 'owner'
  assert.equal((await api(id, '/spend', 'PUT', {})).statusCode, 404)
})

test('independent schedules claim one execution per app and preserve private state and history', async (t) => {
  const { id, watch, api, history, tick, at, actor, ctx, p } = await setup(t)
  assert.equal(await tick(3), 1)
  assert.equal(await tick(5), 1)
  assert.deepEqual(history, [
    [id, 'advance advanced'],
    [watch, 'run_cost_check no_data']
  ])
  const claims = await Promise.all([tick(15), tick(15), tick(15)])
  assert.equal(
    claims.reduce((a, b) => a + b),
    2
  )
  assert.equal(await tick(15), 0)
  assert.equal(history.length, 4)
  await ctx.hooks.promote!(actor, p, probe.manifest.id)
  assert.deepEqual((await api(id, '/kv')).json(), { increment: 1, ratio: 0.2 })
  const apps = (await api('', '/apps')).json()
  assert.deepEqual(
    apps.map((a: { lastStatus: string }) => a.lastStatus),
    ['no_data', 'advanced']
  )
  assert.ok(apps.every((a: { lastRunAt: string }) => a.lastRunAt === at(15).toISOString()))
  // The fixture clock is still at minute 1. A delayed manual run must not undo minute 15.
  assert.equal((await api(id, '/tools/advance', 'POST', {})).statusCode, 200)
  assert.equal(await tick(15), 0)
})

test('only promoter or owner toggles apps, disabled and demoted apps cannot run in background', async (t) => {
  const { id, watch, api, rpc, tools, actor, db, tick, history, u } = await setup(t)
  const toggle = (appId: string, enabled: boolean) => api(appId, '', 'PATCH', { enabled })
  assert.equal((await toggle(watch, false)).statusCode, 403)
  assert.equal((await toggle(id, false)).statusCode, 200)
  assert.deepEqual(await tools(), ['get_daily_spend', 'run_cost_check'])
  assert.equal((await api(id, '/kv', 'PATCH', { increment: 3 })).statusCode, 409)
  assert.equal((await api(id, '/tools/advance', 'POST', {})).statusCode, 409)
  assert.equal(await tick(3), 0)
  actor.user.id = u
  actor.role = 'owner'
  assert.equal((await toggle(id, true)).statusCode, 200)
  await db.rows(sql`UPDATE workspace_members SET role='guest' WHERE user_id='member'`)
  actor.user.id = 'member'
  actor.role = 'guest'
  assert.deepEqual(await tools(), ['get_daily_spend', 'inspect'])
  assert.equal((await rpc(id, 'advance')).error.code, -32602)
  assert.equal((await api(id, '/tools/advance', 'POST', {})).statusCode, 403)
  assert.equal((await toggle(id, false)).statusCode, 403)
  assert.equal(await tick(6), 0)
  assert.equal((await rpc(id, 'inspect')).result.structuredContent.counter, 0)
  assert.deepEqual(history, [])
})

test('a modified stored entrypoint never runs or interferes with another app’s scheduled execution', async (t) => {
  const { id, watch, api, tools, db, tick, history } = await setup(t)
  const altered = { ...probe.manifest, entrypoint: './changed.mjs' }
  await db.rows(sql`UPDATE global_apps SET manifest_json=${JSON.stringify(altered)} WHERE id=${id}`)
  assert.equal((await api(id, '/tools/advance', 'POST', {})).statusCode, 422)
  assert.equal((await api(id, '/kv')).statusCode, 422)
  assert.deepEqual(await tools(watch), ['get_daily_spend', 'run_cost_check'])
  assert.equal(await tick(15), 1)
  assert.deepEqual(history, [[watch, 'run_cost_check no_data']])
})

test('a disable between guard and execution cancels the write and transcript', async (t) => {
  const { id, db, ctx, tick, history, api } = await setup(t)
  ctx.security.guard = async () => {
    await db.rows(sql`UPDATE global_apps SET enabled=0 WHERE id=${id}`)
  }
  assert.equal(await tick(3), 0)
  assert.deepEqual(history, [])
  assert.deepEqual((await api(id, '/kv')).json(), { increment: 1, ratio: 0 })
  const stored = await db.one(
    sql`SELECT enabled,last_run_at,last_status FROM global_apps WHERE id=${id}`
  )
  assert.deepEqual(stored, { enabled: 0, last_run_at: null, last_status: null })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from '../../../apps/core/db/connect.ts'
import { runScheduledApps } from '../../../apps/core/src/apps/runtime.ts'
import { fixture, button, client, submitted, watchdog } from './fixture.mjs'

test('T5.1 · 보드 승격 → 5분 예약 실행 → MCP → 모바일 한도 및 즉시 점검', async (t) => {
  const { api, root, project, projectId, ctx, home, day, at, desktop, mobile, visitor } = await fixture(
    t,
    [watchdog]
  )
  const spec = await readFile(new URL('../../../docs/AIBO-HANDOVER-SPEC.md', import.meta.url), 'utf8')
  const manifest = JSON.parse(spec.split('## 7. ')[1].split('```')[1])
  // The definition is in English since the app speaks four languages. What the specification says
  // in Korean is what somebody who chose Korean reads on the screens below.
  const own = JSON.parse(
    await readFile(new URL('../../../apps/core/src/apps/manifest.json', import.meta.url), 'utf8')
  )
  manifest.mcpTools.forEach((tool, i) => (tool.description = own.mcpTools[i].description))
  const said = manifest.mobileSheet.widgets.map((widget, i) => {
    const label = widget.label
    if (label) widget.label = own.mobileSheet.widgets[i].label
    return label
  })
  const { page, ws } = await desktop()
  const list = () => api(root + '/apps')
  const rpc = async (method, params) => {
    const packet = await api(root + '/mcp', 'POST', { jsonrpc: '2.0', id: 1, method, params })
    assert.equal(packet.jsonrpc, '2.0')
    assert.equal(packet.id, 1)
    assert.ok(packet.result)
    return packet.result
  }
  const input = page.getByLabel('아이보에게 질문')
  await input.fill('“' + manifest.name + '”이라는 이름으로 5분마다 API 비용을 확인하는 도구를 만들어 줘')
  const created = await submitted(page, project + '/instructions', () => input.press('Enter'))
  const board = await api(project + '/board')
  assert.equal(board.length, 1)
  const [card] = board
  assert.equal(card.cardType, 'artifact')
  assert.deepEqual(card.payload.manifest, manifest)
  assert.ok(
    created.links?.some((l) => l.kind === 'board' && l.projectId === projectId && l.id === card.id)
  )
  await page.locator('[data-result=board]').waitFor()
  assert.deepEqual(await list(), [])
  assert.deepEqual((await rpc('tools/list')).tools, [])
  const [sent, changed] = await Promise.all([
    ws.waitForEvent('framesent', (f) => JSON.parse(f.payload).type === 'canvas:promote_artifact'),
    ws.waitForEvent('framereceived', (f) => JSON.parse(f.payload).type === 'app:changed'),
    button(page, '전역 앱 승격').click()
  ])
  assert.deepEqual(JSON.parse(sent.payload), {
    type: 'canvas:promote_artifact',
    projectId,
    blockId: card.id
  })
  const { appId } = JSON.parse(changed.payload)
  const path = root + '/apps/' + appId
  assert.deepEqual(await list(), [
    {
      id: appId,
      slug: manifest.id,
      name: manifest.name,
      manifest,
      enabled: true,
      lastRunAt: null,
      lastStatus: null
    }
  ])

  const providers = { sample_a: 20, sample_b: 25 }
  await api(path + '/spend', 'PUT', { date: day, providers })
  assert.equal(await runScheduledApps(ctx, at('02:54')), 0)
  assert.equal((await list())[0].lastRunAt, null)
  const due = at('02:55')
  assert.equal(await runScheduledApps(ctx, due), 1)
  assert.equal(await runScheduledApps(ctx, due), 0)
  const [scheduled] = await list()
  assert.equal(scheduled.lastRunAt, due.toISOString())
  assert.equal(scheduled.lastStatus, 'ok')
  t.mock.timers.setTime(+at('02:56'))
  const { tools } = await rpc('tools/list')
  assert.deepEqual(
    tools.map(({ name, description }) => ({ name, description })),
    manifest.mcpTools
  )
  for (const { name } of tools) {
    const result = await rpc('tools/call', { name, arguments: {} })
    assert.equal(result.isError, false)
    assert.deepEqual(result.structuredContent, {
      date: day,
      providers,
      totalUsd: 45,
      daily_limit_usd: 50,
      spend_ratio: 0.9,
      status: 'ok'
    })
  }
  assert.equal((await list())[0].lastRunAt, at('02:56').toISOString())
  const anonymous = client(await visitor())
  await anonymous(root + '/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 401)
  await anonymous(path + '/kv', 'GET', undefined, 401)

  t.mock.timers.setTime(+at('02:57'))
  const { page: phone } = await mobile()
  await button(phone, '오늘').tap()
  await phone.getByRole('button', { name: /API 비용 워치독/ }).tap()
  const sheet = phone.locator('.sheet')
  await sheet.getByRole('heading', { name: manifest.name }).waitFor()
  const slider = sheet.getByRole('slider', { name: '일일 한도 (USD)' })
  await sheet.getByText(said[0], { exact: true }).waitFor()
  await sheet.getByText('90%', { exact: true }).waitFor()
  assert.equal(await slider.inputValue(), '50')
  // Tap one step below the midpoint of the §7 range (20..80, step 5).
  const { width, height } = await slider.boundingBox()
  const values = await submitted(
    phone,
    path + '/kv',
    () => slider.tap({ position: { x: (width * 5) / 12, y: height / 2 } }),
    'PATCH'
  )
  assert.deepEqual(values, { daily_limit_usd: 45, spend_ratio: 1 })
  await sheet.getByText('100%', { exact: true }).waitFor()
  assert.deepEqual(await api(path + '/kv'), values)
  const result = await submitted(phone, path + '/tools/run_cost_check', () =>
    button(sheet, said.at(-1)).tap()
  )
  assert.equal(result.status, 'over_limit')
  await sheet.getByRole('status').filter({ hasText: '한도 도달' }).waitFor()
  const [manual] = await list()
  assert.equal(manual.lastStatus, 'over_limit')
  assert.equal(manual.lastRunAt, at('02:57').toISOString())
  const stored = await ctx.db.one(sql`SELECT source_artifact_id, manifest_json, last_status,
    last_run_at, value_json FROM global_apps JOIN global_app_kv ON app_id = id
    WHERE id = ${appId} AND key = 'daily_limit_usd'`)
  assert.equal(stored.source_artifact_id, card.id)
  assert.deepEqual(JSON.parse(stored.manifest_json), manifest)
  assert.equal(stored.last_status, manual.lastStatus)
  assert.equal(stored.last_run_at, manual.lastRunAt)
  assert.equal(JSON.parse(stored.value_json), 45)
  const transcript = await readFile(join(home, 'transcripts', day, appId + '.jsonl'), 'utf8')
  assert.ok(!transcript.includes('sample_a'))
  assert.deepEqual(
    transcript
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).text),
    ['run_cost_check ok', 'get_daily_spend ok', 'run_cost_check ok', 'run_cost_check over_limit']
  )
})

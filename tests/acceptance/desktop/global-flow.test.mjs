import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { runDreaming } from '../../../apps/core/src/arcadia/memory.ts'
import { button, fixture, submitted } from '../memory/fixture.mjs'

async function local(t) {
  const f = await fixture(t)
  const { page } = await f.desktop()
  const { origin } = new URL(page.url())
  await page.context().route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  // Same edition marker as the local desktop package. No provider or native bridge.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    })
    observer.observe(document, { childList: true })
  })
  await page.context().routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (socket) => socket.close()
  )
  let providerCalls = 0
  await page.context().route('**/api/google/**', (route) => {
    providerCalls++
    return route.abort()
  })
  t.after(() => assert.equal(providerCalls, 0))
  await page.reload()
  await page.locator('.d-network.online').waitFor({ state: 'attached' })
  await page.setViewportSize({ width: 600, height: 400 })
  const nav = (section) => page.getByTestId('nav-' + section)
  const stage = page.locator('.d-global')
  const ask = (prompt) =>
    f.api(f.project + '/instructions', 'POST', { projectId: f.projectId, id: randomUUID(), prompt })
  return { ...f, page, nav, stage, ask }
}

test('Inbox counts only visible requests, opens the linked session and rejects once across a delayed refresh', async (t) => {
  const { page, nav, ctx, projectId, api, root, ask, stage } = await local(t)
  const other = await api(root + '/projects', 'POST', { name: '이전 자료', keyPrefix: 'OLD' })
  const actor = { ...(await api('/api/auth/me')), workspaceId: root.split('/').at(-1), role: 'owner' }
  await assert.rejects(
    ctx.security.guard(actor, {
      projectId: other.id,
      tier: 2,
      action: 'fixture.review',
      label: '이전 요청'
    }),
    { code: 'approval_required' }
  )
  await ctx.db.rows(sql`UPDATE projects SET archived_at='2036-02-02' WHERE id=${other.id}`)
  await page.reload()
  await page.locator('.d-network.online').waitFor({ state: 'attached' })
  await api(root + '/projects', 'POST', { name: '기획실', keyPrefix: 'NEW' })
  const { anchorId } = await ask('문서 점검 작업을 시작해 줘')
  await page.locator('[data-card-id="' + anchorId + '"]').waitFor()
  await page.getByTestId('project-switch-new').click()
  await expect(page.getByTestId('project-switch-new')).toHaveAttribute('aria-current', 'true')
  await ctx.security.challenge(actor, {
    projectId,
    anchorId,
    deviceId: actor.deviceId,
    label: '점검 요청',
    inject: async () => assert.fail('Unexpected injection')
  })
  await nav('inbox').click()
  await expect(stage.getByText('점검 요청')).toBeVisible()
  await expect(stage).not.toContainText('이전 요청')
  const badge = nav('inbox').locator('em')
  await expect(badge).toHaveText('1')
  await button(stage, '기획실만 보기').click()
  await expect(stage).not.toContainText('점검 요청')
  await expect(stage).toContainText('필터를 해제하면')
  await expect(badge).toHaveText('1')
  await button(stage, '기획실만 보기').press('Enter')
  await button(stage, '인수 시험 · 세션 보기').press('Enter')
  await expect(page.getByTestId('project-switch-qa')).toHaveAttribute('aria-current', 'true')
  await page.locator('[data-card-id="' + anchorId + '"][data-spotlight]').waitFor()
  const challengePath = '**' + root + '/challenges'
  await page.route(challengePath, (route) =>
    route.fulfill({ status: 503, json: { code: 'unavailable' } })
  )
  await nav('inbox').press('Enter')
  await expect(stage.getByRole('status')).toContainText('연결')
  await expect(stage.getByText('점검 요청')).toBeVisible()
  await page.unroute(challengePath)
  await button(stage, '다시 시도').click()
  await expect(button(stage, '인수 시험 · 세션 보기')).toBeVisible()
  const [request] = await api(root + '/challenges')
  let posts = 0
  const hold = Promise.withResolvers()
  await page.route('**/approvals/' + request.approvalId, async (route) => {
    posts++
    await hold.promise
    await route.continue()
  })
  try {
    await button(stage, '거절').click()
    await expect(button(stage, '승인')).toBeDisabled()
    await page.keyboard.press('Enter')
  } finally {
    hold.resolve()
  }
  await expect(stage).toContainText('처리할 요청이 없습니다.')
  await expect(badge).toHaveCount(0)
  assert.equal(posts, 1)
  assert.deepEqual(await api(root + '/challenges'), [])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tab', { name: '보드' })).toHaveAttribute('aria-selected', 'true')
})

test('Approval turns into one device challenge and expires without leaving the badge or input behind', async (t) => {
  const { ctx, root, api, ask, page, projectId, stage, nav } = await local(t)
  const actor = { ...(await api('/api/auth/me')), workspaceId: root.split('/').at(-1), role: 'owner' }
  const { anchorId } = await ask('초안 확인 작업을 시작해 줘')
  await page.locator('[data-card-id="' + anchorId + '"]').waitFor()
  await ctx.security.challenge(actor, {
    projectId,
    anchorId,
    deviceId: actor.deviceId,
    label: '검토 요청',
    inject: async () => assert.fail('Unexpected injection')
  })
  await nav('inbox').click()
  const badge = nav('inbox').locator('em')
  await expect(badge).toHaveText('1')
  const [request] = await api(root + '/challenges')
  await submitted(page, root + '/approvals/' + request.approvalId, () =>
    button(stage, '승인').press('Enter')
  )
  await expect(stage.getByLabel('인증번호')).toHaveCount(1)
  await expect(button(stage, '승인')).toHaveCount(0)
  await expect(badge).toHaveText('1')
  t.mock.timers.tick(121000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(stage).toContainText('처리할 요청이 없습니다.')
  await expect(stage.getByLabel('인증번호')).toHaveCount(0)
  await expect(badge).toHaveCount(0)
})

test('Arcadia keeps the decision final through slow reads and reconciles a second window on return', async (t) => {
  const { page, nav, ctx, at, ask, root, api, stage, desktop } = await local(t)
  const path = root + '/arcadia/questions'
  const rule = '앞으로 한국어로 알려 줘'
  const later = '항상 요약을 먼저 보여 줘'
  for (const text of [rule, rule, later, later]) await ask(text)
  const night = at('03:00')
  await runDreaming(ctx, night)
  const [q] = await api(path)
  await nav('arcadia').press('Enter')
  await expect(stage.getByRole('article')).toHaveCount(1)
  await stage.getByText('근거 기록 2건 보기').click()
  await expect(stage.getByRole('article').getByRole('listitem')).toHaveCount(2)
  const hold = Promise.withResolvers()
  await page.route('**' + path, async (route) => {
    await hold.promise
    await route.continue()
  })
  try {
    await submitted(page, path + '/' + q.id, () => button(stage, '규칙으로 저장').press('Enter'))
    await expect(stage).toContainText('인수 시험 · ' + rule)
    await expect(stage.getByRole('article')).toHaveCount(0)
  } finally {
    hold.resolve()
  }
  await expect(stage).toContainText('새 질문이 없습니다.')
  night.setUTCDate(night.getUTCDate() + 1)
  await runDreaming(ctx, night)
  await expect(stage.getByRole('article')).toContainText(later)
  const [next] = await api(path)
  const { page: peer } = await desktop()
  await peer.getByTestId('nav-arcadia').click()
  await submitted(peer, path + '/' + next.id, () => button(peer, '넘기기').click())
  await expect(peer.locator('.d-global')).toContainText('새 질문이 없습니다.')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(stage).toContainText('새 질문이 없습니다.')
  await page.keyboard.press('Escape')
  await nav('arcadia').click()
  await expect(stage).toContainText('새 질문이 없습니다.')
  await expect(stage.getByRole('region', { name: '확인한 규칙' }).getByRole('listitem')).toHaveCount(1)
})

test('Arcadia explains superseded evidence, allows dismissal and never promotes the old preference', async (t) => {
  const { nav, stage, ctx, ask, at, api, root } = await local(t)
  const rule = '항상 회의는 월요일'
  await ask(rule)
  await ask(rule)
  await runDreaming(ctx, at('03:00'))
  await nav('arcadia').click()
  await expect(stage.getByRole('article')).toContainText(rule)
  await ask('변경: 회의는 화요일')
  await button(stage, '규칙으로 저장').click()
  await expect(stage.getByRole('alert')).toContainText('근거가 달라져')
  await expect(button(stage, '규칙으로 저장')).toBeDisabled()
  await button(stage, '넘기기').press('Enter')
  await expect(stage).toContainText('새 질문이 없습니다.')
  assert.equal((await api(root + '/arcadia/questions'))[0].status, 'dismissed')
  assert.equal((await api(root + '/arcadia/index')).contentMd, '')
})

test('Local Apps promotes a real project check and recovers from no issues and a failed run', async (t) => {
  const { page, nav, root, api, stage, project } = await local(t)
  await nav('apps').click()
  await button(stage, '프로젝트 보드 열기').press('Enter')
  const composer = page.getByLabel('아이보에게 질문')
  await composer.fill('“작업 현황”으로 15분마다 이슈 완료율을 확인하는 도구를 만들어 줘')
  await submitted(page, project + '/instructions', () => composer.press('Enter'))
  await button(page, '전역 앱 승격').click()
  await expect.poll(async () => (await api(root + '/apps')).length).toBe(1)
  const [app] = await api(root + '/apps')
  const path = root + '/apps/' + app.id
  const tool = path + '/tools/' + app.manifest.mcpTools[0].name
  await nav('apps').press('Enter')
  const run = button(stage, '지금 확인')
  assert.equal((await submitted(page, tool, () => run.click())).status, 'no_data')
  await expect(stage).toContainText('집계할 이슈가 없습니다.')
  await expect(stage).not.toContainText('정산')
  await expect(stage).toContainText('15분마다')
  await api(project + '/issues', 'POST', { title: '교정' })
  await page.route(
    '**' + tool,
    (route) => route.fulfill({ status: 503, json: { code: 'unavailable' } }),
    { times: 1 }
  )
  await run.click()
  await expect(stage.getByRole('alert')).toContainText('연결')
  await expect(run).toBeEnabled()
  assert.equal((await submitted(page, tool, () => run.press('Enter'))).total, 1)
  await expect(stage.getByRole('alert')).toHaveCount(0)
  await expect(stage.getByRole('status')).toContainText('1건 중 0건 완료')
  await expect(stage.getByRole('progressbar')).toHaveAttribute('value', '0')
  await page.keyboard.press('Escape')
  await nav('apps').click()
  await expect(stage).toContainText('이슈 완료율 0%')
  await expect(page.getByTestId('right-amadeus-panel')).toBeVisible()
  await api(root + '/projects', 'POST', { name: '두 번째', keyPrefix: 'TWO' })
  await page.getByTestId('project-switch-two').click()
  await nav('apps').click()
  await expect(run).toBeEnabled()
  await button(stage, '두 번째만 보기').click()
  await expect(stage).toContainText('이 프로젝트에서 승격한 앱이 없습니다.')
  await expect(run).toHaveCount(0)
  await button(stage, '프로젝트 보드 열기').click()
  await expect(page.getByTestId('project-switch-two')).toHaveAttribute('aria-current', 'true')
})

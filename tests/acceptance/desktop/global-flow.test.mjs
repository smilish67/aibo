import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { checkDefinition } from '../../../apps/core/src/apps/checks.ts'
import { evidence, noted, quoteOf } from '../../../apps/core/src/arcadia/journal.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { createAnchor } from '../../../apps/core/src/desk/tabs.ts'
import { button, submitted } from '../memory/fixture.mjs'
import { desktop } from './fixture.mjs'

async function local(t) {
  // Keep challenge expiry on an isolated clock across windows.
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  const at = (time) => new Date(day + 'T' + time + ':00+09:00')
  t.mock.timers.enable({ apis: ['Date'], now: at('02:51') })
  const f = await desktop(t, undefined, { empty: true })
  const { ctx } = f
  const { page, ws: root, response } = f
  const api = (path, method = 'GET', data) => f.api(path, data, method)
  const projectId = await f.project('인수 시험', 'QA')
  const project = root + '/projects/' + projectId
  await page.clock.setFixedTime(new Date())
  const errors = []
  page.context().on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/auth/'))
      errors.push('second authentication')
  })
  t.after(() => assert.deepEqual(errors, []))
  const peer = async () => {
    const other = await page.context().newPage()
    other.on('pageerror', (e) => errors.push(e.name))
    await other.clock.setFixedTime(new Date())
    await other.goto(page.url())
    await other.locator('.d-network.online').waitFor()
    return { page: other }
  }
  // Same edition marker as the local desktop package. No external provider or native bridge.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    })
    observer.observe(document, { childList: true })
  })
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
  const person = async () => ({
    ...(await api('/api/auth/me')),
    workspaceId: root.split('/').at(-1),
    role: 'owner'
  })
  /** A session that waits for the person, as the board shows it. */
  const session = async (title) => {
    const actor = await person()
    const { id } = await createAnchor(ctx, actor, projectId, { title, goalPrompt: title })
    await page.locator('[data-card-id="' + id + '"]').waitFor()
    return id
  }
  return { api, projectId, project, root, ctx, at, page, nav, stage, person, session, desktop: peer }
}

test('Inbox counts only visible requests, opens the linked session and rejects once across a delayed refresh', async (t) => {
  const { page, nav, ctx, projectId, api, root, person, session, stage } = await local(t)
  const other = await api(root + '/projects', 'POST', { name: '이전 자료', keyPrefix: 'OLD' })
  const actor = await person()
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
  const anchorId = await session('문서 점검')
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
  await expect(stage).toContainText('이 프로젝트에는 없어요')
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
  await expect(stage).toContainText('기다리는 일이 없어요')
  await expect(badge).toHaveCount(0)
  assert.equal(posts, 1)
  assert.deepEqual(await api(root + '/challenges'), [])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tab', { name: '보드' })).toHaveAttribute('aria-selected', 'true')
})

test('Approval turns into one device challenge and expires without leaving the badge or input behind', async (t) => {
  const { ctx, root, api, person, session, page, projectId, stage, nav } = await local(t)
  const actor = await person()
  const anchorId = await session('초안 확인')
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
  await expect(stage).toContainText('기다리는 일이 없어요')
  await expect(stage.getByLabel('인증번호')).toHaveCount(0)
  await expect(badge).toHaveCount(0)
})

test('On a PC, Arcadia asks, shows what it rests on, forgets and takes a night back', async (t) => {
  // The memory folder belongs to the PC edition, which Core knows by its token.
  process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
  t.after(() => delete process.env.AIBO_DESKTOP_TOKEN)
  const { page, nav, ctx, person, stage } = await local(t)
  const memory = memoryOf(ctx, await person())
  await memory.save({
    title: '저장은 SQLite',
    kind: 'decision',
    body: '혼자 쓴다. [[배포]]',
    everywhere: true
  })
  await memory.save({ title: '배포', kind: 'decision', body: '금요일에 낸다.', everywhere: true })
  await memory.save({ title: '밤에 배운 것', kind: 'lesson', body: '짧게 답한다.', everywhere: true })
  const said = { day: '2026-12-20', time: '09:05' }
  await memory.journal(said.day, '## 09:05 기록실\n' + noted('asked', '결론부터 말해 줘'))
  await memory.saveDream({
    date: '2026-12-21',
    digest: '하나를 새로 정리했어요.',
    changes: [{ op: 'save', title: '밤에 배운 것', because: '기록', after: '짧게 답한다.' }],
    question: {
      text: '늘 결론부터 말할까요?',
      note: { title: '결론 먼저', kind: 'preference', body: '결론부터 말한다.', everywhere: true },
      seen: [evidence(said, quoteOf('결론부터 말해 줘'))],
      status: 'pending'
    }
  })
  await nav('arcadia').press('Enter')
  const list = stage.getByLabel('기억 목록')
  await expect(list.getByRole('button', { name: '저장은 SQLite' })).toBeVisible()
  const card = stage.getByRole('group', { name: '아침 질문' })
  await button(card, '왜요?').press('Enter')
  await card.getByRole('button', { name: /결론부터 말해 줘/ }).press('Enter')
  const record = stage.getByRole('region', { name: '지난 기록' })
  await expect(record.locator('[data-lit]')).toBeFocused()
  await button(record, '뒤로').press('Enter')
  await expect(card.getByRole('button', { name: /결론부터 말해 줘/ })).toBeFocused()
  await button(card, '네, 늘 그렇게').click()
  await expect(list.getByRole('button', { name: '결론 먼저' })).toBeVisible()
  await expect(card).toHaveCount(0)

  await stage.getByLabel('기억 찾기').fill('금요일')
  await expect(list.getByRole('button', { name: '저장은 SQLite' })).toHaveCount(0)
  await list.getByRole('button', { name: '배포' }).click()
  const note = stage.getByRole('region', { name: '배포' })
  await expect(note.getByRole('button', { name: '저장은 SQLite' })).toBeVisible()
  // Nothing was seen of it, so there is no empty list.
  await expect(note.getByRole('list', { name: '본 것' })).toHaveCount(0)
  await note.getByText('금요일에 낸다.').click()
  await note.getByLabel('기억 내용').fill('월요일에 낸다.')
  // Escape leaves the text, then the panel, and only then the room.
  await page.keyboard.press('Escape')
  await expect(note.getByText('금요일에 낸다.')).toBeVisible()
  await note.getByText('금요일에 낸다.').click()
  await note.getByLabel('기억 내용').fill('목요일에 낸다.')
  await page.keyboard.press('Control+Enter')
  await expect(note.getByText('목요일에 낸다.')).toBeVisible()
  await button(note, '잊기').click()
  await expect(note).toHaveCount(0)
  await button(page, '실행 취소').click()
  await expect
    .poll(async () => (await memory.list()).find((m) => m.title === '배포')?.body)
    .toBe('목요일에 낸다.')

  await stage.getByLabel('기억 찾기').fill('')
  await stage.getByRole('button', { name: /밤사이/ }).click()
  await button(stage, '되돌리기').click()
  await expect(list.getByRole('button', { name: '밤에 배운 것' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(stage.getByRole('region', { name: '밤사이 정리한 것' })).toHaveCount(0)
  await expect(list).toBeVisible()

  // What Aibo only guesses says why, and waits for a word of the person.
  await memory.guess(
    { title: '비교는 표로', kind: 'preference', body: '비교는 표로 보여 준다.', everywhere: true },
    undefined,
    ['2026-12-22 17:52 ‘요금 비교’ 문서를 고침 · 뺀 글 “긴 설명”', '2026-12-23 09:10 “표만 줘”']
  )
  await page.reload()
  await nav('arcadia').click()
  const row = list.getByRole('button', { name: '비교는 표로' })
  await expect(row).toContainText('짐작')
  await row.click()
  const guess = stage.getByRole('region', { name: '비교는 표로' })
  await expect(guess.getByRole('list', { name: '본 것' })).toContainText('뺀 글 “긴 설명”')
  await expect(guess).toContainText('1번 더 보이면 쓰기 시작해요')
  await button(guess, '아니에요').click()
  await expect(row).toHaveCount(0)
  await button(page, '실행 취소').click()
  await row.click()
  await button(guess, '맞아요').click()
  await expect(row).not.toContainText('짐작')
  await expect(button(guess, '잊기')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tab', { name: '보드' })).toBeVisible()
})

test('Local Apps promotes a real project check and recovers from no issues and a failed run', async (t) => {
  const { page, nav, root, api, stage, project, projectId, person, ctx } = await local(t)
  await nav('apps').click()
  await expect(stage).toContainText('때맞춰 할 일을 말해 주세요')
  await page.keyboard.press('Escape')
  // Earlier versions of Aibo made such cards from a request, and people still have them.
  const actor = await person()
  const { manifest } = checkDefinition('progress', '작업 현황', '*/15 * * * *')
  const made = await insertCard(ctx.db, actor, projectId, {
    id: randomUUID(),
    cardType: 'artifact',
    payload: { title: '작업 현황', artifactType: 'tool', manifest }
  })
  await announceCard(ctx, actor, made)
  const [artifact] = await api(project + '/board')
  assert.equal(artifact.cardType, 'artifact')
  await button(page, '전역 앱 승격').click()
  await expect.poll(async () => (await api(root + '/apps')).length).toBe(1)
  const [app] = await api(root + '/apps')
  const source = await ctx.db.one(sql`SELECT source_artifact_id FROM global_apps WHERE id=${app.id}`)
  assert.equal(source.source_artifact_id, artifact.id)
  const path = root + '/apps/' + app.id
  const tool = path + '/tools/' + app.manifest.mcpTools[0].name
  await nav('apps').press('Enter')
  const run = button(stage, '지금 확인')
  assert.equal((await submitted(page, tool, () => run.click())).status, 'no_data')
  await expect(stage).toContainText('집계할 이슈가 없어요.')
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
  await expect(stage).toContainText('이 프로젝트에는 없어요')
  await expect(run).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('project-switch-two')).toHaveAttribute('aria-current', 'true')
})

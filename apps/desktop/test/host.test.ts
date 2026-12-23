import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { connect, sql } from '../../core/db/connect.ts'
import { createApp } from '../../core/src/app.ts'
import { installSecurity } from '../../core/src/security/index.ts'
import { installDesk } from '../../core/src/desk/index.ts'
import { installApps } from '../../core/src/apps/index.ts'
import { installArcadia } from '../../core/src/arcadia/index.ts'
import { runDreaming } from '../../core/src/arcadia/memory.ts'
import type { Planner } from '../../core/src/assistant/brain-tools.ts'
import { nominate, script, submitted, watchdog } from '../../../tests/acceptance/memory/fixture.mjs'
import { assistant as assistantModule } from '../../core/src/assistant/index.ts'
import { installWork } from '../../core/src/work/index.ts'
import { installCharacters } from '../../core/src/characters/index.ts'
import type { Context, Actor } from '../../core/src/contract.ts'
import { AppManifest, type BoardCard } from '@aibo/protocol'

test('§9 · desktop production build, Core and native BlockSuite', { timeout: 60000 }, async (t) => {
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  t.mock.timers.enable({ apis: ['Date'], now: new Date(day + 'T02:51:00+09:00') })
  const data = await mkdtemp(join(tmpdir(), 'aibo-desktop-'))
  let selectionReady!: () => void
  const selection = new Promise<void>((resolve) => {
    selectionReady = resolve
  })
  let core!: Context, actor!: Actor
  let selected: string[] = []
  const review = '두 자료 모두 첫 줄과 다음 줄이 같아요.'
  let scope: string | undefined
  const inspectSelection: Planner = async (user, turn) => {
    actor = user
    scope = turn.scope
    assert.ok(scope)
    assert.equal(turn.selected, 2)
    assert.ok(turn.execute)
    const reviewed = await turn.execute({ name: 'review', args: { source: 'selection' } })
    assert.equal(reviewed.status, 'result')
    assert.equal(reviewed.evidence?.excerpts.length, 2)
    assert.ok(reviewed.evidence.excerpts.every((s) => s.includes('첫 줄')))
    await turn.execute({ name: 'show', args: { index: 2 } })
    return { name: 'reply', text: review }
  }
  const start: Planner = async (_, turn) => {
    assert.equal(turn.scope, scope)
    assert.ok(turn.execute)
    const progress = await turn.execute({ name: 'speak', args: { text: '문서 점검을 시작할게요.' } })
    assert.equal(progress.status, 'playing')
    return { name: 'work', args: { action: 'start', source: 'latest' } }
  }
  const decide = script(t, [
    inspectSelection,
    start,
    watchdog,
    nominate('length', '짧게 답할게요.'),
    nominate('length', '짧은 문장으로 이어 갈게요.')
  ])
  const app = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installWork,
      installCharacters,
      installDesk,
      installApps,
      installArcadia,
      assistantModule(
        {},
        async () => assert.fail('The agent should compare both sources itself'),
        decide
      ),
      async (ctx) => {
        core = ctx
        const canvas = ctx.hooks.canvas!
        ctx.hooks.canvas = async (a, event) => {
          await canvas(a, event)
          if (event.type === 'canvas:selection_changed' && event.blockIds.length === 2) {
            selected = event.blockIds
            selectionReady()
          }
        }
      }
    ],
    data
  )
  const dist = new URL('../dist/', import.meta.url)
  app.get('/', async (_, reply) =>
    reply
      .type('text/html')
      .send((await readFile(new URL('index.html', dist), 'utf8')).replace('lang="en"', 'lang="ko"'))
  )
  app.get('/assets/:file', async (req, reply) => {
    const { file } = req.params as { file: string }
    if (!/^[\w.-]+\.(css|js)$/.test(file)) return reply.code(404).send()
    return reply
      .type(file.endsWith('css') ? 'text/css' : 'text/javascript')
      .send(await readFile(new URL('assets/' + file, dist)))
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  const page = await browser.newPage({ viewport: { width: 1460, height: 880 }, locale: 'ko-KR' })
  page.setDefaultTimeout(4500)
  t.after(async () => {
    await browser.close()
    await app.close()
    await rm(data, { force: true, recursive: true })
  })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.name))
  let projectId = '',
    terminalActions = 0
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname.endsWith('/google/drive'))
      return route.fulfill({
        json: [{ id: 'source', name: '격리 문서', url: 'https://example.invalid/sheet' }]
      })
    if (url.pathname.endsWith('/terminal/sessions'))
      return route.fulfill({ json: [{ id: 'local', title: '격리 세션' }] })
    if (url.pathname.endsWith('/terminal/sessions/local'))
      return route.fulfill({ json: { text: '', cursor: '0' } })
    if (url.pathname.endsWith('/terminal/sessions/local/input')) {
      const { approvalId, ...payload } = req.postDataJSON()
      try {
        await core.security.guard(actor, {
          projectId,
          tier: 2,
          action: 'test.input',
          label: '테스트 입력 확인',
          payload,
          approvalId
        })
      } catch (error) {
        const e = error as { statusCode: number; code: string; extra?: Record<string, unknown> }
        return route.fulfill({ status: e.statusCode, json: { code: e.code, ...e.extra } })
      }
      terminalActions++
      return route.fulfill({ json: { ok: true } })
    }
    return route.continue()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const title = (s: string) => page.getByTitle(s, { exact: true })
  const tab = (name: string) => page.getByRole('tab', { name, exact: true })
  const field = (s: string) => page.getByLabel(s, { exact: true })
  const cards = page.locator('.d-desk:visible article')
  const dialog = page.getByRole('dialog')
  const active = page.locator('.d-desk:visible')
  async function create(name: string, key: string) {
    await page.locator('nav').getByTitle('프로젝트 만들기').click()
    await field('프로젝트 이름').fill(name)
    await dialog.getByText('고급 옵션', { exact: true }).click()
    await field('이슈 키').fill(key)
    await button('만들기').click()
    await dialog.waitFor({ state: 'hidden' })
    await tab('보드').waitFor()
  }
  async function note(name: string) {
    await button('메모').click()
    await field('메모 내용').fill(name + '\n첫 줄\n다음 줄')
    await button('추가').click()
    await cards.getByText(name, { exact: true }).waitFor()
  }
  const password = randomUUID(),
    email = 'local@example.invalid'
  const seed = await app.inject({
    url: '/api/auth/register',
    method: 'POST',
    payload: { email, password, name: '로컬' }
  })
  assert.equal(seed.statusCode, 200)
  const connected = page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/api/ws')
  await page.goto(origin)
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await button('로그인').click()
  await page.getByText('연결됨', { exact: true }).waitFor()
  await create('문서 작업', 'DOC')
  projectId = (await active.getAttribute('data-project'))!
  await note('작업 초안')
  await note('검토 기록')
  t.diagnostic('Real session login, WS ready, project and two persisted materials')
  const box = (await active.locator('.edgeless').boundingBox())!
  await page.mouse.move(box.x + 8, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(box.x + 660, box.y + 240, { steps: 9 })
  await page.mouse.up()
  const ask = page.getByRole('button', { name: /아이보에게 묻기/ })
  await ask.waitFor()
  await page.locator('.st-refs > span').nth(1).waitFor()
  await cards.evaluateAll((list) =>
    list.forEach((el) => {
      let start = 0
      new MutationObserver(() => {
        if (el.hasAttribute('data-spotlight')) start = performance.now()
        else el.setAttribute('data-duration', String(performance.now() - start))
      }).observe(el, { attributes: true, attributeFilter: ['data-spotlight'] })
    })
  )
  assert.equal(await active.locator('[data-selected]').count(), 2)
  assert.equal(await page.locator('.st-refs > span').count(), 2)
  await selection
  await ask.click()
  await active.locator('[data-spotlight]').waitFor()
  const lit = active.locator('[data-spotlight]')
  assert(await lit.evaluate((el) => el.matches(':focus')))
  assert.equal(selected.length, 2)
  assert.equal(await lit.getAttribute('data-card-id'), selected[1])
  await active.locator('[data-spotlight]').waitFor({ state: 'detached' })
  const elapsed = Math.round(
    Number(await active.locator('[data-duration]').getAttribute('data-duration'))
  )
  assert(elapsed >= 2480 && elapsed < 2900)
  await button('지난 대화').click()
  const replies = page.locator('.d-message:not(.d-mine)')
  assert.equal(await replies.count(), 1)
  await replies.getByText(review, { exact: true }).waitFor()
  await button('지난 대화').click()
  t.diagnostic(
    'Native rubber-band selection, real assistant with scripted planner, WS spotlight ' +
      elapsed +
      ' ms and one deduplicated reply'
  )
  await cards.first().getByRole('button', { name: /열기/ }).click()
  await field('노트 편집').fill('첫 줄\n수정한 줄')
  await button('변경점 보기').click()
  await page.getByText('+ 수정한 줄', { exact: false }).waitFor()
  assert.equal(await page.getByRole('tab').count(), 2)
  await button('변경점 보기').click()
  await title('새 탭').click()
  await button('웹 브라우저').click()
  await field('웹 주소').fill('draft.invalid')
  await create('도구', 'OPS')
  assert.equal(await page.getByRole('tab').count(), 1)
  assert.equal(await page.locator('.st-refs > span').count(), 0)
  await create('디자인', 'UX')
  await title('문서 작업').click()
  assert.equal(await field('웹 주소').inputValue(), 'draft.invalid')
  assert.equal(await page.getByRole('tab').count(), 3)
  await tab('작업 초안').click()
  assert.equal(await field('노트 편집').inputValue(), '첫 줄\n수정한 줄')
  const assistant = await page.locator('.d-assistant').elementHandle()
  await title('메뉴 접기').click()
  assert.equal((await page.locator('.d-rail').boundingBox())!.width, 54)
  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: '통합 검색' }).waitFor()
  await page.keyboard.press('Escape')
  for (const section of ['받은 편지함', '이슈', '채널', '캐릭터제작소', '아르카디아', '전역 앱']) {
    await title(section).click()
    await page.locator('.d-global').waitFor()
    assert(await assistant!.evaluate((el) => el.isConnected))
    await page.keyboard.press('Escape')
    await field('노트 편집').waitFor()
  }
  t.diagnostic(
    'Three isolated projects, background web and note state, inline changes, 54px rail, six global routes, search and Escape'
  )
  await tab('보드').click()
  const instruction = field('아이보에게 질문')
  await instruction.fill('문서 점검 작업을 시작해 줘')
  const ws = '/api/workspaces/' + actor.workspaceId
  const root = ws + '/projects/' + projectId
  const started = await submitted(page, root + '/instructions', () => instruction.press('Enter'))
  assert.ok(started.anchorId)
  await page
    .locator('.d-desk:visible article[data-anchor="' + started.anchorId + '"] [data-action=open]')
    .click()
  await dialog.getByRole('button', { name: '작업 초안' }).click()
  await button('제어권 인수').click()
  await button('제어권 반환').waitFor()
  const panels = page.getByRole('tabpanel')
  assert.equal(await panels.count(), 2)
  assert.equal((await panels.first().boundingBox())!.width, (await panels.last().boundingBox())!.width)
  await button('제어권 반환').click()
  await button('메모').waitFor()
  const [anchor] = await (await page.request.get(origin + root + '/anchors')).json()
  assert.equal(anchor.id, started.anchorId)
  assert.equal(anchor.status, 'active')
  const owner = await page
    .getByRole('tab', { name: '작업 초안' })
    .last()
    .evaluate((el) => getComputedStyle(el.parentElement!).getPropertyValue('--owner'))
  assert.equal(owner, anchor.colorAccent)
  let injected = false
  await core.security.challenge(actor, {
    projectId,
    anchorId: anchor.id,
    deviceId: actor.deviceId,
    label: '격리 인증',
    inject: async (bytes) => {
      injected = bytes.length === 6
    }
  })
  await title('받은 편지함').click()
  await button('승인').click()
  const input = field('인증번호')
  await input.waitFor()
  assert.equal(injected, false)
  await input.evaluate((el: HTMLInputElement) => {
    el.value = String(100000 + Math.floor(Math.random() * 900000))
    el.form!.requestSubmit()
  })
  await input.waitFor({ state: 'hidden' })
  assert(injected)
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '작업 초안' }).last().click()
  await button('세션 완료').click()
  await button('관련 탭 닫기').click()
  await page.waitForFunction(
    () => document.querySelectorAll('.d-desk:not([hidden]) [role=tab]').length === 3
  )
  await tab('보드').click()
  await instruction.fill('5분마다 API 비용을 확인하는 도구를 만들어 줘')
  const session = await core.db.one<{ status: string }>(
    sql`SELECT status FROM session_anchors WHERE id=${anchor.id}`
  )
  assert.equal(session?.status, 'completed')
  const created = await submitted(page, root + '/instructions', () => instruction.press('Enter'))
  const socket = await connected
  const [promotion] = await Promise.all([
    socket.waitForEvent('framereceived', (f) => JSON.parse(String(f.payload)).type === 'app:changed'),
    button('전역 앱 승격').click()
  ])
  const snapshot = await (await page.request.get(origin + root + '/board')).json()
  const tools = (snapshot as BoardCard[]).filter(
    (c) => c.cardType === 'artifact' && c.payload.artifactType === 'tool'
  )
  assert.equal(tools.length, 1)
  assert.equal(created.links[0].id, tools[0].id)
  const manifest = AppManifest.parse(tools[0].payload.manifest)
  assert.equal(manifest.id, 'api-cost-watchdog')
  const appId = JSON.parse(String(promotion.payload)).appId
  const appPath = ws + '/apps/' + appId
  const promoted = await core.db.one<{ source_artifact_id: string }>(
    sql`SELECT source_artifact_id FROM global_apps WHERE id=${appId}`
  )
  assert.equal(promoted?.source_artifact_id, tools[0].id)
  t.diagnostic(
    'Real anchor takeover, return, completion, bulk close and persisted §7 manifest promoted through Core.'
  )
  await page.reload()
  await tab('보드').waitFor()
  assert.equal(await page.getByRole('tab').count(), 3)
  await page.getByText('연결됨', { exact: true }).waitFor()
  const post = async (path: string, data: object) => {
    const r = await page.request.post(origin + path, { data, headers: { origin } })
    assert(r.ok(), 'Fixture creation failed ' + r.status())
    return r.json()
  }
  const issue = await post(root + '/issues', { title: '참조할 이슈' })
  const spotlight = (tabId: string, blockId: string) =>
    core.security.publish(
      { workspaceId: actor.workspaceId, userId: actor.user.id },
      { type: 'aibo:spotlight', projectId, tabId, blockId, durationMs: 2500 }
    )
  await spotlight('issues', issue.id)
  await page.locator('h3.aw-focus').filter({ hasText: '참조할 이슈' }).waitFor()
  await button('보드에 참조 추가').click()
  await active.locator('[data-kind=live_ref]').waitFor()
  await active.locator('[data-kind=live_ref]').click()
  await page.locator('h3.aw-focus').waitFor()
  const room = await post(ws + '/channels', { kind: 'public', projectId, name: 'qa' })
  const msg = await post(ws + '/channels/' + room.id + '/messages', {
    client_msg_id: randomUUID(),
    contentMd: '연결할 메시지'
  })
  await spotlight('channels', msg.id)
  await page.locator('.aw-focus:visible').first().waitFor()
  await title('문서 작업').click()
  await page.getByTestId('project-tab-bar').waitFor()
  await title('새 탭').click()
  await button('터미널').click()
  await field('터미널 세션').selectOption('local')
  await field('명령 입력').fill('fixture')
  await field('명령 입력').press('Enter')
  await button('승인').waitFor()
  assert.equal(terminalActions, 0)
  await button('승인').click()
  await page.getByText('기다리는 일이 없어요').waitFor()
  assert.equal(terminalActions, 1)
  t.diagnostic(
    'Real challenge with ephemeral injection callback, issue and message deep links, approval guard with simulated terminal adapter'
  )
  let executions = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === origin + appPath + '/tools/run_cost_check')
      executions++
  })
  const seedLimit = await page.request.patch(origin + appPath + '/kv', {
    data: { daily_limit_usd: 30 },
    headers: { origin }
  })
  assert.equal(seedLimit.status(), 200)
  const costs = await page.request.put(origin + appPath + '/spend', {
    data: { date: day, providers: { sample: 6 } },
    headers: { origin }
  })
  assert.equal(costs.status(), 200)
  await title('전역 앱').click()
  await page.getByText('오늘 누적 사용량 20%').waitFor()
  await page.getByRole('slider').press('ArrowRight')
  const values = await submitted(page, appPath + '/kv', () => button('저장').click(), 'PATCH')
  await page.getByText('설정을 저장했어요.').waitFor()
  assert.equal(values.daily_limit_usd, 35)
  const checked = await submitted(page, appPath + '/tools/run_cost_check', () =>
    button('지금 즉시 비용 점검 실행').click()
  )
  assert.equal(checked.status, 'ok')
  assert.equal(checked.totalUsd, 6)
  assert.equal(checked.daily_limit_usd, 35)
  await page.getByText('정상', { exact: true }).waitFor()
  await page.getByText(/사용액 6달러/).waitFor()
  assert.equal(executions, 1)
  const rule = '항상 문장을 짧게 써 줘'
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(1000)
    await post(root + '/instructions', { id: randomUUID(), projectId, prompt: rule })
  }
  assert.equal(await runDreaming(core, new Date(day + 'T03:00:00+09:00')), true)
  const questions = ws + '/arcadia/questions'
  const [question] = await (await page.request.get(origin + questions)).json()
  assert.equal(question.proposedRuleMd, rule)
  await title('아르카디아').click()
  const accepted = await submitted(page, questions + '/' + question.id, () =>
    button('규칙으로 저장').click()
  )
  assert.equal(accepted.status, 'accepted')
  await page.getByText('문서 작업 · ' + rule, { exact: true }).waitFor()
  const index = await (await page.request.get(origin + ws + '/arcadia/index')).json()
  assert.equal(index.contentMd, '- [project ' + projectId + '] ' + rule)
  await title('받은 편지함').click()
  await button('보드에 참조').click()
  await cards.getByText('격리 문서').waitFor()
  await active
    .locator('input[type=file]')
    .setInputFiles({ name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
  const uploaded = cards.filter({ hasText: 'sample.txt' })
  await uploaded.getByRole('button', { name: /열기/ }).click()
  await active.locator('.d-view pre').filter({ hasText: 'sample' }).waitFor()
  const fileCard = (await (await page.request.get(origin + root + '/board')).json()).find(
    (c: { payload: { attachmentId?: string } }) => !!c.payload.attachmentId
  )
  assert(!('url' in fileCard.payload))
  await title('새 탭').click()
  await button('웹 브라우저').click()
  const address = field('웹 주소').filter({ visible: true })
  await address.fill('https://console.invalid/')
  await address.press('Enter')
  await title('보드에 링크 카드로 저장').waitFor()
  const beforePin = (await (await page.request.get(origin + root + '/board')).json()).length
  await title('보드에 링크 카드로 저장').click()
  await page.getByText('보드에 링크를 저장했어요.').waitFor()
  assert.equal((await (await page.request.get(origin + root + '/board')).json()).length, beforePin + 1)
  await tab('보드').click()
  await title('보드 보기 전환').click()
  await active.locator('.page').waitFor()
  await page.setViewportSize({ width: 960, height: 720 })
  assert.equal((await page.locator('.d-rail').boundingBox())!.width, 54)
  assert(await page.locator('.d-assistant').isVisible())
  await page.setViewportSize({ width: 560, height: 720 })
  assert(await page.locator('.d-assistant').isVisible())
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 560)
  t.diagnostic(
    'Fixture Drive, real app controls, Arcadia and attachment transport and board writes, link pin, document view, 960 and 560 px layouts'
  )
  assert.deepEqual(errors, [])
})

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
import { installWork } from '../../core/src/work/index.ts'
import { installCharacters } from '../../core/src/characters/index.ts'
import type { Context, Actor } from '../../core/src/contract.ts'
import { AppManifest } from '@aibo/protocol'

test('§9 · desktop production build, Core and native BlockSuite', { timeout: 60000 }, async (t) => {
  for (const name of ['PUBLIC_ORIGIN', 'GOOGLE_CLIENT_ID', 'VOICE_URL']) delete process.env[name]
  const data = await mkdtemp(join(tmpdir(), 'aibo-desktop-'))
  let selectionReady!: () => void
  const selection = new Promise<void>((resolve) => {
    selectionReady = resolve
  })
  let received!: () => void
  const promotion = new Promise<void>((resolve) => {
    received = resolve
  })
  let core!: Context,
    actor!: Actor,
    selected = 0,
    promoted = false
  const app = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installWork,
      installCharacters,
      installDesk,
      async (ctx) => {
        core = ctx
        ctx.hooks.canvas = async (a, event) => {
          actor = a
          if (event.type === 'canvas:selection_changed') {
            selected = event.blockIds.length
            if (selected === 2) selectionReady()
          }
          if (event.type === 'canvas:promote_artifact') {
            promoted = true
            received()
          }
        }
      }
    ],
    data
  )
  const dist = new URL('../dist/', import.meta.url)
  app.get('/', async (_, reply) =>
    reply.type('text/html').send(await readFile(new URL('index.html', dist)))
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
  async function shot(label: string) {
    if (process.env.DESKTOP_SHOTS)
      await page.screenshot({ path: join(process.env.DESKTOP_SHOTS, label + '.png') })
  }
  t.after(async () => {
    await browser.close()
    await app.close()
    await rm(data, { force: true, recursive: true })
  })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.name))
  let asked = 0,
    projectId = '',
    terminalActions = 0
  let manifest: AppManifest | undefined,
    limit = 30,
    executions = 0,
    decision = ''
  const docId = randomUUID()
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname.endsWith('/files') && req.method() === 'POST') {
      assert(req.headers()['content-type'].startsWith('multipart/form-data'))
      await core.db
        .rows(sql`INSERT INTO attachments(id,project_id,filename,mime_type,size_bytes,storage_path,created_by,workspace_id)
 VALUES(${docId},${projectId},'sample.txt','text/plain',6,'fixture',${actor.user.id},${actor.workspaceId})`)
      return route.fulfill({
        json: { id: docId, filename: 'sample.txt', mimeType: 'text/plain', sizeBytes: 6 }
      })
    }
    if (url.pathname.endsWith('/files/' + docId))
      return route.fulfill({ body: 'sample', contentType: 'text/plain' })
    if (url.pathname.endsWith('/google/drive'))
      return route.fulfill({
        json: [{ id: 'source', name: '격리 문서', url: 'https://example.invalid/sheet' }]
      })
    if (url.pathname.endsWith('/apps'))
      return route.fulfill({
        json: manifest ? [{ id: 'watch', name: manifest.name, enabled: true, manifest }] : []
      })
    if (url.pathname.endsWith('/apps/watch/kv')) {
      if (req.method() === 'PATCH') limit = req.postDataJSON().daily_limit_usd
      return route.fulfill({ json: { daily_limit_usd: limit, spend_ratio: 0.2 } })
    }
    if (url.pathname.endsWith('/apps/watch/tools/run_cost_check')) {
      executions++
      return route.fulfill({ json: { ok: true } })
    }
    if (url.pathname.endsWith('/arcadia/questions'))
      return route.fulfill({
        json: decision
          ? []
          : [
              {
                id: 'q',
                patternSummary: '테스트 질문',
                proposedRuleMd: '테스트 규칙',
                status: 'pending',
                evidenceTranscriptIds: [],
                shownDate: '2026-01-01'
              }
            ]
      })
    if (url.pathname.endsWith('/arcadia/index'))
      return route.fulfill({ json: { contentMd: decision === 'accept' ? '승인된 규칙' : '' } })
    if (url.pathname.endsWith('/arcadia/notes')) return route.fulfill({ json: [] })
    if (url.pathname.endsWith('/arcadia/questions/q')) {
      decision = req.postDataJSON().decision
      return route.fulfill({ json: { ok: true } })
    }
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
    if (url.pathname.endsWith('/instructions')) {
      const { blockIds, id } = req.postDataJSON()
      asked = blockIds.length
      const text = '선택한 두 자료를 확인했습니다.'
      await core.security.publish(
        { workspaceId: actor.workspaceId, userId: actor.user.id },
        { type: 'aibo:reply', text, projectId }
      )
      await core.security.publish(
        { workspaceId: actor.workspaceId, userId: actor.user.id },
        { type: 'aibo:spotlight', projectId, tabId: 'board', blockId: blockIds[1], durationMs: 2500 }
      )
      return route.fulfill({ json: { id, text } })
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
    await field('이슈 키').fill(key)
    await button('만들기').click()
    await dialog.waitFor({ state: 'hidden' })
    await tab('보드').waitFor()
  }
  async function note(name: string) {
    await button('노트').click()
    await field('제목').fill(name)
    await field('내용').fill('첫 줄\n다음 줄')
    await button('만들기').click()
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
  await page.goto(origin)
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await button('로그인').click()
  await page.getByText('연결됨', { exact: true }).waitFor()
  await create('문서 작업', 'DOC')
  projectId = (await active.getAttribute('data-project'))!
  await note('작업 초안')
  await note('검토 기록')
  await shot('board')
  t.diagnostic('Real session login, WS ready, project and two persisted materials')
  const box = (await active.locator('.edgeless').boundingBox())!
  await page.mouse.move(box.x + 8, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(box.x + 660, box.y + 240, { steps: 9 })
  await page.mouse.up()
  const ask = page.getByRole('button', { name: /아마데우스에 묻기/ })
  await ask.waitFor()
  await page.locator('.d-context span').nth(1).waitFor()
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
  assert.equal(await page.locator('.d-context span').count(), 2)
  await selection
  await ask.click()
  await active.locator('[data-spotlight]').waitFor()
  const lit = active.locator('[data-spotlight]')
  assert(await lit.evaluate((el) => el.matches(':focus')))
  assert.equal(selected, 2)
  assert.equal(asked, 2)
  await shot('ask')
  await active.locator('[data-spotlight]').waitFor({ state: 'detached' })
  const elapsed = Math.round(
    Number(await active.locator('[data-duration]').getAttribute('data-duration'))
  )
  assert(elapsed >= 2480 && elapsed < 2900)
  assert.equal(await page.locator('.d-message:not(.d-mine)').count(), 1)
  t.diagnostic(
    'Native rubber-band selection, HTTP assistant fixture, real WS spotlight ' +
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
  assert.equal(await page.locator('.d-context span').count(), 0)
  await create('디자인', 'UX')
  await title('문서 작업').click()
  assert.equal(await field('웹 주소').inputValue(), 'draft.invalid')
  assert.equal(await page.getByRole('tab').count(), 3)
  await tab('작업 초안').click()
  assert.equal(await field('노트 편집').inputValue(), '첫 줄\n수정한 줄')
  const assistant = await page.locator('.d-assistant').elementHandle()
  await title('레일 접기').click()
  assert.equal((await page.locator('.d-rail').boundingBox())!.width, 50)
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
    'Three isolated projects, background web and note state, inline changes, 50px rail, six global routes, search and Escape'
  )
  await tab('보드').click()
  await button('새 세션').click()
  await field('제목').fill('문서 점검')
  await field('작업 목표').fill('자료 대조')
  await button('만들기').click()
  await dialog.getByRole('button', { name: '작업 초안' }).click()
  await button('제어권 인수').click()
  await button('제어권 반환').waitFor()
  const panels = page.getByRole('tabpanel')
  assert.equal(await panels.count(), 2)
  assert.equal((await panels.first().boundingBox())!.width, (await panels.last().boundingBox())!.width)
  await shot('split')
  await button('제어권 반환').click()
  await button('새 세션').waitFor()
  const ws = '/api/workspaces/' + actor.workspaceId
  const root = ws + '/projects/' + projectId
  const [anchor] = await (await page.request.get(origin + root + '/anchors')).json()
  assert.equal(anchor.status, 'active')
  const owner = await page
    .getByRole('tab', { name: '작업 초안' })
    .last()
    .evaluate((el) => getComputedStyle(el.parentElement!).borderTopColor)
  assert.equal(owner, 'rgb(129, 140, 248)')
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
  await button('산출물').click()
  await button('보드에 산출물 만들기').click()
  await button('전역 앱 승격').click()
  const snapshot = await (await page.request.get(origin + root + '/board')).json()
  manifest = AppManifest.parse(
    snapshot.find((c: { cardType: string }) => c.cardType === 'artifact').payload.manifest
  )
  assert.equal(manifest.id, 'api-cost-watchdog')
  await promotion
  assert.equal(promoted, true)
  t.diagnostic(
    'Real anchor takeover, return, completion, bulk close and persisted §7 manifest. Promotion receiver is a fixture.'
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
  await shot('issue')
  const room = await post(ws + '/channels', { kind: 'public', projectId, name: 'qa' })
  const msg = await post(ws + '/channels/' + room.id + '/messages', {
    client_msg_id: randomUUID(),
    contentMd: '연결할 메시지'
  })
  await spotlight('channels', msg.id)
  await page.locator('.aw-focus:visible').first().waitFor()
  await shot('thread')
  await page.locator('.d-global').getByText('ESC').click()
  await title('새 탭').click()
  await button('터미널').click()
  await field('터미널 세션').selectOption('local')
  await field('명령 입력').fill('fixture')
  await field('명령 입력').press('Enter')
  await button('승인').waitFor()
  assert.equal(terminalActions, 0)
  await button('승인').click()
  await page.getByText('처리할 요청이 없습니다.').waitFor()
  assert.equal(terminalActions, 1)
  t.diagnostic(
    'Real challenge with ephemeral injection callback, issue and message deep links, approval guard with simulated terminal adapter'
  )
  await title('전역 앱').click()
  await page.getByRole('slider').press('ArrowRight')
  await button('저장').click()
  await page.getByText('설정을 저장했습니다.').waitFor()
  assert.equal(limit, 35)
  await button('지금 즉시 비용 점검 실행').click()
  await page.locator('.d-card pre').waitFor()
  assert.equal(executions, 1)
  await title('아르카디아').click()
  await button('규칙으로 저장').click()
  await page.getByText('승인된 규칙').waitFor()
  assert.equal(decision, 'accept')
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
    (c: { payload: { attachmentId?: string } }) => c.payload.attachmentId === docId
  )
  assert(!('url' in fileCard.payload))
  await title('새 탭').click()
  await button('원격 VM').click()
  await field('원격 VM 주소').fill('https://console.invalid/')
  await field('원격 VM 주소').press('Enter')
  await title('보드에 링크 카드로 저장').waitFor()
  const beforePin = (await (await page.request.get(origin + root + '/board')).json()).length
  await title('보드에 링크 카드로 저장').click()
  await page.getByText('보드에 링크를 저장했습니다.').waitFor()
  assert.equal((await (await page.request.get(origin + root + '/board')).json()).length, beforePin + 1)
  await tab('보드').click()
  await title('보드 보기 전환').click()
  await active.locator('.page').waitFor()
  await page.setViewportSize({ width: 960, height: 720 })
  await shot('narrow')
  assert.equal((await page.locator('.d-rail').boundingBox())!.width, 50)
  assert(await page.locator('.d-assistant').isVisible())
  await page.setViewportSize({ width: 560, height: 720 })
  await shot('small')
  assert(await page.locator('.d-assistant').isVisible())
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 560)
  t.diagnostic(
    'Fixture Drive, app controls, Arcadia and attachment transport, real board writes, VM pin, document view, 960 and 560 px layouts'
  )
  assert.deepEqual(errors, [])
})

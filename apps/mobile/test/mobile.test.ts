import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID, randomInt } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { connect, sql } from '../../core/db/connect.ts'
import { createApp } from '../../core/src/app.ts'
import { assistant } from '../../core/src/assistant/index.ts'
import { installSecurity } from '../../core/src/security/index.ts'
import { installDesk } from '../../core/src/desk/index.ts'
import { installWork } from '../../core/src/work/index.ts'
import { installCharacters } from '../../core/src/characters/index.ts'
import type { Actor, Context } from '../../core/src/contract.ts'
import { challengeTtlMs, type BoardCard } from '@aibo/protocol'

const dir = fileURLToPath(new URL('../', import.meta.url))
const shots = resolve(dir, 'test-results')
test('T4.3 · 모바일 PWA · 390px', { timeout: 120000 }, async (t) => {
  delete process.env.PUBLIC_ORIGIN
  delete process.env.VOICE_URL
  delete process.env.GOOGLE_CLIENT_ID
  delete process.env.GOOGLE_CLIENT_SECRET
  const temp = await mkdtemp(join(tmpdir(), 'aibo-mobile-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  if (process.env.AIBO_MOBILE_SHOTS === '1') await mkdir(shots, { recursive: true })
  let ctx!: Context
  let actor!: Actor
  const delivered: string[] = []
  let accepted = false,
    limit = 25,
    runs = 0,
    inputs = 0,
    received = 0,
    transcript = false
  const keys: string[] = []
  const app = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installWork,
      installDesk,
      installCharacters,
      assistant({}, async () => '검토했어요.'),
      async (context) => {
        ctx = context
        const { app, security } = ctx
        const w = '/api/workspaces/:workspaceId'
        const p = w + '/projects/:projectId'
        // On the isolated track base only, Core lacks the coordinator's upload route.
        if (!app.hasRoute({ method: 'POST', url: p + '/files' }))
          app.post(p + '/files', async (req) => {
            const { projectId } = req.params as { projectId: string }
            const a = await security.actor(req, actor.workspaceId, true, projectId)
            const file = await req.file()
            assert.ok(file?.fieldname === 'file')
            const id = randomUUID()
            const size = (await file.toBuffer()).length
            await ctx.db
              .rows(sql`INSERT INTO attachments(id,project_id,filename,mime_type,size_bytes,storage_path,created_by,workspace_id)
     VALUES(${id},${projectId},${file.filename},${file.mimetype},${size},${id},${a.user.id},${a.workspaceId})`)
            return {
              id,
              filename: file.filename,
              mimeType: file.mimetype,
              sizeBytes: size,
              url: '/api/fixture'
            }
          })
        const sessions = [
          { id: 'one', title: '분석' },
          { id: 'two', title: '검증' }
        ]
        const root = p + '/terminal/sessions'
        app.get(root, async () => sessions)
        app.post(root, async () => {
          const item = { id: 'three', title: '테스트' }
          sessions.push(item)
          return item
        })
        app.get(root + '/:id', async (req) => ({
          text: (req.query as { cursor?: string }).cursor
            ? ''
            : 'session ' + (req.params as { id: string }).id,
          cursor: 'next'
        }))
        app.post(root + '/:id/input', async (req) => {
          const { projectId } = req.params as { projectId: string }
          const user = await security.actor(req, actor.workspaceId, true, projectId)
          const { key, text, enter, approvalId } = req.body as {
            key?: string
            text?: string
            enter?: boolean
            approvalId?: string
          }
          if (key) keys.push(key)
          else {
            assert.ok(enter && text)
            await security.guard(user, {
              tier: 2,
              projectId,
              action: 'test.input',
              payload: { text, enter },
              label: '테스트 명령 확인',
              approvalId
            })
            inputs++
          }
          return { ok: true }
        })
        app.get(w + '/apps', async () => [
          {
            id: 'watch',
            name: '사용량 알림',
            enabled: true,
            lastRunAt: null,
            lastStatus: null,
            manifest: {
              id: 'watch',
              name: '사용량 알림',
              version: '1.0.0',
              schedule: '*/5 * * * *',
              entrypoint: './worker.ts',
              mcpTools: [{ name: 'inspect', description: '점검' }],
              mobileSheet: {
                widgets: [
                  { type: 'progress', key: 'ratio', label: '오늘 사용량' },
                  { type: 'slider', key: 'limit', label: '알림 기준', min: 5, max: 80, step: 5 },
                  { type: 'action', tool: 'inspect', label: '지금 점검' }
                ]
              }
            }
          }
        ])
        app.get(w + '/apps/watch/kv', async () => ({ ratio: 0.35, limit }))
        app.patch(w + '/apps/watch/kv', async (req) => {
          limit = (req.body as { limit: number }).limit
          return { limit }
        })
        app.post(w + '/apps/watch/tools/inspect', async () => {
          runs++
          return { ok: true }
        })
        app.get(w + '/arcadia/questions', async () =>
          accepted
            ? []
            : [
                {
                  id: 'question',
                  status: 'pending',
                  patternSummary: '자막 길이를 줄인 기록이 있어요.',
                  proposedRuleMd: '자막은 42자 이내로 작성할까요?'
                }
              ]
        )
        app.post(w + '/arcadia/questions/question', async (req) => {
          accepted = (req.body as { decision: string }).decision === 'accept'
          return { ok: true }
        })
      }
    ],
    temp
  )
  const core = await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(() => app.close())
  process.env.AIBO_MOBILE_CORE = core
  const vite = await createServer({
    root: dir,
    cacheDir: join(temp, 'vite'),
    server: { host: '127.0.0.1', port: 0, hmr: false },
    logLevel: 'error'
  })
  await vite.listen()
  t.after(() => vite.close())
  const base = vite.resolvedUrls!.local[0]
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  })
  t.after(() => browser.close())
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    reducedMotion: 'reduce'
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  let errors = 0
  page.on('pageerror', () => errors++)
  const shot = async (name: string) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390))
    if (process.env.AIBO_MOBILE_SHOTS === '1')
      await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' })
  }
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const tab = (name: string) =>
    page.locator('nav[aria-label="주 메뉴"]').getByRole('button', { name, exact: true }).click()
  const seen = async (text: string) => page.getByText(text, { exact: true }).first().waitFor()
  const wait = async (fn: () => boolean) => {
    for (let i = 0; i < 80; i++) {
      if (fn()) return
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.fail('Expected side effect did not arrive')
  }
  const api = context.request
  const send = async (url: string, data: unknown) => {
    const response = await api.post(core + url, { data })
    assert.equal(response.status(), 200)
    return response.json()
  }
  const account = { email: 'worker-' + randomUUID() + '@example.test', password: randomUUID() }
  await send('/api/auth/register', { ...account, name: '모바일 테스트' })
  await send('/api/auth/logout', {})
  const next = new Date(Date.now() + 1800000)
  await page.route('**/api/google/calendar?*', (route) =>
    route.fulfill({
      json: [
        {
          id: 'calendar',
          title: '주간 편집 회의',
          start: next.toISOString(),
          end: new Date(+next + 3600000).toISOString()
        }
      ]
    })
  )
  await page.route('**/api/google/drive', (route) =>
    route.fulfill({ json: [{ id: 'doc', name: '자막 검토 문서', url: 'https://example.test/review' }] })
  )
  await page.goto(base)
  await btn('로그인').waitFor()
  await shot('login')
  await page.getByLabel('이메일').fill(account.email)
  await page.getByLabel('비밀번호').fill(account.password)
  await btn('로그인').click()
  await seen('Aibo Core · 연결됨')
  const me = await (await api.get(core + '/api/auth/me')).json()
  const workspace = (await (await api.get(core + '/api/workspaces')).json())[0]
  actor = { ...me, workspaceId: workspace.id, role: 'owner' }
  const root = '/api/workspaces/' + workspace.id
  await btn('프로젝트 및 계정').click()
  await page.getByLabel('프로젝트 이름').fill('스튜디오')
  await page.getByText('고급 설정', { exact: true }).click()
  await page.getByLabel('이슈 키').fill('ST')
  await btn('프로젝트 만들기').click()
  await seen('스튜디오')
  const project = (await (await api.get(core + root + '/projects')).json())[0]
  const projectId = project.id,
    path = root + '/projects/' + projectId
  const issue = await send(path + '/issues', { title: '모바일 자막 검토', priority: 'urgent' })
  const channel = await send(root + '/channels', { name: '출시검토', projectId })
  const messagesUrl = root + '/channels/' + channel.id + '/messages'
  const thread = await send(messagesUrl, {
    contentMd: '화면 확인 부탁해요.',
    client_msg_id: randomUUID()
  })
  const field = page.getByLabel('아이보에게 메시지')
  const instructionPath = path + '/instructions'
  await field.fill('로그인 확인 작업을 시작해 줘')
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === instructionPath
    ),
    btn('보내기').click()
  ])
  assert.equal(created.status(), 200)
  const anchors = await api.get(core + path + '/anchors')
  assert.equal(anchors.status(), 200)
  const [anchor] = await anchors.json()
  assert.equal((await created.json()).anchorId, anchor.id)
  assert.equal(anchor.title, '로그인 확인')
  await page.locator(`article[data-anchor="${anchor.id}"][data-spotlight]`).waitFor()
  await tab('아이보')

  // Track successful deliveries after setup, including offline replay.
  page.on('response', (response) => {
    const request = response.request()
    if (
      request.method() === 'POST' &&
      new URL(response.url()).pathname === instructionPath &&
      response.ok()
    ) {
      received++
      delivered.push(request.postDataJSON().prompt)
    }
  })
  let injected = 0
  async function challenge() {
    const expected = String(randomInt(100000, 1000000))
    const challengeId = await ctx.security.challenge(actor, {
      projectId,
      anchorId: anchor.id,
      deviceId: me.deviceId,
      label: '테스트 브라우저 인증',
      inject: async (bytes) => {
        if (Buffer.from(bytes).toString() === expected) injected++
      }
    })
    return { expected, challengeId }
  }
  const { expected: otp, challengeId } = await challenge()
  await seen('확인 1')
  await seen('텍스트 모드')
  await page.locator('.toast').waitFor({ state: 'hidden' })
  await page.getByText(/주간 편집 회의/).waitFor()
  await shot('home')
  const drag = async (selector: string, delta: number) => {
    const rect = (await page.locator(selector).boundingBox())!
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    const session = await context.newCDPSession(page)
    for (const [type, dy] of [
      ['touchStart', 0],
      ['touchMove', delta],
      ['touchEnd', delta]
    ] as const)
      await session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + dy }]
      })
    await session.detach()
  }
  await drag('.pull', -140)
  await btn('인증 승인').waitFor()
  const code = page.getByLabel('6자리 인증 코드')
  assert.equal(await code.count(), 0)
  await shot('briefing')
  await drag('.grip', 100)
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await btn('오늘 · 주간 브리핑').press('ArrowUp')
  await btn('인증 승인').click()
  await code.waitFor()
  assert.equal(injected, 0)
  await code.evaluate((element, value) => {
    ;(element as HTMLInputElement).value = value
  }, otp)
  const [submission] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/auth/2fa/' + challengeId
    ),
    btn('코드 전송').click()
  ])
  assert.equal(submission.status(), 200)
  await wait(() => injected === 1)
  await code.waitFor({ state: 'hidden' })
  await btn('규칙으로 저장').click()
  await wait(() => accepted)
  await btn('이번 주').click()
  await seen('자막 검토 문서')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await field.fill('메모: 검토할 문서')
  await btn('보내기').click()
  await seen('프로젝트 보드에 저장했어요.')
  await field.fill('https://example.test/project')
  await btn('보내기').click()
  await seen('https://example.test/project')
  // Playwright will set a disabled file input before the previous POST is acknowledged.
  await page.locator('.file-select input:enabled').waitFor({ state: 'attached' })
  await page
    .getByLabel('사진 또는 파일 첨부')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('mobile') })
  await btn('보내기').click()
  await seen('notes.txt')
  await field.fill('오늘 작업을 검토해 줘')
  await btn('보내기').click()
  await seen('검토했어요.')
  assert.equal(await page.getByText('검토했어요.', { exact: true }).count(), 1)
  await context.setOffline(true)
  await page.waitForSelector('.offline')
  await field.fill('나중에 전달할 작업')
  await btn('보내기').click()
  await seen('연결되면 자동으로 보낼게요.')
  await field.fill('메모 오프라인 의견')
  await btn('보내기').click()
  await page.waitForFunction(
    () => document.querySelector<HTMLTextAreaElement>('[aria-label="아이보에게 메시지"]')?.value === ''
  )
  assert.equal(received, 1)
  await context.setOffline(false)
  await wait(() => received === 3)
  assert.deepEqual(delivered.slice(1), ['나중에 전달할 작업', '메모: 오프라인 의견'])
  await seen('Aibo Core · 연결됨')
  await tab('업무')
  await seen('화면 확인 부탁해요.')
  await btn('답글').click()
  await page.getByLabel('스레드 답장').fill('확인했어요.')
  const [ack] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === messagesUrl
    ),
    btn('답장 보내기').click()
  ])
  assert.equal(ack.status(), 200)
  const reply = await ack.json()
  assert.equal(reply.parentMessageId, thread.id)
  assert.equal(reply.contentMd, '확인했어요.')
  await seen('확인했어요.')
  await page
    .locator('.aw-thread article[data-delivery="sent"][data-message-id="' + reply.id + '"]')
    .waitFor()
  await shot('thread')
  await btn('스레드 닫기').click()
  await btn('이슈').click()
  await seen('모바일 자막 검토')
  await shot('issues')
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith('/issues/' + issue.id) && r.request().method() === 'PATCH' && r.ok()
    ),
    page
      .getByRole('button', { name: /ST-1 .* 상태로 전환/ })
      .first()
      .click()
  ])
  const changed = await (await api.get(core + root + '/issues/' + issue.id)).json()
  assert.notEqual(changed.stateId, issue.stateId)
  await btn('통합 검색').click()
  await page.getByRole('textbox', { name: '통합 검색' }).fill('자막')
  await page.locator('.aw-hit').first().click()
  await btn('아이보에게 위임').click()
  await wait(() => received === 4)
  await tab('전역 앱')
  await page.getByText('사용량 알림').click()
  await seen('35%')
  await shot('apps')
  await page.getByRole('slider').press('ArrowRight')
  await wait(() => limit === 30)
  await btn('지금 점검').click()
  await wait(() => runs === 1)
  await btn('닫기').click()
  await tab('프로젝트')
  await page.locator('.page[data-readonly] article').first().waitFor()
  assert.equal(await page.locator('.edgeless,[data-action=promote]:visible').count(), 0)
  const cards = await (await api.get(core + path + '/board')).json()
  const id = cards.find((c: BoardCard) => c.payload.text === '검토할 문서').id
  assert.ok(cards.some((c: BoardCard) => c.payload.url === 'https://example.test/project'))
  assert.ok(cards.some((c: BoardCard) => c.payload.attachmentId && !c.payload.url))
  await ctx.security.publish(
    { workspaceId: workspace.id, userId: me.user.id },
    { type: 'aibo:spotlight', projectId, tabId: 'board', blockId: id, durationMs: 2500 }
  )
  await page.locator(`article[data-card-id="${id}"][data-spotlight]`).waitFor()
  await shot('board')
  await btn('아이보에게 수정 요청').click()
  await field.waitFor()
  assert.match(await field.inputValue(), /수정/)
  await tab('프로젝트')
  await btn('오르카 터미널').click()
  await seen('session one')
  await page.getByLabel('원격 세션').selectOption('two')
  await seen('session two')
  await btn('새 세션').click()
  await seen('session three')
  for (const key of ['Ctrl+C', 'Tab', '↑', '↓']) await btn(key).tap()
  await wait(() => keys.length === 4)
  assert.deepEqual(keys, ['ctrlC', 'tab', 'arrowUp', 'arrowDown'])
  await btn('Ctrl+C').waitFor()
  await page.waitForFunction(() => !document.querySelector('.keys button:disabled'))
  await shot('terminal')
  await page.getByLabel('명령 입력').fill('pwd')
  await btn('명령 전송').click()
  await seen('테스트 명령 확인')
  await shot('guard')
  assert.equal(inputs, 0)
  await btn('승인').click()
  await wait(() => inputs === 1)
  await btn('닫기').click()
  assert.ok(await page.evaluate(() => !JSON.stringify(localStorage).includes('pwd')))
  await tab('아이보')
  await ctx.security.publish(
    { workspaceId: workspace.id, userId: me.user.id },
    { type: 'google:reauth' }
  )
  await page.getByRole('link', { name: 'Google 다시 연결' }).waitFor()
  // Character metadata only. No model or SDK on this isolated machine.
  await page.route('**/characters', (route) =>
    route.fulfill({
      json: [
        {
          id: 'voice',
          active: true,
          manifest: {
            handle: 'voice',
            displayName: '음성 점검',
            live2d: { modelJsonPath: '/data/characters/voice/test.json' }
          }
        }
      ]
    })
  )
  await ctx.security.publish(
    { workspaceId: workspace.id, userId: me.user.id },
    { type: 'character:active', handle: 'voice' }
  )
  await seen('음성 점검')
  await page.route('**/voice/speak', (route) => {
    const { sessionId } = route.request().postDataJSON()
    // One second of PCM silence for the real audio decoder and synchronized frame clock.
    const wav = Buffer.alloc(16044)
    wav.write('RIFF')
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(8000, 24)
    wav.writeUInt32LE(16000, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(16000, 40)
    const records = [
      { type: 'voice:audio', sessionId, seq: 0, format: 'wav', data: wav.toString('base64') },
      {
        type: 'voice:frame',
        sessionId,
        seq: 1,
        tsMs: 0,
        rms: 0.5,
        viseme: 'AA',
        emotion: 'happy',
        captionDelta: '음성 자막 확인'
      }
    ]
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: records.map((r) => JSON.stringify(r)).join('\n') + '\n'
    })
  })
  await page.route('**/voice/health', (route) => route.fulfill({ json: { ready: true } }))
  await page.route('**/voice/transcribe', (route) => {
    transcript = true
    return route.fulfill({ json: { text: '보드에서 메모를 확인해 줘' } })
  })
  await btn('음성 재확인').click()
  await btn('이어서 받아쓰기').waitFor()
  const unsent = await field.inputValue()
  assert.match(unsent, /수정/)
  await btn('이어서 받아쓰기').click()
  await btn('녹음 끝내기').waitFor()
  await page.waitForTimeout(450)
  await btn('녹음 끝내기').click()
  await page.waitForFunction(() =>
    document
      .querySelector<HTMLTextAreaElement>('textarea[aria-label="아이보에게 메시지"]')
      ?.value.endsWith('보드에서 메모를 확인해 줘')
  )
  assert.ok((await field.inputValue()).startsWith(unsent))
  assert.equal(received, 4)
  transcript = false
  await field.fill('')
  await btn('음성 대화 시작').click()
  await btn('녹음 끝내기').waitFor()
  await page.waitForTimeout(450)
  await btn('녹음 끝내기').click()
  await wait(() => transcript && received === 5)
  await seen('음성 자막 확인')
  assert.equal(await page.locator('.page[data-readonly]').count(), 0)
  await btn('재생 중지').click()
  await page.locator(`article[data-card-id="${id}"][data-spotlight]`).waitFor()
  await tab('아이보')
  await challenge()
  await seen('확인 1')
  await btn('긴급 확인').click()
  await btn('인증 승인').click()
  await code.waitFor()
  await page.clock.setFixedTime(Date.now() + challengeTtlMs + 1000)
  await code.waitFor({ state: 'hidden' })
  assert.equal(injected, 1)
  assert.equal(errors, 0)
})

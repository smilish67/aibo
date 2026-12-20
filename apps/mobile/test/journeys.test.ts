import test from 'node:test'
import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import type { BoardCard } from '@aibo/protocol'
import { connect } from '../../core/db/connect.ts'
import type { Context } from '../../core/src/contract.ts'
import { createApp } from '../../core/src/app.ts'
import { installSecurity } from '../../core/src/security/index.ts'
import { installWork } from '../../core/src/work/index.ts'
import { installDesk } from '../../core/src/desk/index.ts'
import { installCharacters } from '../../core/src/characters/index.ts'
import { installArcadia } from '../../core/src/arcadia/index.ts'
import { installApps } from '../../core/src/apps/index.ts'
import { installRelay } from '../../core/src/relay/server.ts'
import { assistant } from '../../core/src/assistant/index.ts'
import { serveShell } from '../../core/src/shell.ts'
import { pair } from '../../../scripts/orca.ts'

test('아이보 · mobile field journeys', { timeout: 120000 }, async (t) => {
  for (const k of Object.keys(process.env))
    if (/^(PUBLIC_ORIGIN|VOICE_URL|CHARACTER_DIR|GOOGLE_.*|AIBO_.*)$/.test(k)) delete process.env[k]
  const tmp = await mkdtemp(join(tmpdir(), 'mobile-journeys-'))
  const root = fileURLToPath(new URL('../', import.meta.url))
  await build({
    root,
    logLevel: 'error',
    build: { outDir: join(tmp, 'mobile/dist'), emptyOutDir: true }
  })
  const data = join(tmp, 'private')
  let core!: Context
  const app = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installWork,
      installDesk,
      installCharacters,
      installArcadia,
      installApps,
      async (ctx) => {
        core = ctx
        await assistant(await installRelay(ctx), async () => null)(ctx)
      },
      serveShell(tmp)
    ],
    data
  )
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(async () => {
    await browser.close()
    await app.close()
    await rm(tmp, { recursive: true, force: true })
  })
  const context = await browser.newContext({
    viewport: { width: 320, height: 568 },
    locale: 'ko-KR',
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block'
  })
  await context.route(
    (url) => url.origin !== origin,
    (r) => r.abort()
  )
  await context.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (s) => s.close()
  )
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  let errors = 0
  page.on('pageerror', () => errors++)
  async function api(path: string, body?: unknown) {
    const res = await context.request.fetch(origin + path, {
      headers: { origin },
      method: body ? 'POST' : 'GET',
      data: body
    })
    assert.equal(res.status(), 200)
    return res.json()
  }
  const account = { name: '검수', email: randomUUID() + '@example.invalid', password: randomUUID() }
  const me = await api('/api/auth/register', account)
  const ws = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
  const projects = ws + '/projects'
  const a = await api(projects, { name: '기록실', keyPrefix: 'REC' })
  const path = projects + '/' + a.id
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const tab = (name: string) =>
    page.getByRole('navigation', { name: '주 메뉴' }).getByRole('button', { name, exact: true }).tap()
  const field = page.getByLabel('아이보에게 메시지')
  const choose = async (name: string) => {
    await button('프로젝트 및 계정').tap()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: new RegExp(name) })
      .tap()
  }
  const home = async () => {
    await page.goto(origin + '/mobile/')
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('.net')).toContainText('연결됨')
    await expect(field).toBeVisible()
  }
  const issue = await api(path + '/issues', { title: '파일 확인하기', priority: 'urgent' })
  const doc = await api(path + '/documents', {
    title: '기록 본문',
    initialText: '가'.repeat(8400) + '끝 문장'
  })
  await t.test('voice fallback, briefing, keyboard, draft and issue survive tab changes', async () => {
    await home()
    await expect(page.getByRole('log')).toHaveCount(0)
    await field.fill('작업 중인 질문')
    await page.keyboard.press('Escape')
    await button('오늘 · 주간 브리핑').press('ArrowUp')
    await page.getByRole('button', { name: /파일 확인하기/ }).tap()
    await expect(page.locator('.aw-detail h3')).toHaveText(issue.title)
    await tab('아이보')
    await expect(field).toHaveValue('작업 중인 질문')
    await tab('업무')
    await expect(page.locator('.aw-detail h3')).toHaveText(issue.title)
  })
  await t.test('single read-only document opens the full text and carries its reference', async () => {
    await home()
    await tab('프로젝트')
    const card = page.locator('.page[data-readonly] article')
    await expect(card).toHaveCount(1)
    await expect(page.locator('.board [contenteditable=true],.board [role=toolbar]')).toHaveCount(0)
    await card.locator('[data-action=open]').press('Enter')
    const sheet = page.getByRole('dialog')
    await expect.poll(async () => (await sheet.innerText()).includes('끝 문장')).toBe(true)
    await sheet.getByRole('button', { name: '아이보에게 수정 요청' }).tap()
    await expect(field).toHaveValue(/수정/)
    await expect(button('보드 참조 1개')).toBeVisible()
    assert.equal((await api(path + '/board')).length, 1)
  })
  await t.test('relay unavailable, retry, session and unsent command stay together', async () => {
    await home()
    await tab('프로젝트')
    await button('오르카 터미널').tap()
    await expect(page.getByRole('alert')).toContainText('연결')
    const keys: string[] = []
    const sessions = [
      { id: randomUUID(), title: '하나' },
      { id: randomUUID(), title: '둘' }
    ]
    let submissions = 0
    const socket = pair(
      origin,
      (await readFile(join(data, '.secrets/relay'), 'utf8')).trim(),
      a.id,
      async (job) => {
        if (job.op === 'list') return sessions
        if (job.op === 'read')
          return { text: job.cursor ? '' : sessions.find((s) => s.id === job.id)?.title, cursor: 'end' }
        if (job.op === 'key' && job.id === sessions[1].id) keys.push(job.key)
        if (job.op === 'submit' && job.id === sessions[1].id) submissions++
        return { ok: true }
      }
    )
    try {
      await once(socket, 'open')
      await button('다시 시도').tap()
      const picker = page.getByLabel('원격 세션')
      await picker.selectOption(sessions[1].id)
      const input = page.getByLabel('명령 입력')
      await input.fill('pwd')
      await button('보드 열람').tap()
      await button('오르카 터미널').tap()
      await expect(picker).toHaveValue(sessions[1].id)
      await expect(input).toHaveValue('pwd')
      await input.press('Enter')
      await expect.poll(() => submissions).toBe(1)
      for (const key of ['Ctrl+C', 'Tab', '↑', '↓']) {
        await expect(button('Ctrl+C')).toBeEnabled()
        await button(key).tap()
      }
      await expect.poll(() => keys).toEqual(['ctrlC', 'tab', 'arrowUp', 'arrowDown'])
      await input.fill('승인 검수')
      await input.press('Enter')
      await button('거절').tap()
      await expect(page.getByText('거절했어요.')).toBeVisible()
      await page.keyboard.press('Escape')
      assert.equal(submissions, 1)
      await input.fill('승인 검수')
      await input.press('Enter')
      await button('승인').tap()
      await expect.poll(() => submissions).toBe(2)
      await page.keyboard.press('Escape')
      await expect(input).toHaveValue('')
      sessions.pop()
      await button('세션 새로고침').tap()
      await expect(picker).toHaveValue('')
      await expect(input).toHaveCount(0)
      await picker.selectOption(sessions[0].id)
      await expect(input).toHaveValue('')
    } finally {
      socket.terminate()
    }
  })
  await t.test('denied microphone, Korean composition and offline queue recovery', async () => {
    await home()
    await page.route('**/voice/health', (r) => r.fulfill({ json: { ready: true } }), { times: 1 })
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('', 'NotAllowedError')
      }
    })
    await button('음성 재확인').tap()
    await button('음성 대화 시작').tap()
    await expect(page.getByRole('alert')).toContainText('마이크')
    await field.fill('한글 입력')
    for (const key of ['Enter', 'Escape'])
      await field.dispatchEvent('keydown', { key, isComposing: true })
    await expect(field).toHaveValue('한글 입력')
    await expect(page.getByRole('log')).toBeVisible()
    await context.setOffline(true)
    try {
      await expect(page.locator('.offline')).toBeVisible()
      await field.fill('메모: 재연결 시 저장')
      await field.press('Enter')
      await expect(page.locator('.net')).toContainText('대기 1')
      await expect(field).toHaveValue('')
    } finally {
      await context.setOffline(false)
    }
    await expect(page.locator('.net')).toHaveText('Aibo Core · 연결됨')
    await expect
      .poll(
        async () =>
          (await api(path + '/board')).filter((c: BoardCard) => c.payload.text === '재연결 시 저장')
            .length
      )
      .toBe(1)
  })
  const b = await api(projects, { name: '새 작업', keyPrefix: 'NEXT' })
  const bPath = projects + '/' + b.id
  await t.test('mobile voice attempts at 320px', async (voice) => {
    const start = button('음성 대화 시작')
    const finish = button('녹음 끝내기')
    const cancel = button('음성 입력 취소')
    const dictate = button('이어서 받아쓰기')
    const overlay = button('텍스트 대화')
    const health = '**/voice/health'
    let availability: { ready: boolean; workerReady?: boolean; workerSttReady?: boolean } = {
      ready: true
    }
    await page.route(health, (r) => r.fulfill({ json: availability }))
    voice.after(() => page.unroute(health))
    async function setup() {
      await page.goto(origin + '/mobile/')
      await expect(start).toBeEnabled()
      await choose(a.name)
      const mic = await page.evaluateHandle(() => {
        // Synthetic tracks only. No device access or actual audio capture.
        const audio = new AudioContext()
        const tracks: MediaStreamTrack[] = []
        const permissions: (() => void)[] = []
        const results: ((text: string) => void)[] = []
        const signals: (AbortSignal | null | undefined)[] = []
        let recorder!: MediaRecorder
        let writes = 0
        navigator.mediaDevices.getUserMedia = () =>
          new Promise<MediaStream>((resolve) => {
            permissions.push(() => {
              const track = audio.createMediaStreamDestination().stream.getTracks()[0]
              const pair = [track, track.clone()]
              tracks.push(...pair)
              resolve(new MediaStream(pair))
            })
          })
        MediaRecorder.prototype.start = function () {
          recorder = this
          Object.defineProperty(this, 'state', { value: 'recording', configurable: true })
        }
        MediaRecorder.prototype.stop = function () {
          Object.defineProperty(this, 'state', { value: 'inactive' })
          queueMicrotask(() => {
            this.dispatchEvent(new BlobEvent('dataavailable', { data: new Blob(['synthetic']) }))
            this.dispatchEvent(new Event('stop'))
          })
        }
        OfflineAudioContext.prototype.decodeAudioData = async () =>
          new AudioBuffer({ length: 8, sampleRate: 16000 })
        const original = window.fetch
        window.fetch = async (input, init) => {
          if (String(input).endsWith('/voice/transcribe')) {
            signals.push(init?.signal)
            // Deliberately deliver late, even if the browser was asked to abort.
            return new Promise<Response>((resolve) =>
              results.push((text) => resolve(Response.json({ text })))
            )
          }
          if (init?.method === 'POST') {
            writes++
            return Response.json({ text: '응답 완료' })
          }
          return original(input, init)
        }
        return {
          permissions,
          results,
          signals,
          recorder() {
            return recorder
          },
          writes() {
            return writes
          },
          live() {
            return tracks.filter((track) => track.readyState === 'live').length
          }
        }
      })
      return {
        mic,
        async record() {
          await page.locator('.speak').tap()
          await expect.poll(() => mic.evaluate((m) => m.permissions.length)).toBe(1)
          await mic.evaluate((m) => m.permissions.shift()!())
          await expect(finish).toBeEnabled()
        },
        async transcribe() {
          await finish.press('Enter')
          await expect.poll(() => mic.evaluate((m) => m.results.length)).toBe(1)
          assert.equal(await mic.evaluate((m) => m.live()), 0)
        }
      }
    }
    await voice.test(
      'cancel before permission, while transcribing or on opening the briefing',
      async () => {
        const { mic, record, transcribe } = await setup()
        await start.tap()
        await expect.poll(() => mic.evaluate((m) => m.permissions.length)).toBe(1)
        await cancel.press('Enter')
        await mic.evaluate((m) => m.permissions.shift()!())
        await expect(start).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.live()), 0)
        await record()
        await transcribe()
        await cancel.tap()
        assert.equal(await mic.evaluate((m) => m.signals[0]?.aborted), true)
        await mic.evaluate((m) => m.results.shift()!('폐기'))
        await record()
        await button('긴급 확인').tap()
        await expect(page.getByRole('dialog')).toBeVisible()
        await expect.poll(() => mic.evaluate((m) => m.live())).toBe(0)
        await page.keyboard.press('Escape')
        await expect(start).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.writes()), 0)
        assert.equal(await mic.evaluate((m) => m.results.length), 0)
      }
    )
    for (const interruption of ['background', 'offline']) {
      const interrupt = async () => {
        if (interruption === 'background') {
          await page.evaluate(() => {
            for (const hidden of [true, false]) {
              Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
              document.dispatchEvent(new Event('visibilitychange'))
            }
          })
        } else {
          try {
            await context.setOffline(true)
            await expect(page.locator('.offline')).toBeVisible()
          } finally {
            await context.setOffline(false)
          }
          await expect(page.locator('.net')).toHaveText('Aibo Core · 연결됨')
        }
      }
      await voice.test(interruption + ' invalidates late permission', async () => {
        const { mic } = await setup()
        await start.press('Enter')
        await expect.poll(() => mic.evaluate((m) => m.permissions.length)).toBe(1)
        await interrupt()
        await expect(start).toBeEnabled()
        await start.tap()
        await expect.poll(() => mic.evaluate((m) => m.permissions.length)).toBe(2)
        await mic.evaluate((m) => m.permissions.shift()!())
        assert.equal(await mic.evaluate((m) => m.live()), 0)
        await expect(start).toHaveCount(0)
        await expect(cancel).toBeEnabled()
        await mic.evaluate((m) => m.permissions.shift()!())
        await expect(finish).toBeEnabled()
        await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
        await expect(start).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.live()), 0)
        assert.equal(await mic.evaluate((m) => m.results.length), 0)
      })
      await voice.test(interruption + ' invalidates late recognition', async () => {
        const { mic, record, transcribe } = await setup()
        await record()
        await transcribe()
        await interrupt()
        await expect(start).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.signals[0]?.aborted), true)
        await record()
        await mic.evaluate((m) => m.results.shift()!('이전 요청'))
        await expect(finish).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.live()), 2)
        await tab('프로젝트')
        assert.equal(await mic.evaluate((m) => m.live()), 0)
        assert.equal(await mic.evaluate((m) => m.writes()), 0)
        await tab('아이보')
        await expect(start).toBeEnabled()
        await expect(page.getByRole('alert')).toHaveCount(0)
      })
    }
    await voice.test('interrupted tracks and unsolicited recorder stops never transcribe', async () => {
      const { mic, record } = await setup()
      for (const event of ['ended', 'mute', 'stop', 'error', 'pause']) {
        await record()
        await mic.evaluate((m, event) => {
          const r = m.recorder()
          if (event === 'stop') r.stop()
          else if (event === 'error' || event === 'pause') r.dispatchEvent(new Event(event))
          else r.stream.getTracks()[1].dispatchEvent(new Event(event))
        }, event)
        assert.equal(await mic.evaluate((m) => m.live()), 0)
        await expect(start).toBeEnabled()
        assert.equal(await mic.evaluate((m) => m.results.length), 0)
      }
    })
    await voice.test('edits or an attachment supersede recognition, retry appends once', async () => {
      const { mic, record, transcribe } = await setup()
      await record()
      await transcribe()
      await overlay.tap()
      await expect(field).toBeEditable()
      await field.fill('새 원고')
      await expect(dictate).toBeEnabled()
      await mic.evaluate((m) => m.results.shift()!('폐기'))
      await expect(field).toHaveValue('새 원고')
      await record()
      await transcribe()
      await overlay.tap()
      await page.getByLabel('사진 또는 파일 첨부').setInputFiles({
        name: 'draft.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('draft')
      })
      await expect(dictate).toBeEnabled()
      await mic.evaluate((m) => m.results.shift()!('폐기'))
      await expect(field).toHaveValue('새 원고')
      await record()
      await transcribe()
      await mic.evaluate((m) => m.results.shift()!('이어서'))
      await expect(field).toHaveValue('새 원고 이어서')
      await expect(button('draft.txt')).toBeVisible()
      assert.equal(await mic.evaluate((m) => m.writes()), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    })
    await voice.test('project change, recognition failure and hands-free retry', async () => {
      const { mic, record, transcribe } = await setup()
      await record()
      await transcribe()
      await choose(b.name)
      await expect(start).toBeEnabled()
      await start.press('Enter')
      await mic.evaluate((m) => m.results.shift()!('폐기'))
      await expect(start).toHaveCount(0)
      await expect(cancel).toBeEnabled()
      await mic.evaluate((m) => m.permissions.shift()!())
      await transcribe()
      await mic.evaluate((m) => m.results.shift()!(''))
      await expect(page.getByRole('alert')).toContainText('인식')
      await record()
      await transcribe()
      await mic.evaluate((m) => m.results.shift()!('응답해 줘'))
      await expect(button('응답 완료')).toBeVisible()
      await expect(start).toBeEnabled()
      assert.equal(await mic.evaluate((m) => m.writes()), 1)
      await choose(a.name)
      await overlay.tap()
      await expect(page.locator('.history .me')).toHaveCount(0)
    })
    await voice.test('synthesis alone keeps text input available without a microphone', async () => {
      for (const status of [
        { ready: true, workerReady: false },
        { ready: true, workerReady: true, workerSttReady: false }
      ]) {
        availability = status
        await home()
        await expect(field).toBeEditable()
        await expect(start).toHaveCount(0)
        await expect(button('음성 재확인')).toBeEnabled()
      }
    })
    await voice.test(
      'recognition alone sends once and skips synthesis with an active character',
      async (t) => {
        availability = { ready: false, workerReady: false, workerSttReady: true }
        const manifest = {
          handle: 'voice',
          displayName: '음성 점검',
          live2d: { modelJsonPath: '/data/characters/voice/test.json' }
        }
        await page.route('**/characters', (route) =>
          route.fulfill({ json: [{ id: 'voice', active: true, manifest }] })
        )
        t.after(() => page.unroute('**/characters'))
        const { mic, record, transcribe } = await setup()
        await expect(page.getByRole('heading', { name: manifest.displayName })).toBeVisible()
        await record()
        await transcribe()
        await mic.evaluate((m) => m.results.shift()!('요청 확인'))
        await expect(button('응답 완료')).toBeVisible()
        await expect(start).toBeEnabled()
        await expect(page.getByRole('alert')).toHaveCount(0)
        assert.equal(await mic.evaluate((m) => m.writes()), 1)
      }
    )
  })
  await t.test(
    'a rejected offline turn stays with its author and retries once without replacing the newer draft',
    async () => {
      await home()
      await choose(a.name)
      const url = '**' + path + '/instructions'
      const ids: string[] = []
      await page.route(url, async (route) => {
        ids.push(route.request().postDataJSON().id)
        if (ids.length === 1) await route.fulfill({ status: 403, json: { code: 'forbidden' } })
        else await route.continue()
      })
      try {
        await context.setOffline(true)
        await expect(page.locator('.offline')).toBeVisible()
        await field.fill('메모: 재전송 검수')
        await field.press('Enter')
        await expect(page.locator('.net')).toContainText('대기 1')
        await field.fill('처리 중에 입력한 문장')
        await context.setOffline(false)
        await expect(page.locator('.failed-instruction')).toContainText('재전송 검수')
        await button('다시 보내기').tap()
        await expect(page.locator('.failed-instruction')).toHaveCount(0)
        await tab('아이보')
        await expect(field).toHaveValue('처리 중에 입력한 문장')
        assert.equal(ids.length, 2)
        assert.equal(ids[0], ids[1])
        assert.equal(
          (await api(path + '/board')).filter((c: BoardCard) => c.payload.text === '재전송 검수').length,
          1
        )
      } finally {
        await context.setOffline(false)
        await page.unroute(url)
      }
    }
  )
  await t.test('project switch, slow failure, retry, empty state and attachment access', async () => {
    await home()
    await choose(a.name)
    await field.fill('첫 프로젝트의 메모')
    await page
      .getByLabel('사진 또는 파일 첨부')
      .setInputFiles({ name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('mobile-data') })
    await choose(b.name)
    await expect(field).toHaveValue('')
    await expect(page.getByText('sample.txt')).toHaveCount(0)
    await tab('프로젝트')
    await expect(page.locator('.page[data-readonly] .empty')).toBeVisible()
    await choose(a.name)
    await tab('아이보')
    await expect(field).toHaveValue('첫 프로젝트의 메모')
    await page.route('**/files', (r) => r.fulfill({ status: 503, json: { code: 'unavailable' } }), {
      times: 1
    })
    await button('보내기').tap()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(field).toHaveValue('첫 프로젝트의 메모')
    await expect(button('sample.txt')).toBeVisible()
    await button('보내기').tap()
    await expect(field).toHaveValue('')
    const items = await api(path + '/board')
    const attachment = items.find((item: BoardCard) => item.payload.attachmentId)
    const file = attachment.payload.attachmentId
    await button('저장한 자료 보기').tap()
    await expect(page.locator('article[data-spotlight]')).toHaveAttribute('data-card-id', attachment.id)
    await tab('아이보')
    assert.equal(
      (await (await context.request.get(origin + path + '/files/' + file)).body()).toString(),
      'mobile-data'
    )
    assert.equal((await context.request.get(origin + bPath + '/files/' + file)).status(), 404)
    let release!: () => void
    const slow = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(
      origin + path + '/board',
      async (r) => {
        await slow
        await r.fulfill({ status: 503, json: { code: 'unavailable' } })
      },
      { times: 1 }
    )
    await tab('프로젝트')
    await expect(page.getByText('불러오는 중…')).toBeVisible()
    release()
    await button('다시 시도').tap()
    await expect(page.locator('.page[data-readonly] article')).toHaveCount(items.length)
    await expect(page.getByRole('button', { name: /보드 편집|카드 꽂기|Send to Canvas/ })).toHaveCount(0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  })
  await t.test(
    'HTTP links paired with the real socket echo open the authorized issue, thread and document',
    async () => {
      const room = await api(ws + '/channels', { name: '검수대화', projectId: a.id, kind: 'private' })
      const thread = await api(ws + '/channels/' + room.id + '/messages', {
        contentMd: '검수 스레드',
        client_msg_id: randomUUID()
      })
      await home()
      await choose(a.name)
      await field.fill(
        '“현장 검수” 보고서를 작성해 줘\n검수 본문\n\n## 확인할 자료\n\n| 파일 | 상태 |\n| --- | --- |\n| 초안 | **검수 중** |\n\n![그림](https://example.invalid/no-image.png)'
      )
      await field.press('Enter')
      await page.locator('article[data-kind=artifact]').waitFor()
      const report = (await api(path + '/board')).find((c: BoardCard) => c.cardType === 'artifact')
      await tab('아이보')
      const links = [
        { kind: 'report', projectId: a.id, id: report.id, label: '대상 보고서', heading: '확인할 자료' },
        { kind: 'channel', id: room.id, label: '방 열기' },
        { kind: 'channel', id: randomUUID(), label: '접근 불가 채널' },
        { kind: 'issue', id: issue.id, label: '대상 이슈' },
        { kind: 'thread', id: thread.id, label: '대상 스레드' },
        { kind: 'document', id: doc.id, projectId: a.id, label: '대상 문서' },
        { kind: 'project', projectId: b.id, label: '대상 프로젝트' },
        { kind: 'board', projectId: a.id, id: doc.id, label: '대상 보드' },
        { kind: 'thread', id: randomUUID(), label: '없는 대화' },
        { kind: 'document', id: '../other', projectId: a.id, label: '잘못된 문서' },
        { kind: 'project', projectId: randomUUID(), label: '없는 프로젝트' }
      ]
      await page.route(
        '**/instructions',
        async (r) => {
          const response = await r.fetch()
          await r.fulfill({ response, json: { ...(await response.json()), links } })
        },
        { times: 1 }
      )
      await field.fill('작업을 확인해 줘')
      await field.press('Enter')
      await expect(button('대상 이슈')).toBeVisible()
      await expect(page.locator('.history .aibo')).toHaveCount(2)
      await expect(
        page.getByRole('button', { name: /없는 대화|잘못된 문서|없는 프로젝트|접근 불가 채널/ })
      ).toHaveCount(0)
      await button('방 열기').tap()
      await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
      await tab('아이보')
      await button('대상 이슈').press('Enter')
      await expect(page.locator('.aw-detail h3')).toHaveText(issue.title)
      await tab('아이보')
      await button('대상 스레드').tap()
      await expect(page.locator('.aw-thread')).toContainText('검수 스레드')
      await page.getByLabel('스레드 답장').fill('답장 초안')
      await tab('아이보')
      await button('대상 문서').tap()
      await expect(page.getByRole('dialog', { name: doc.title })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await tab('업무')
      await expect(page.getByLabel('스레드 답장')).toHaveValue('답장 초안')
      await tab('아이보')
      await button('대상 보고서').tap()
      await expect(page.getByRole('dialog')).toContainText('검수 본문')
      const reportBody = page.locator('.mobile-report')
      await expect(reportBody.locator('table strong')).toHaveText('검수 중')
      await expect(reportBody.locator('[data-heading="확인할 자료"]')).toBeFocused()
      await expect(reportBody.locator('img,iframe,script')).toHaveCount(0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await button('닫기').tap()
      await tab('아이보')
      await button('대상 보드').tap()
      await expect(page.locator('article[data-spotlight]')).toHaveAttribute('data-card-id', doc.id)
      await tab('아이보')
      await button('대상 프로젝트').tap()
      await expect(page.locator('.project-pill')).toContainText(b.name)
      await expect(page.locator('.page[data-readonly] .empty')).toBeVisible()
    }
  )
  await t.test('a project switch cannot leave the previous project filter active', async () => {
    await home()
    await choose(a.name)
    await tab('업무')
    await button('이슈').tap()
    await page.locator('.pl-scope').tap()
    await expect(page.locator('.pl-scope')).toHaveText('현재 프로젝트')
    await choose(b.name)
    await expect(page.locator('.pl-scope')).toHaveText('전체 워크스페이스')
    await page.locator('.pl-scope').tap()
    await expect(page.locator('.pl-empty')).toContainText('표시할 이슈가 없습니다.')
  })
  await t.test('native challenge, approval and one callback under an isolated login', async () => {
    await home()
    await choose(a.name)
    await field.fill('검수 작업을 시작해 줘')
    await field.press('Enter')
    await page.locator('article[data-anchor]').waitFor()
    const [anchor] = await api(path + '/anchors')
    let consumed = 0
    const expected = String(randomInt(100000, 1000000))
    await core.security.challenge(
      { ...me, workspaceId: a.workspaceId, role: 'owner' },
      {
        projectId: a.id,
        anchorId: anchor.id,
        deviceId: me.deviceId,
        label: '검수 인증',
        inject: async (bytes) => {
          if (Buffer.from(bytes).toString() === expected) consumed++
        }
      }
    )
    await tab('아이보')
    await expect(button('긴급 확인')).toContainText('확인 1')
    await button('긴급 확인').tap()
    await button('인증 승인').tap()
    const code = page.getByLabel('6자리 인증 코드')
    await code.evaluate((el, value) => {
      ;(el as HTMLInputElement).value = value
    }, expected)
    await button('코드 전송').tap()
    await expect(code).toHaveCount(0)
    await expect.poll(() => consumed).toBe(1)
    assert.equal((await api(ws + '/challenges')).length, 0)
    await button('이번 주').tap()
    await expect(page.getByRole('dialog').getByText('Google 연동 미설정')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
  })
  await t.test(
    'guest cannot read a private thread or operate terminal, logout drops unsent input',
    async () => {
      const outsider = await browser.newContext({
        viewport: { width: 320, height: 568 },
        locale: 'ko-KR',
        hasTouch: true,
        isMobile: true,
        serviceWorkers: 'block'
      })
      await outsider.route(
        (url) => url.origin !== origin,
        (r) => r.abort()
      )
      const guest = await (
        await outsider.request.post(origin + '/api/auth/register', {
          headers: { origin },
          data: { name: '방문자', email: randomUUID() + '@example.invalid', password: randomUUID() }
        })
      ).json()
      assert.equal((await outsider.request.get(origin + path + '/documents/' + doc.id)).status(), 403)
      await api(ws + '/invites', { userId: guest.user.id, role: 'guest' })
      const [room] = await api(ws + '/channels')
      const [thread] = await api(ws + '/channels/' + room.id + '/messages')
      await api(path + '/board', {
        cardType: 'live_ref',
        payload: { refType: 'thread', refId: thread.id }
      })
      const guestPage = await outsider.newPage()
      guestPage.setDefaultTimeout(5000)
      await guestPage.goto(origin + '/mobile/?workspace=' + a.workspaceId)
      await guestPage.getByRole('button', { name: '프로젝트 및 계정' }).tap()
      await guestPage.getByRole('button', { name: /기록실/ }).tap()
      await guestPage.getByRole('button', { name: '프로젝트', exact: true }).tap()
      await expect(guestPage.locator('article[data-kind=live_ref]')).toHaveCount(1)
      await expect(guestPage.locator('.board')).not.toContainText('검수 스레드')
      await expect(guestPage.getByRole('button', { name: '아이보에게 수정 요청' })).toHaveCount(0)
      await guestPage.getByRole('button', { name: '오르카 터미널' }).tap()
      await expect(guestPage.getByRole('alert')).toContainText('권한')
      await expect(guestPage.getByLabel('명령 입력')).toHaveCount(0)
      await outsider.close()
      await home()
      await field.fill('임시 원고')
      await button('프로젝트 및 계정').tap()
      await button('로그아웃').tap()
      await page.getByLabel('이메일').fill(account.email)
      await page.getByLabel('비밀번호').fill(account.password)
      await button('로그인').tap()
      await expect(field).toHaveValue('')
      await tab('프로젝트')
      await expect(page.locator('article[data-kind=live_ref]')).toContainText('검수 스레드')
    }
  )
  await t.test(
    'empty launcher and a promoted issue tracker reflect the same briefing task',
    async () => {
      await home()
      await choose(a.name)
      await tab('전역 앱')
      await expect(page.getByText('아직 전역 앱이 없어요')).toBeVisible()
      await tab('아이보')
      await field.fill('“기록실 점검”이라는 이름으로 5분마다 이슈 완료율을 확인하는 도구를 만들어 줘')
      await field.press('Enter')
      await page.locator('article[data-kind=artifact][data-spotlight]').waitFor()
      const tool = (await api(path + '/board')).find((c: BoardCard) => c.payload.manifest)
      await expect(button('전역 앱 승격')).toHaveCount(0)
      // Promotion is a desktop action. Exercise the server hook as the owner.
      await core.hooks.promote!({ ...me, workspaceId: a.workspaceId, role: 'owner' }, a.id, tool.id)
      const openApp = async () => {
        await tab('전역 앱')
        await page.getByRole('button', { name: /기록실 점검/ }).tap()
        await button('지금 확인').tap()
        await expect(page.getByText('실행 요청을 보냈어요.')).toBeVisible()
      }
      await openApp()
      await expect(page.getByText('0%', { exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await tab('아이보')
      await button('오늘 · 주간 브리핑').tap()
      await button(issue.issueKey + ' 완료').tap()
      await expect(page.getByText('기한이 다가온 이슈나 진행 중인 일이 없어요.')).toBeVisible()
      await page.keyboard.press('Escape')
      await openApp()
      await expect(page.getByText('100%', { exact: true })).toBeVisible()
    }
  )
  await t.test(
    'create an actual room on mobile and return to it via the paired WS/HTTP reply',
    async () => {
      await home()
      await choose(a.name)
      await field.fill('“사양 검토” 채널 만들어 줘')
      await field.press('Enter')
      await expect(page.locator('.bz-title')).toContainText('사양 검토')
      const rooms = (await api(ws + '/channels')).filter((r: { name: string }) => r.name === '사양 검토')
      assert.equal(rooms.length, 1)
      assert.equal(rooms[0].projectId, a.id)
      await tab('아이보')
      await expect(page.locator('.history .aibo')).toHaveCount(1)
      await page.locator('.outcome').filter({ hasText: '사양 검토' }).tap()
      await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', rooms[0].id)
    }
  )
  await t.test(
    'workspace without projects can send its first instruction, open the room and post',
    async () => {
      await page.goto('about:blank')
      await context.clearCookies()
      await api('/api/auth/register', {
        name: '첫 사용',
        email: randomUUID() + '@example.invalid',
        password: randomUUID()
      })
      const other = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
      assert.notEqual(other, ws)
      assert.deepEqual(await api(other + '/projects'), [])
      await home()
      await field.fill('채널하나 생성해봐')
      await field.press('Enter')
      await page.locator('.outcome').first().tap()
      const [room] = await api(other + '/channels')
      assert.equal(room.projectId, null)
      await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
      await page.getByLabel('메시지', { exact: true }).fill('첫 메시지')
      await page.getByLabel('메시지', { exact: true }).press('Enter')
      await expect(page.locator('.aw-message[data-delivery=sent]')).toContainText('첫 메시지')
      await tab('아이보')
      await field.fill('방금 대화한 내용을 정리 중')
      await button('프로젝트 및 계정').tap()
      await expect(page.getByLabel('이슈 키')).not.toBeVisible()
      await page.getByLabel('프로젝트 이름').fill('모바일 기획')
      await button('프로젝트 만들기').tap()
      await expect(page.locator('.project-pill')).toContainText('모바일 기획')
      const [created] = await api(other + '/projects')
      assert.ok(created.keyPrefix)
      await expect(field).toHaveValue('방금 대화한 내용을 정리 중')
      await expect(page.locator('.history .aibo')).toHaveCount(1)
      await page.locator('.outcome').first().tap()
      await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room.id)
      await tab('아이보')
      await expect(field).toHaveValue('방금 대화한 내용을 정리 중')
      await button('프로젝트 및 계정').tap()
      await page.getByLabel('프로젝트 이름').fill('또 다른 기획')
      await button('프로젝트 만들기').tap()
      await expect(page.locator('.project-pill')).toContainText('또 다른 기획')
      await field.focus()
      await expect(field).toHaveValue('')
      await expect(page.locator('.history .aibo')).toHaveCount(0)
      await choose('모바일 기획')
      await expect(field).toHaveValue('방금 대화한 내용을 정리 중')
      await expect(page.locator('.history .aibo')).toHaveCount(1)
    }
  )
  await t.test(
    'a first project created by chat keeps the original turn after workspace selection and a delayed acknowledgement',
    async () => {
      await page.goto('about:blank')
      await context.clearCookies()
      await api('/api/auth/register', {
        name: '새 대화',
        email: randomUUID() + '@example.invalid',
        password: randomUUID()
      })
      const other = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
      await home()
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const path = origin + other + '/instructions'
      await page.route(
        path,
        async (route) => {
          const response = await route.fetch()
          await gate
          await route.fulfill({ response })
        },
        { times: 1 }
      )
      const prompt = '“출간 준비” 프로젝트 만들어 줘'
      await field.fill(prompt)
      await field.press('Enter')
      try {
        await expect(page.locator('.project-pill')).toContainText('출간 준비')
        await field.fill('둘째 질문 초안')
      } finally {
        release()
      }
      await expect(page.locator('.history .me')).toHaveText(prompt)
      await expect(page.locator('.history .aibo')).toHaveCount(1)
      await expect(page.locator('.history .outcome')).toHaveCount(1)
      await expect(field).toHaveValue('둘째 질문 초안')
      assert.equal((await api(other + '/projects')).length, 1)
    }
  )
  for (const newer of [false, true])
    await t.test(
      'lost first creation reply keeps the workspace request ID and ' +
        (newer ? 'a new draft' : 'Enter retry'),
      async () => {
        await page.goto('about:blank')
        await context.clearCookies()
        await api('/api/auth/register', {
          name: '재전송',
          email: randomUUID() + '@example.invalid',
          password: randomUUID()
        })
        const other = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
        await home()
        const requests: { url: string; body: unknown }[] = []
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const path = origin + other + '/instructions'
        await page.route(
          '**/instructions',
          async (route) => {
            const req = route.request()
            requests.push({ url: req.url(), body: req.postDataJSON() })
            if (requests.length > 1) return route.continue()
            const response = await route.fetch()
            assert.equal(response.status(), 200)
            await gate
            await route.abort('failed')
          },
          { times: 2 }
        )
        const prompt = '“단편 영화” 프로젝트 만들어 줘'
        const next = '다음에 보낼 새로운 문장'
        await field.fill(prompt)
        await field.press('Enter')
        try {
          await expect(page.locator('.project-pill')).toContainText('단편 영화')
          if (newer) await field.fill(next)
        } finally {
          release()
        }
        const failed = page.locator('.failed-instruction')
        await expect(failed).toContainText(prompt)
        await expect(field).toHaveValue(newer ? next : prompt)
        if (newer) await failed.getByRole('button', { name: '다시 보내기' }).tap()
        else await field.press('Enter')
        await expect(failed).toHaveCount(0)
        await expect(page.locator('.history .me')).toHaveText(prompt)
        await expect(page.locator('.history .aibo')).toHaveCount(1)
        await expect(field).toHaveValue(newer ? next : '')
        assert.equal(requests.length, 2)
        assert.equal(requests[0].url, path)
        assert.deepEqual(requests[1], requests[0])
        assert.equal((await api(other + '/projects')).length, 1)
      }
    )
  assert.equal(errors, 0)
})

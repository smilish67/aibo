import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { chromium, type WebSocketRoute } from 'playwright'
import { expect } from 'playwright/test'
import { challengeTtlMs } from '@aibo/protocol'

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('mobile briefing · return to the same drawer', async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), 'aibo-brief-'))
  const root = fileURLToPath(new URL('../', import.meta.url))
  const config = { root, logLevel: 'error' as const, build: { outDir, emptyOutDir: true } }
  t.after(() => rm(outDir, { recursive: true, force: true }))
  await build(config)
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, proxy: {} } })
  t.after(() => server.close())
  const base = server.resolvedUrls!.local[0]
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())

  async function open(t: TestContext, timers = false, returning = false) {
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce'
    })
    t.after(() => page.close())
    page.setDefaultTimeout(4000)
    const now = Date.now()
    if (timers) await page.clock.install({ time: now })
    else await page.clock.setFixedTime(now)
    const challenge = {
      id: 'one',
      label: '인증 요청',
      projectId: 'p',
      approvalId: 'approval',
      approvalStatus: 'approved',
      expiresAt: new Date(now + challengeTtlMs).toISOString()
    }
    const state = {
      rows: [challenge],
      reads: 0,
      posts: 0,
      google: 0,
      googleRead: Promise.resolve(),
      switched: false,
      todayStatus: 200,
      expired: false,
      read: Promise.resolve(),
      submit: Promise.resolve(200)
    }
    let ws: WebSocketRoute
    const emit = (type: string) => ws.send(JSON.stringify({ type, userId: 'u', workspaceId: 'w' }))
    await page.routeWebSocket('**/*', (socket) => {
      ws = socket
      ws.onMessage(() => emit('ws:pong'))
      emit('ws:ready')
    })
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== new URL(base).origin) return route.abort()
      const path = url.pathname
      if (!path.startsWith('/api/')) return route.continue()
      const reply = (json: unknown, status = 200) => route.fulfill({ json, status })
      if (path === '/api/auth/me') return reply({ user: { id: 'u' }, deviceId: 'device' })
      if (path === '/api/workspaces') return reply([{ id: 'w', name: '검수', role: 'owner' }])
      if (path.endsWith('/projects')) return reply([{ id: 'p', name: '프로젝트' }])
      if (path.endsWith('/challenges')) {
        state.reads++
        await state.read
        return reply(state.rows)
      }
      if (path.startsWith('/api/auth/2fa/')) {
        state.posts++
        const status = await state.submit
        return reply(status === 200 ? { ok: true } : { code: 'unavailable' }, status)
      }
      if (path.startsWith('/api/google/')) {
        if (route.request().headers()['x-aibo-device'] !== 'device') return reply({}, 401)
        state.google++
        await state.googleRead
        if (state.switched) return reply({ code: 'unauthenticated' }, 401)
        if (url.searchParams.get('range') === 'today' && state.todayStatus !== 200)
          return reply(
            { code: state.todayStatus === 401 ? 'unauthenticated' : 'google_reauth' },
            state.todayStatus
          )
        if (state.expired) return reply({ code: 'google_reauth' }, 409)
        if (path.endsWith('/drive')) return reply([{ id: 'd', name: '문서' }])
        return reply([
          { id: 'e', title: url.searchParams.get('range'), start: '2099-01-01', end: '2099-01-02' }
        ])
      }
      return reply([])
    })
    await page.goto(base + (returning ? '#google-briefing' : ''))
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const input = page.getByLabel('6자리 인증 코드')
    const enter = async () => {
      await input.focus()
      // Generate inside the browser so no test output or assertion can echo a code.
      await input.evaluate((el: HTMLInputElement) => {
        el.value = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n % 10).join('')
      })
    }
    const visibility = (hidden: boolean) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
        document.dispatchEvent(new Event('visibilitychange'))
      }, hidden)
    if (!returning) {
      await expect(button('긴급 확인')).toContainText('확인 1')
      await button('긴급 확인').tap()
    }
    await expect(input).toBeEnabled()
    await page.getByText('문서', { exact: true }).waitFor()
    return { page, button, input, enter, visibility, state, now, emit }
  }

  await t.test('background clears the field and resume waits for a fresh challenge', async (t) => {
    const { input, enter, visibility, state, page, now } = await open(t)
    await enter()
    const resume = pending<void>()
    state.read = resume.promise
    const before = state.reads
    const original = await input.elementHandle()
    await visibility(true)
    await expect(input).toHaveCount(0)
    assert.equal(await original!.evaluate((el: HTMLInputElement) => el.value.length), 0)
    await visibility(false)
    await expect.poll(() => state.reads).toBeGreaterThan(before)
    await expect(page.locator('input.otp:enabled')).toHaveCount(0)
    resume.resolve()
    await expect(input).toBeEnabled()
    assert.equal(await input.evaluate((el: HTMLInputElement) => el.value.length), 0)
    await enter()
    await visibility(true)
    await page.clock.setFixedTime(now + challengeTtlMs)
    await visibility(false)
    await page.getByText('승인이나 인증이 필요한 작업이 없어요.').waitFor()
    await expect(input).toHaveCount(0)
    assert.equal(state.posts, 0)
  })

  await t.test('page restore before the next render cannot retain an old code', async (t) => {
    const { page, input, enter, state } = await open(t)
    await enter()
    const before = state.reads
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await expect.poll(() => state.reads).toBeGreaterThan(before)
    await expect(input).toBeEnabled()
    assert.equal(await input.evaluate((el: HTMLInputElement) => el.value.length), 0)
    assert.equal(state.posts, 0)
  })

  await t.test('offline discards input, reconnect never replays it', async (t) => {
    const { page, input, enter, state } = await open(t)
    await enter()
    await page.context().setOffline(true)
    await page.locator('.offline').waitFor()
    await page.context().setOffline(false)
    await expect(input).toBeEnabled()
    assert.equal(await input.evaluate((el: HTMLInputElement) => el.value.length), 0)
    await page.keyboard.press('Enter')
    assert.equal(state.posts, 0)
  })

  await t.test('one submission across reopen, manual retry and delayed confirmation', async (t) => {
    const { page, input, enter, button, state } = await open(t)
    const response = pending<number>()
    state.submit = response.promise
    assert.ok(
      await page
        .locator('.sensitive')
        .evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth
        )
    )
    await enter()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect.poll(() => state.posts).toBe(1)
    await page.keyboard.press('Escape')
    await button('긴급 확인').press('Enter')
    await expect(input).toBeDisabled()
    response.resolve(503)
    await page.getByText('연결을 확인하고 다시 시도하세요.').waitFor()
    await expect(input).toBeEnabled()
    assert.equal(await input.evaluate((el: HTMLInputElement) => el.value.length), 0)
    const refresh = pending<void>()
    state.read = refresh.promise
    state.submit = Promise.resolve(200)
    await enter()
    await button('코드 전송').tap()
    await page.getByText('인증 코드를 전달했어요.').waitFor()
    await expect(input).toHaveCount(0)
    state.rows = []
    refresh.resolve()
    await page.getByText('승인이나 인증이 필요한 작업이 없어요.').waitFor()
    assert.equal(state.posts, 2)
  })

  await t.test('Google consent returns to the mobile briefing just once', async (t) => {
    const { page } = await open(t, false, true)
    assert.equal(new URL(page.url()).hash, '')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.locator('.hud')).toContainText('today')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  await t.test('A changed app login never sends the user to Google consent', async (t) => {
    const { page, state, visibility, input } = await open(t)
    state.switched = true
    await visibility(true)
    await visibility(false)
    await expect(page.getByRole('link', { name: 'Google 다시 연결' })).toHaveCount(0)
    await expect(
      page.getByRole('dialog').getByRole('button', { name: '로그인 변경 · 새로고침' })
    ).toHaveCount(1)
    await expect(page.locator('.hud')).toContainText('로그인 변경')
    await expect(input).toHaveValue('')
    state.switched = false
    await page.getByRole('dialog').getByRole('button', { name: '로그인 변경 · 새로고침' }).tap()
    await expect(page.locator('.hud')).toContainText('today')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  await t.test(
    'one changed cookie during a HUD poll invalidates all cached Google results until reload',
    async (t) => {
      const { page, state, button, emit } = await open(t, true)
      await button('이번 주').tap()
      await expect(page.getByText('week')).toBeVisible()
      const doc = page.getByText('문서', { exact: true })
      await expect(doc).toBeVisible()
      state.todayStatus = 401
      for (let i = 0; i < 4; i++) await page.clock.fastForward(15500)
      await expect(page.locator('.hud')).toContainText('로그인 변경')
      const sensitive = page.getByRole('dialog').getByRole('button', { name: '로그인 변경 · 새로고침' })
      await expect(sensitive).toHaveCount(1)
      await expect(doc).toHaveCount(0)
      await expect(page.getByText('week')).toHaveCount(0)
      const count = state.google
      state.todayStatus = 200
      emit('google:reauth')
      await page.keyboard.press('Escape')
      await button('긴급 확인').tap()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(sensitive).toHaveCount(1)
      await expect(page.getByRole('link', { name: 'Google 다시 연결' })).toHaveCount(0)
      assert.equal(state.google, count)
    }
  )

  await t.test('unavailable Google service never prompts for another consent', async (t) => {
    const { page, state } = await open(t, true)
    state.todayStatus = 503
    for (let i = 0; i < 4; i++) await page.clock.fastForward(15500)
    await expect(page.locator('.hud')).toContainText('Google 연결 재시도')
    await expect(page.getByRole('link', { name: 'Google 다시 연결' })).toHaveCount(0)
    state.todayStatus = 200
    await page.getByRole('dialog').getByRole('button', { name: 'Google 연결 재시도' }).tap()
    await expect(page.locator('.hud')).toContainText('today')
  })

  await t.test('hide private calendar and Drive until resume or reconnect finishes', async (t) => {
    const { page, button, state, visibility } = await open(t)
    await button('이번 주').tap()
    const doc = page.getByText('문서', { exact: true })
    for (const resume of [
      async () => {
        await visibility(true)
        await visibility(false)
      },
      async () =>
        page.evaluate(() => {
          window.dispatchEvent(new Event('pagehide'))
          window.dispatchEvent(new Event('pageshow'))
        }),
      async () => {
        await page.context().setOffline(true)
        await page.locator('.offline').waitFor()
        await page.context().setOffline(false)
      }
    ]) {
      await expect(doc).toBeVisible()
      await expect(page.getByText('week')).toBeVisible()
      const block = pending<void>()
      const count = state.google
      state.googleRead = block.promise
      try {
        await resume()
        await expect.poll(() => state.google).toBeGreaterThanOrEqual(count + 3)
        await expect(doc).toHaveCount(0)
        await expect(page.getByText('week')).toHaveCount(0)
        await expect(page.locator('.hud')).not.toContainText('today')
      } finally {
        block.resolve()
      }
    }
    await expect(doc).toBeVisible()
  })

  await t.test('Google reauth pauses reads and retries on focus without another socket', async (t) => {
    const { page, emit, state, input, button } = await open(t, true)
    state.expired = true
    emit('google:reauth')
    const reconnect = page.getByRole('dialog').getByRole('link', { name: 'Google 다시 연결' })
    await expect(reconnect).toHaveCount(1)
    await expect(reconnect).toHaveAttribute('href', '/api/google/start?from=mobile')
    await expect(reconnect).toHaveAttribute('target', '_blank')
    await expect(input).toBeEnabled()
    const before = state.google
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await focus()
    await expect.poll(() => state.google - before).toBe(3)
    await expect(reconnect).toHaveCount(1)
    for (let i = 0; i < 4; i++) await page.clock.fastForward(15500)
    await expect(input).toBeEnabled()
    assert.equal(state.google - before, 3)
    state.expired = false
    await focus()
    await page.getByText('문서', { exact: true }).waitFor()
    await button('이번 주').tap()
    await page.getByText('week').waitFor()
    await focus()
    await page.keyboard.press('Escape')
    await expect(page.locator('.hud')).toContainText('today')
    assert.equal(state.google - before, 6)
  })
})

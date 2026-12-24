import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

async function setup(t) {
  const streams = []
  // route.fulfill buffers the entire reply. Redirect just this route to a loopback
  // stream in the isolated fixture, leaving the real client's reader open during clicks.
  const fixture = await desktop(t, undefined, {
    modules: [
      async ({ app }) => {
        app.post('/api/test-stream', (req, reply) => {
          const stream = new PassThrough()
          const id = req.headers['x-aibo-turn']
          streams.push({
            ask: (frame) => stream.write(JSON.stringify(frame) + '\n'),
            finish: () =>
              stream.end(JSON.stringify({ type: 'result', result: { id, text: '✓' } }) + '\n'),
            cancel: () =>
              stream.end(JSON.stringify({ type: 'error', status: 503, code: 'cancelled' }) + '\n')
          })
          reply.type('application/x-ndjson').send(stream)
        })
      }
    ]
  })
  const { page, field, ws, root } = fixture
  const origin = new URL(page.url()).origin
  const endpoint = ws + '/assistant/read-access'
  const config = {
    binding: randomUUID(),
    provider: '검수 서비스 · 선택 모델',
    controls: { channel: 'ask', file: 'ask', calendar: 'ask' }
  }
  const calls = []
  const failures = []
  const pending = new Map()
  let status = 200
  await page.route(
    (url) => url.pathname === root + '/instructions',
    (route) => {
      if (route.request().headers().accept !== 'application/x-ndjson') failures.push('wrong transport')
      return route.continue({ url: origin + '/api/test-stream' })
    }
  )
  await page.route(
    (url) => url.pathname === endpoint || url.pathname.startsWith(endpoint + '/'),
    async (route) => {
      const req = route.request()
      if (!req.headers()['x-aibo-device']) failures.push('missing device')
      if (req.method() === 'GET') return route.fulfill({ json: config })
      const body = req.postDataJSON()
      const result = status
      status = 200
      if (req.method() === 'PUT') {
        const { category, policy } = body
        if (!isDeepStrictEqual(body, { binding: config.binding, category, policy }))
          failures.push('wrong binding or extra fields')
        if (result !== 200) return route.fulfill({ status: result, json: { code: 'stale' } })
        config.controls[category] = policy
        return route.fulfill({ json: config })
      }
      const id = new URL(req.url()).pathname.split('/').at(-1)
      const category = pending.get(id)
      const { decision } = body
      if (!category || req.method() !== 'POST' || !isDeepStrictEqual(body, { decision }))
        failures.push('wrong access target or extra fields')
      calls.push([id, decision])
      if (result !== 200) return route.fulfill({ status: result, json: { code: 'unavailable' } })
      if (decision !== 'once') config.controls[category] = decision
      return route.fulfill({ json: { ok: true } })
    }
  )
  t.after(() => assert.deepEqual(failures, []))
  const composer = field('아이보에게 질문')
  async function ask(category, subject) {
    const count = streams.length
    await composer.fill('검토 ' + (count + 1))
    await composer.press('Enter')
    await expect.poll(() => streams.length).toBe(count + 1)
    const stream = streams[count]
    const id = randomUUID()
    pending.set(id, category)
    stream.ask({
      type: 'read-access',
      id,
      category,
      subject,
      provider: config.provider
    })
    return { ...stream, id }
  }
  return {
    ...fixture,
    ask,
    composer,
    calls,
    streams,
    config,
    fail: (code) => {
      status = code
    }
  }
}

test('inline read access at 600×400 keeps drafts, retries only the decision, and supports revocation', async (t) => {
  const { page, button, dialog, ask, composer, calls, streams, config, fail } = await setup(t)
  await page.setViewportSize({ width: 600, height: 400 })
  const prompt = page.getByRole('group', { name: '비공개 채널 원문 공유' })
  const settings = {
    async click() {
      const all = button('모든 설정')
      if (!(await all.isVisible())) await button('말하기 설정').click()
      await all.click()
    }
  }
  await expect(prompt).toHaveCount(0)
  const first = await ask('channel', '비공개 채널에서 선택한 대화')
  await expect(prompt).toContainText('비공개 채널에서 선택한 대화')
  await expect(prompt).toContainText(config.provider)
  await expect(prompt).toBeInViewport({ ratio: 1 })
  await expect(dialog).toHaveCount(0)
  await expect(button('이번 요청만 허용')).toBeInViewport({ ratio: 1 })
  await expect(button('계속 차단')).toBeInViewport({ ratio: 1 })
  await expect(composer).toBeInViewport({ ratio: 1 })
  assert(await prompt.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await composer.fill('작성 중인 다음 질문')
  assert.equal(calls.length, 0)
  fail(503)
  await button('계속 허용').press('Shift+Tab')
  await expect(button('이번만 거절')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(button('이번 요청만 허용')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(prompt.getByRole('alert')).toBeVisible()
  await button('이번 요청만 허용').press('Space')
  await expect(prompt).toHaveCount(0)
  first.finish()
  await expect(composer).toHaveValue('작성 중인 다음 질문')
  assert.equal(config.controls.channel, 'ask')
  const second = await ask('file', '선택한 문서')
  await button('계속 차단').click()
  await expect(button('계속 차단')).toHaveCount(0)
  second.finish()
  const third = await ask('calendar', '선택한 날짜의 일정')
  await button('계속 허용').click()
  await expect(button('계속 허용')).toHaveCount(0)
  third.finish()
  assert.deepEqual(calls, [
    [first.id, 'once'],
    [first.id, 'once'],
    [second.id, 'deny'],
    [third.id, 'allow']
  ])
  assert.equal(streams.length, 3)
  await page.reload()
  await settings.click()
  const group = (name) => dialog.getByRole('group', { name, exact: true })
  const policy = (name, value) => group(name).getByRole('button', { name: value })
  await expect(dialog).toContainText(config.provider)
  await expect(policy('개인 파일', '계속 차단')).toHaveAttribute('aria-pressed', 'true')
  await expect(policy('일정', '계속 허용')).toHaveAttribute('aria-pressed', 'true')
  await policy('일정', '매번 묻기').press('Enter')
  await expect(policy('일정', '매번 묻기')).toHaveAttribute('aria-pressed', 'true')
  await policy('개인 파일', '매번 묻기').click()
  await expect(policy('개인 파일', '매번 묻기')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await settings.click()
  await expect(policy('일정', '매번 묻기')).toHaveAttribute('aria-pressed', 'true')
  assert.deepEqual(config.controls, { channel: 'ask', file: 'ask', calendar: 'ask' })
})

test('pending scopes follow their area and turn, disappear once their request ends, and never replay', async (t) => {
  const { page, button, field, dialog, ask, streams, calls, fail } = await setup(t)
  const first = await ask('file', '첫 문서')
  const access = page.getByRole('group', { name: '개인 파일 원문 공유' })
  await expect(access).toBeVisible()
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('연구')
  await dialog.getByRole('button', { name: '추가', exact: true }).click()
  await expect(access).toHaveCount(0)
  await button('기본 작업공간').click()
  await expect(access).toContainText('첫 문서')
  const second = await ask('calendar', '주간 일정')
  await expect(page.getByRole('group', { name: '일정 원문 공유' })).toBeVisible()
  first.cancel()
  await expect(access).toHaveCount(0)
  fail(404)
  await button('이번 요청만 허용').click()
  await expect(button('계속 허용')).toHaveCount(0)
  second.finish()
  const third = await ask('file', '다른 요청')
  await expect(access).toBeVisible()
  third.finish()
  await expect(access).toHaveCount(0)
  assert.deepEqual(calls, [[second.id, 'once']])
  assert.equal(streams.length, 3)
})

test('local settings ask about private things again for another model, and recover from a stale binding', async (t) => {
  const { page, ws, dialog, button, config, fail } = await setup(t)
  const origin = new URL(page.url()).origin
  await page.route(origin + '/', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace(
        '<html lang="ko">',
        '<html lang="ko" data-aibo-edition="local">'
      )
    })
  })
  const status = {
    character: 'default',
    configured: true,
    runtime: false,
    machines: [{ id: 'local', name: '검수', agents: ['codex'], git: false }],
    settings: {
      preferredHost: 'local',
      brain: { agent: 'codex', host: 'local', model: 'saved' },
      session: { agent: 'shell' },
      portraitHeight: 340,
      portraitCrop: 'bust',
      portraitVisible: false,
      voicePort: null
    }
  }
  // Core takes a moment to save, and until then the former model is the one that is asked about.
  const saving = Promise.withResolvers()
  await page.route(origin + ws + '/desktop', async (route) => {
    if (route.request().method() !== 'PUT') return route.fulfill({ json: status })
    status.settings = route.request().postDataJSON().settings
    await saving.promise
    config.binding = randomUUID()
    config.provider = '새로 고른 모델'
    config.controls = { channel: 'ask', file: 'ask', calendar: 'ask' }
    await route.fulfill({ json: status })
  })
  await page.route(origin + ws + '/desktop/brain/check', (route) =>
    route.fulfill({ json: { status: 'ready' } })
  )
  await page.route(
    (url) => url.pathname === ws + '/desktop/models',
    (route) => route.fulfill({ json: [{ id: 'other', name: '다른 모델' }] })
  )
  await page.reload()
  await page.setViewportSize({ width: 600, height: 400 })
  await button('아이보 설정').click()
  await expect(dialog).toContainText(config.provider)
  const group = dialog.getByRole('group', { name: '개인 파일' })
  const allow = group.getByRole('button', { name: '계속 허용' })
  fail(409)
  await allow.click()
  await expect(dialog).toContainText('저장 여부를 확인할 수 없어요.')
  assert.equal(config.controls.file, 'ask')
  config.binding = randomUUID()
  await button('다시 불러오기').click()
  await allow.click()
  await expect(allow).toHaveAttribute('aria-pressed', 'true')
  assert.equal(config.controls.file, 'allow')
  const before = config.provider
  await dialog.getByRole('combobox', { name: '모델', exact: true }).selectOption('other')
  await expect(dialog.getByRole('status').filter({ hasText: '준비됐어요' })).toBeVisible()
  await expect(dialog).toContainText(before)
  saving.resolve()
  await expect(dialog).toContainText('새로 고른 모델')
  await expect(group.getByRole('button', { name: '매번 묻기' })).toHaveAttribute('aria-pressed', 'true')
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
})

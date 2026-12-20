import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

// Core checks the fixture session and forwards the synthetic microphone's real
// multipart upload. No model, mic, playback device or saved audio is required.
async function voiceDesk(t, local = false) {
  delete process.env.AIBO_DESKTOP_TOKEN
  const voice = Fastify({ logger: false })
  await voice.register(multipart)
  const worker = { ready: true, playback: true, uploads: 0, fail: false }
  voice.get('/health', () => ({
    ready: worker.ready && worker.playback,
    stt: { ready: worker.ready },
    tts: { ready: worker.playback },
    voices: ['reader']
  }))
  voice.post('/transcribe', async (request, reply) => {
    const file = await request.file()
    const data = await file.toBuffer()
    if (file.mimetype !== 'audio/wav' || data.toString('ascii', 0, 4) !== 'RIFF' || data.length <= 44)
      return reply.code(400).send()
    worker.uploads++
    if (worker.fail) return reply.code(503).send()
    return { text: '받아쓴 문장' }
  })
  process.env.VOICE_URL = await voice.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    delete process.env.VOICE_URL
    await voice.close()
  })
  const env = await desktop(t)
  const { page, ws, title, field } = env
  if (local) {
    // Mimic the packaged desktop and its saved port without running Electron.
    await page.route(
      (url) => url.pathname === '/',
      async (route) => {
        const response = await route.fetch()
        await route.fulfill({
          response,
          body: (await response.text()).replace(
            '<html lang="ko">',
            '<html lang="ko" data-aibo-edition="local">'
          )
        })
      }
    )
    const settings = {
      voicePort: Number(new URL(process.env.VOICE_URL).port),
      portraitVisible: false,
      brain: { agent: 'off' }
    }
    await page.route('**' + ws + '/desktop', (r) =>
      r.fulfill({ json: { settings, machines: [], configured: true } })
    )
    await page.reload()
    await page.locator('.pc-model').waitFor()
  }
  let instructions = 0
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.endsWith('/instructions')) instructions++
  })
  t.after(() => assert.equal(instructions, 0))
  const mic = title('음성 입력')
  const stop = title('녹음 종료')
  const draft = field('아이보에게 질문')
  const status = page.locator('.d-voice-status')
  await mic.waitFor()
  const mockMedia = () =>
    page.evaluate(() => {
      const media = (window.media = { calls: 0, tracks: [], deny: false })
      navigator.mediaDevices.getUserMedia = async () => {
        media.calls++
        if (media.deny) throw new DOMException('denied', 'NotAllowedError')
        if (media.permission) await media.permission.promise
        const ctx = new AudioContext()
        const tone = ctx.createOscillator()
        const target = ctx.createMediaStreamDestination()
        tone.connect(target)
        tone.start()
        media.tracks.push(...target.stream.getTracks())
        return target.stream
      }
      // Wait for a real chunk before requesting stop, independent of machine speed.
      const start = MediaRecorder.prototype.start
      MediaRecorder.prototype.start = function () {
        media.recorder = this
        media.chunk = false
        this.addEventListener('dataavailable', (e) => {
          if (e.data.size) media.chunk = true
        })
        start.call(this, 100)
      }
    })
  await mockMedia()
  const tracks = () => page.evaluate(() => window.media.tracks.map((t) => t.readyState))
  async function dictate() {
    await mic.press('Space')
    await expect(stop).toBeFocused()
    await page.waitForFunction(() => window.media.chunk)
    await page.keyboard.press('Enter')
  }
  return { ...env, worker, mic, stop, draft, status, tracks, dictate, mockMedia }
}

test('Configured desktop checks STT before permission and retries into an editable draft at 600 × 400', async (t) => {
  const { page, worker, draft, status, tracks, mic, dictate, dialog, ws } = await voiceDesk(t, true)
  await page.setViewportSize({ width: 600, height: 400 })
  await draft.fill('기존 질문')
  worker.ready = false
  const health = page.waitForResponse('**' + ws + '/voice/health')
  await mic.click()
  assert.deepEqual(await (await health).json(), {
    workerReady: false,
    workerSttReady: false,
    workerTtsReady: true,
    ready: true,
    voices: ['reader']
  })
  await expect(status).toContainText('포트')
  await expect(status).toBeInViewport({ ratio: 1 })
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('기존 질문')
  await expect(dialog).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.media.calls), 0)

  worker.ready = true
  await page.route('**' + ws + '/voice/health', (route) => route.abort(), { times: 1 })
  await mic.click()
  await expect(draft).toBeFocused()
  await expect(status).toContainText('포트')
  assert.equal(await page.evaluate(() => window.media.calls), 0)
  await page.evaluate(() => {
    window.media.deny = true
  })
  await mic.press('Enter')
  await expect(status).toContainText('권한')
  await expect(draft).toBeFocused()
  await page.keyboard.type(' A')
  await page.evaluate(() => {
    window.media.deny = false
  })
  worker.fail = true
  await dictate()
  await expect(status).toContainText('서버 연결')
  await expect(draft).toHaveValue('기존 질문 A')
  assert.equal(worker.uploads, 1)
  worker.fail = false
  await dictate()
  await expect(draft).toHaveValue('기존 질문 A 받아쓴 문장')
  await expect(draft).toBeFocused()
  await expect(draft).toBeEditable()
  await expect(mic).toBeInViewport({ ratio: 1 })
  await expect(status).toHaveCount(0)
  assert.deepEqual(await tracks(), ['ended', 'ended'])
  assert.equal(worker.uploads, 2)
})

test('Dictation works without synthesis and a hidden or offline desktop releases the mic', async (t) => {
  const { page, worker, draft, mic, stop, tracks, dictate, ws } = await voiceDesk(t)
  await draft.fill('기록 중')
  // Minimize while the OS is still asking. A grant after restore must be discarded.
  await page.evaluate(() => {
    window.media.permission = Promise.withResolvers()
  })
  await mic.click()
  await page.waitForFunction(() => window.media.calls === 1)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    window.media.permission.resolve()
  })
  await expect.poll(tracks).toEqual(['ended'])
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(stop).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect.poll(tracks).toEqual(['ended', 'ended'])
  await expect(draft).toHaveValue('기록 중')
  assert.equal(worker.uploads, 0)
  for (const interruption of ['mute', 'ended', 'stop']) {
    await mic.click()
    await expect(stop).toBeVisible()
    await page.waitForFunction(() => window.media.chunk)
    await page.evaluate((event) => {
      if (event === 'stop') window.media.recorder.stop()
      else window.media.tracks.at(-1).dispatchEvent(new Event(event))
    }, interruption)
    await expect(mic).toBeEnabled()
    assert.equal((await tracks()).at(-1), 'ended')
    assert.equal(worker.uploads, 0)
  }
  worker.playback = false
  const gate = Promise.withResolvers()
  await page.route(
    '**' + ws + '/voice/transcribe',
    async (route) => {
      const response = await route.fetch()
      await gate.promise
      await route.fulfill({ response })
    },
    { times: 1 }
  )
  try {
    await dictate()
    await expect.poll(() => worker.uploads).toBe(1)
    const aborted = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/voice/transcribe'))
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await aborted
  } finally {
    gate.resolve()
  }
  await expect(mic).toBeEnabled()
  await expect(draft).toHaveValue('기록 중')
  await dictate()
  await expect(draft).toHaveValue('기록 중 받아쓴 문장')
  assert.equal(worker.uploads, 2)
  assert.deepEqual(await tracks(), Array(7).fill('ended'))
})

test('Hosted dictation discards late permission, recording and transcript across projects, areas and edits', async (t) => {
  const { page, worker, project, button, field, draft, mic, stop, tracks, dictate, ws, dialog } =
    await voiceDesk(t)
  await draft.fill('첫 질문')
  await project('두 번째', 'TWO')
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('검토')
  await dialog.getByRole('button', { name: '추가', exact: true }).click()
  await button('기본 작업공간').click()
  await draft.fill('다음 질문')
  await page.evaluate(() => {
    window.media.permission = Promise.withResolvers()
  })
  await mic.click()
  await page.waitForFunction(() => window.media.calls === 1)
  await page.getByTestId('project-switch-doc').click()
  await expect(draft).toHaveValue('첫 질문')
  await page.evaluate(() => window.media.permission.resolve())
  await expect.poll(tracks).toEqual(['ended'])
  await page.getByTestId('project-switch-two').click()
  await expect(draft).toHaveValue('다음 질문')
  await mic.click()
  await expect(stop).toBeVisible()
  await button('검토 작업공간').click()
  await expect.poll(tracks).toEqual(['ended', 'ended'])
  await expect(draft).toHaveValue('')
  await expect(mic).toBeEnabled()
  assert.equal(worker.uploads, 0)

  const held = Promise.withResolvers()
  await page.route(
    '**' + ws + '/voice/transcribe',
    async (route) => {
      const response = await route.fetch()
      await held.promise
      await route.fulfill({ response })
    },
    { times: 1 }
  )
  try {
    await dictate()
    await expect.poll(() => worker.uploads).toBe(1)
    await draft.fill('직접 입력한 질문')
    await expect(mic).toBeEnabled()
  } finally {
    held.resolve()
  }
  await button('기본 작업공간').click()
  await expect(draft).toHaveValue('다음 질문')
  await button('검토 작업공간').click()
  await expect(draft).toHaveValue('직접 입력한 질문')
  await mic.click()
  await expect(stop).toBeVisible()
  await page.getByTitle('계정 및 워크스페이스').click()
  await button('로그아웃').click()
  await page.locator('input[name=email]').waitFor()
  await expect.poll(tracks).toEqual(['ended', 'ended', 'ended', 'ended'])
  assert.equal(worker.uploads, 1)
})

test('Playback is independent of STT and a character switch releases the mic despite late events', async (t) => {
  const { page, ws, id, worker, mockMedia, draft, title, mic, stop, tracks, status } = await voiceDesk(t)
  let socket,
    handle = 'first'
  await page.routeWebSocket(
    (url) => url.pathname === '/api/ws',
    (route) => {
      socket = route
      route.connectToServer()
    }
  )
  await page.route('**' + ws + '/characters', (route) =>
    route.fulfill({
      json: [
        {
          id: handle,
          active: true,
          manifest: {
            handle,
            displayName: handle,
            voice: { voiceId: 'reader' },
            live2d: { modelJsonPath: '/data/characters/' + handle + '/model3.json' }
          }
        }
      ]
    })
  )
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await mockMedia()
  const name = page.locator('.d-assistant > .d-toolbar strong')
  await expect(name).toHaveText(handle)
  socket.send(JSON.stringify({ type: 'aibo:reply', projectId: id, text: '답변 한 건' }))
  worker.ready = false
  await mic.click()
  await expect(status).toContainText('서버 연결')
  const held = Promise.withResolvers()
  await page.route('**' + ws + '/voice/speak', async (route) => {
    await held.promise
    await route.fulfill({ status: 503 })
  })
  try {
    const playing = page.waitForRequest('**' + ws + '/voice/speak')
    await title('답변 듣기').click()
    await playing
    await draft.fill('계속 쓸 문장')
    worker.ready = true
    await mic.click()
    await expect(stop).toBeFocused()
  } finally {
    held.resolve()
  }
  await expect(status).toContainText('듣고 있어요')
  await page.evaluate(() => {
    window.lateStop = window.media.recorder.onstop
  })
  handle = 'second'
  socket.send(JSON.stringify({ type: 'character:active', handle }))
  await expect(name).toHaveText(handle)
  await expect.poll(tracks).toEqual(['ended'])
  await mic.press('Space')
  await expect(stop).toBeFocused()
  await page.evaluate(() => window.lateStop())
  await expect(stop).toBeFocused()
  await page.evaluate(() => window.media.recorder.dispatchEvent(new Event('error')))
  await expect(status).toContainText('마이크')
  await expect(draft).toHaveValue('계속 쓸 문장')
  await expect(draft).toBeFocused()
  assert.deepEqual(await tracks(), ['ended', 'ended'])
  assert.equal(worker.uploads, 0)
})

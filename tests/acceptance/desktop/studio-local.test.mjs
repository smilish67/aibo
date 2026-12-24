import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installStudio } from '../../../apps/core/src/characters/studio.ts'
import { pcmVoiceResponse } from '../../../apps/core/src/characters/system-voice.ts'
import { installDesktop } from '../../../apps/core/src/desktop/index.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'

// Dedicated test process. No real model, runtime, speech synthesis, CLI or native dialog.
test('local studio · signed models, retained draft, voice provisioning, playback and activation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-local-'))
  const pickerKey = randomBytes(32).toString('hex')
  for (const key of Object.keys(process.env)) {
    if (/^(GOOGLE_|PUBLIC_ORIGIN|VOICE_URL|AIBO_(?!LANGUAGE)|DATABASE_URL)/.test(key))
      delete process.env[key]
  }
  process.env.AIBO_DESKTOP_TOKEN = pickerKey
  const voice = Fastify({ logger: false })
  let browser,
    core,
    redirect = true,
    followed = false,
    played = false,
    calls = 0
  t.after(async () => {
    await browser?.close()
    await core?.close()
    await voice.close()
    await rm(root, { recursive: true, force: true })
  })
  voice.get('/health', async () => ({
    ready: false,
    tts: { ready: true },
    stt: { ready: false },
    voices: ['reader']
  }))
  voice.post('/redirected', async () => {
    followed = true
    return {}
  })
  voice.post('/speak', async (req, reply) => {
    if (redirect) return reply.redirect('/redirected', 307)
    const { voice, emotion, sessionId, text } = req.body
    played =
      voice.provider === 'local-tts' &&
      voice.voiceId === 'reader' &&
      voice.speed === 1.05 &&
      emotion === 'happy'
    const response = pcmVoiceResponse(Buffer.alloc(22050), { text, sessionId, emotion })
    return reply.type('application/x-ndjson').send(await response.text())
  })
  const port = new URL(await voice.listen({ host: '127.0.0.1', port: 0 })).port
  const folder = join(root, 'selected')
  await mkdir(folder)
  const put = (name, content = '{}') => writeFile(join(folder, name), content, { mode: 0o600 })
  await put('model.moc3', 'MOC3 marker')
  await put('face.png', 'marker')
  await put('a.exp3.json')
  await put('b.motion3.json')
  await put('broken.onnx', 'marker')
  const file = '첫 모델.model3.json'
  const description = (name) =>
    JSON.stringify({
      Version: 3,
      FileReferences: {
        Moc: 'model.moc3',
        Textures: ['face.png'],
        Expressions: [{ Name: 'Rest', File: 'a.exp3.json' }],
        Motions: { [name]: [{ File: 'b.motion3.json' }], Wave: [{ File: 'b.motion3.json' }] }
      }
    })
  await put(file, description('Idle'))
  const pair = { expression: 'Rest', motion: 'Idle' }
  const proposal = {
    displayName: '겨울',
    personaPrompt: '문서를 정리한다.',
    speechStyle: '짧은 존댓말',
    sample: '함께 읽을까요?',
    emotionMap: {
      neutral: pair,
      alert: pair,
      thinking: pair,
      apologetic: pair,
      happy: { ...pair, motion: 'NotInPack' }
    }
  }
  browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu', '--mute-audio'],
    executablePath: process.env.CHROMIUM_PATH
  })
  // Nothing here may find or start the agent installed for the person who runs this.
  process.env.HOME = root
  process.env.PATH = root
  if (process.platform !== 'win32')
    await writeFile(
      join(root, 'agy'),
      '#!/bin/sh\n[ "$1" = models ] || exit 1\nprintf "different-model\\tDifferent model\\n"\n',
      { mode: 0o700 }
    )
  core = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installDesktop,
      installCharacters,
      installDesk,
      installWork,
      installApps,
      installArcadia,
      installAssistant,
      (ctx) => installStudio(ctx, async () => (++calls === 1 ? 'invalid' : JSON.stringify(proposal))),
      installShell
    ],
    join(root, 'data')
  )
  const origin = await core.listen({ host: '127.0.0.1', port: 0 })
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1200, height: 740 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  page.setDefaultTimeout(8000)
  await page.route(
    (url) => url.origin !== origin,
    (r) => r.abort()
  )
  await page.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (ws) => ws.close()
  )
  // The native packager sets this same edition attribute.
  await page.addInitScript(() => {
    const mark = () => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    }
    const observer = new MutationObserver(mark)
    observer.observe(document, { childList: true })
    mark()
  })
  const directory = {
    path: folder,
    signature: createHmac('sha256', pickerKey)
      .update('folder\0' + folder)
      .digest('hex')
  }
  await page.addInitScript((selection) => {
    window.aiboPC = {
      pickDirectory: async () => selection,
      revealLibrary: async () => false,
      openPage: async () => true
    }
  }, directory)
  async function api(path, data, status = 200, client = page.request) {
    const res = await client.fetch(origin + '/api/' + path, {
      headers: { origin },
      method: data ? 'POST' : 'GET',
      data,
      maxRedirects: 0
    })
    assert.equal(res.status(), status)
    return res.json()
  }
  const register = (client) =>
    api(
      'auth/register',
      { email: randomUUID() + '@example.invalid', password: randomUUID(), name: '검수자' },
      200,
      client
    )
  await register(page.request)
  const [workspace] = await api('workspaces')
  const base = 'workspaces/' + workspace.id + '/'
  const chars = base + 'characters'
  await api(base + 'projects', { name: '작업', keyPrefix: 'LAB' })
  const peer = await browser.newContext()
  const { user } = await register(peer.request)
  await api(base + 'invites', { userId: user.id, role: 'member' })
  await api(base + 'desktop/voices/inspect', directory, 403, peer.request)
  await api(chars + '/local/inspect', { ...directory, path: root }, 403)
  await page.goto(origin)
  await page.locator('.d-network.online').waitFor()
  const studio = page.locator('.aibo-studio')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => studio.getByLabel(name, { exact: true })
  const fits = async () => assert(await studio.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.getByTestId('nav-studio').click()
  const refreshed = page.waitForResponse(
    async (r) => r.url().endsWith('/desktop') && (await r.json()).character !== 'amadeus'
  )
  await button('Live2D 폴더 가져오기').press('Enter')
  await expect(field('표시 이름')).toHaveValue('첫 모델')
  await expect(studio.locator('nav button[aria-pressed]')).toHaveCount(1)
  await expect(studio.locator('[data-stage=failed]')).toBeVisible()
  await expect(studio.getByRole('region', { name: '캐릭터를 움직이는 파일' })).toBeVisible()
  const [original] = await api(chars)
  const first = chars + '/' + original.manifest.handle
  await api(first + '/studio/draft', { brief: '검수' }, 403, peer.request)
  await api(first + '/activate', {}, 403, peer.request)
  assert.equal(calls, 0)
  // The first one there is comes on without being asked for.
  assert.equal((await (await refreshed).json()).character, original.manifest.handle)
  await expect(button('활성 캐릭터')).toBeDisabled()
  await button('새 캐릭터').click()
  await expect(field('원하는 성격과 말투')).toBeFocused()
  await field('원하는 성격과 말투').fill('차분한 문서 검토')
  await page.keyboard.press('Tab')
  await expect(button('초안 만들기')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(studio.getByRole('alert')).toContainText('초안 형식')
  await expect(field('원하는 성격과 말투')).toHaveValue('차분한 문서 검토')
  await button('초안 만들기').click()
  await expect(field('표시 이름')).toHaveValue('겨울')
  await expect(studio.getByText(/기존 감정 설정을 유지/)).toBeVisible()
  await expect(field('기쁨 모션')).toHaveValue('Idle')
  await field('기쁨 모션').fill('Unknown')
  await expect(field('기쁨 모션')).toHaveAttribute('aria-invalid', 'true')
  await expect(button('새 캐릭터로 저장')).toBeDisabled()
  await field('기쁨 모션').fill('Wave')
  await expect(studio.locator('aside')).toContainText('표정 Rest · 모션 Wave')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('project-tab-bar')).toBeVisible()
  await page.getByTestId('nav-studio').click()
  await expect(field('표시 이름')).toHaveValue('겨울')
  await put('두 번째.model3.json', description('Still'))
  await button('Live2D 폴더 가져오기').click()
  await studio.getByRole('button', { name: /두 번째 · 표정/ }).click()
  await expect(field('표시 이름')).toHaveValue('두 번째')
  await studio.locator('nav button').filter({ hasText: '첫 모델' }).click()
  const second = (await api(chars)).find((c) => c.id !== original.id)
  // Another one never takes its place unasked.
  assert.equal(second.active, false)
  const model = field('새 캐릭터의 모델')
  await model.selectOption(second.manifest.handle)
  await expect(field('기쁨 모션')).toHaveValue('Still')
  await model.selectOption(original.manifest.handle)
  await expect(field('기쁨 모션')).toHaveValue('Wave')
  await expect(field('샘플 문장')).toHaveValue(proposal.sample)
  await page.setViewportSize({ width: 600, height: 400 })
  await fits()
  await button('음성 모델 관리').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('내 음성 모델 가져오기').click()
  await button('모델 폴더 선택').click()
  await expect(dialog.getByText(/호환되는 모델을 찾지/)).toBeVisible()
  await put('sample.onnx', 'marker')
  await put(
    'sample.onnx.json',
    JSON.stringify({
      audio: { sample_rate: 22050 },
      num_speakers: 1,
      espeak: { voice: 'ko' },
      phoneme_id_map: {}
    })
  )
  await button('모델 폴더 선택').press('Enter')
  await expect(dialog.getByText(/파일과 설정을 확인/)).toBeVisible()
  await expect(dialog.getByText(/1개를 제외/)).toBeVisible()
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await expect(button('설치')).toBeDisabled()
  await dialog.getByText('음성 인식 및 별도 음성 서버 연결').click()
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/desktop') && r.request().method() === 'PUT'
  )
  await dialog.getByLabel('로컬 음성 포트').fill(port)
  await dialog.getByLabel('로컬 음성 포트').press('Enter')
  const result = await saved
  assert.equal(result.status(), 200)
  const { settings, character } = await result.json()
  assert.equal(settings.voicePort, Number(port))
  if (process.platform !== 'win32') {
    assert.equal(settings.brain.agent, 'agy')
    const changed = await page.request.put(origin + '/api/' + base + 'desktop', {
      headers: { origin },
      data: { settings: { ...settings, brain: { ...settings.brain, model: 'missing' } }, character }
    })
    assert.equal(changed.status(), 422)
    assert.equal((await changed.json()).code, 'unavailable_model')
  }
  const answering = dialog.getByText(/음성 합성 가능 · 받아쓰기 준비 안 됨 · reader/)
  await expect(answering).toBeVisible()
  await expect(field('화자').locator('option')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await button('음성 모델 관리').click()
  await dialog.getByText('음성 인식 및 별도 음성 서버 연결').click()
  await expect(answering).toBeVisible()
  await button('캐릭터 제작소에서 목소리 선택').click()
  await expect(field('화자')).toBeFocused()
  await field('화자').selectOption('reader')
  await studio.getByRole('slider', { name: /속도/ }).press('ArrowRight')
  await studio.locator('.studio-emotes').getByRole('button', { name: '기쁨' }).click()
  await button('들어보기').click()
  await expect(studio.getByText(/재생하지 못했어요/)).toBeVisible()
  assert.equal(followed, false)
  await expect(field('샘플 문장')).toHaveValue(proposal.sample)
  redirect = false
  await expect(button('들어보기')).toBeEnabled()
  await button('들어보기').press('Enter')
  await expect(studio.getByText('재생이 끝났어요.')).toBeVisible()
  assert(played)
  await fits()
  assert.equal((await api(chars)).length, 2)
  await model.selectOption(second.manifest.handle)
  await expect(field('화자')).toHaveValue('reader')
  await expect(button('새 캐릭터로 저장')).toBeEnabled()
  await button('새 캐릭터로 저장').click()
  await expect(studio.getByText(/새 캐릭터로 저장했어요/)).toBeVisible()
  await expect(field('샘플 문장')).toHaveValue(proposal.sample)
  assert.equal((await api(chars))[0].id, original.id)
  // Disconnect only events. The local HTTP write must refresh the active
  // profile and its settings even without the broadcast.
  await page.routeWebSocket('**/api/ws?*', (ws) => ws.close())
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await page.locator('.d-network.offline').waitFor({ state: 'attached' })
  const changed = page.waitForResponse(
    (r) => r.url().endsWith('/desktop') && r.request().method() === 'GET'
  )
  await button('활성 캐릭터로 지정').press('Enter')
  await expect(studio.getByText(/활성 캐릭터로 지정했어요/)).toBeVisible()
  const [active] = await api(chars)
  assert.equal(active.manifest.displayName, '겨울')
  assert.equal((await (await changed).json()).character, active.manifest.handle)
  await page.reload()
  await page.getByTestId('nav-studio').click()
  await expect(field('표시 이름')).toHaveValue('겨울')
  await expect(field('화자')).toHaveValue('reader')
  await expect(field('기쁨 모션')).toHaveValue('Still')
  await fits()
  assert.deepEqual(errors, [])
})

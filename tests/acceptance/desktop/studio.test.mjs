import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ZipFile } from 'yazl'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { build } from 'vite'
import { fixture } from '../../../apps/core/test/fixture.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installStudio } from '../../../apps/core/src/characters/studio.ts'

const rest = { expression: 'Rest', motion: 'Idle' }
const smile = { expression: 'Smile', motion: 'Wave' }
const emotionMap = { neutral: rest, thinking: rest, alert: rest, happy: rest, apologetic: rest }
const manifest = {
  handle: 'studio-test',
  displayName: '봄',
  voice: { provider: 'local-tts', voiceId: 'absent', speed: 1, pitch: 0 },
  live2d: {
    modelJsonPath: '/data/characters/studio-test/model3.json',
    idleMotion: 'Idle',
    lipSyncParam: 'Mouth'
  },
  personaPrompt: '함께 읽기',
  emotionMap
}
const proposal = {
  displayName: '가을',
  personaPrompt: '읽을거리를 정리한다.',
  speechStyle: '명료한 존댓말',
  sample: '같이 읽어 볼까요?',
  emotionMap: { ...emotionMap, happy: smile }
}

function resources(profile) {
  return {
    'manifest.json': JSON.stringify(profile),
    'model3.json': JSON.stringify({
      Version: 3,
      FileReferences: {
        Moc: 'body.moc3',
        Textures: ['face.png'],
        Expressions: [
          { Name: 'Rest', File: 'rest.json' },
          { Name: 'Smile', File: 'smile.json' }
        ],
        Motions: { Idle: [{ File: 'idle.json' }], Wave: [{ File: 'wave.json' }] }
      }
    }),
    'body.moc3': 'MOC3 marker',
    'face.png': 'marker',
    'rest.json': '{}',
    'smile.json': '{}',
    'idle.json': '{}',
    'wave.json': '{}'
  }
}
async function archive() {
  const zip = new ZipFile()
  for (const [name, text] of Object.entries(resources(manifest))) zip.addBuffer(Buffer.from(text), name)
  zip.end()
  return buffer(zip.outputStream)
}

// Exercise the shipped React entry and real Core routes. No runtime scripts, renderer,
// model weights, audio, GPU or external agent are used by this isolated fixture.
test('Studio ZIP → review → create → activate → reload, including an offline retry', async (t) => {
  delete process.env.VOICE_URL
  let online = false
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, rollupOptions: { input: 'tests/stage/index.html' } }
  })
  const {
    app,
    w,
    base,
    data: root
  } = await fixture(t, [
    installCharacters,
    (ctx) => installStudio(ctx, async () => (online ? JSON.stringify(proposal) : undefined)),
    async ({ app }) => {
      for (const file of built.output) {
        if (!/\.(html|js|css)$/.test(file.fileName)) continue
        const html = file.fileName.endsWith('.html')
        app.get(html ? '/' : '/' + file.fileName, async (_, reply) =>
          reply
            .type(
              html ? 'text/html; charset=utf-8' : file.type === 'chunk' ? 'text/javascript' : 'text/css'
            )
            .send(file.type === 'chunk' ? file.code : file.source)
        )
      }
    }
  ])
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu'],
    executablePath: process.env.CHROMIUM_PATH
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 720 },
      serviceWorkers: 'block'
    })
    await page.route(
      (url) => url.origin !== origin,
      (route) => route.abort()
    )
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(6000)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const field = (name) => page.getByLabel(name, { exact: true })
    const list = async () => (await app.inject(base + '/characters')).json()
    const fits = async () =>
      assert(await page.locator('.aibo-studio').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await page.goto(origin + '/?' + w + '#studio')
    await expect(page.getByRole('heading', { name: '첫 캐릭터를 데려오세요' })).toBeVisible()
    const choose = page.waitForEvent('filechooser')
    await button('ZIP 등록').click()
    await (
      await choose
    ).setFiles({ name: 'test.zip', mimeType: 'application/zip', buffer: await archive() })
    await expect(field('표시 이름')).toHaveValue('봄')
    // The first one there is comes on without being asked for.
    await expect(button('활성 캐릭터')).toBeDisabled()
    assert.equal((await list())[0].active, true)
    await expect(page.getByText(/런타임 설치 필요/)).toBeVisible()
    await expect(button('들어보기')).toBeDisabled()
    await expect(page.locator('nav button[aria-pressed]')).toHaveCount(1)
    await fits()
    await button('새 캐릭터').click()
    await expect(button('변경 저장')).toHaveCount(0)
    await expect(field('원하는 성격과 말투')).toBeFocused()
    await field('원하는 성격과 말투').fill('독서 동료')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText('에이전트에 연결하지 못했어요')
    await expect(field('원하는 성격과 말투')).toHaveValue('독서 동료')
    online = true
    await button('초안 만들기').click()
    await expect(field('표시 이름')).toHaveValue(proposal.displayName)
    await expect(field('말투')).toHaveValue(proposal.speechStyle)
    await expect(field('기쁨 표정')).toHaveValue('Smile')
    await expect(field('기쁨 모션')).toHaveValue('Wave')
    assert.equal((await list()).length, 1)
    await button('요청 전으로').click()
    await expect(field('표시 이름')).toHaveValue('')
    await button('초안 만들기').click()
    await expect(field('표시 이름')).toHaveValue('가을')
    await page.setViewportSize({ width: 390, height: 620 })
    await fits()
    await page.locator('.studio-emotes').getByRole('button', { name: '기쁨' }).click()
    await expect(page.locator('aside')).toContainText('가을 · 기쁨')
    const load = async (value) =>
      page.locator('input[accept^=".json"]').setInputFiles({
        name: 'map.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(value))
      })
    await load({ ...emotionMap, alert: { ...rest, motion: 'missing' } })
    await expect(page.getByRole('alert')).toContainText('기존 설정을 유지했어요')
    await expect(field('기쁨 모션')).toHaveValue('Wave')
    const download = page.waitForEvent('download')
    await button('감정 설정 저장').click()
    const data = JSON.parse((await buffer(await (await download).createReadStream())).toString())
    assert.deepEqual(data, proposal.emotionMap)
    await load({ ...data, thinking: smile })
    await expect(field('생각 중 모션')).toHaveValue('Wave')
    await field('말투').fill('조용한 존댓말')
    await button('새 캐릭터로 저장').click()
    await expect(page.getByText(/새 캐릭터로 저장했어요/)).toBeVisible()
    assert.equal((await list()).length, 2)
    // Another one never takes its place unasked.
    assert.equal((await list()).find((c) => c.active).manifest.displayName, '봄')
    await button('활성 캐릭터로 지정').press('Enter')
    await expect(page.getByText(/활성 캐릭터로 지정했어요/)).toBeVisible()
    await page.reload()
    await expect(field('표시 이름')).toHaveValue('가을')
    await expect(field('말투')).toHaveValue('조용한 존댓말')
    await expect(field('생각 중 모션')).toHaveValue('Wave')
    await field('표시 이름').fill('가을 편집')
    await button('봄').click()
    await expect(field('표시 이름')).toHaveValue('봄')
    await page.locator('nav button').filter({ hasText: '가을' }).click()
    await expect(field('표시 이름')).toHaveValue('가을 편집')
    await button('변경 저장').click()
    await expect(page.getByText('설정을 저장했어요.')).toBeVisible()
    assert.equal((await list())[0].manifest.displayName, '가을 편집')
    await field('표시 이름').fill('편집 중인 이름')
    const active = (await list())[0].manifest
    await app.inject({
      method: 'PUT',
      url: base + '/characters/' + active.handle,
      payload: { ...active, displayName: '다른 기기' }
    })
    await button('변경 저장').click()
    await expect(page.getByRole('alert')).toContainText('다른 곳에서 설정을 변경했어요')
    await expect(field('표시 이름')).toHaveValue('편집 중인 이름')
    await button('편집 되돌리기').click()
    await expect(field('표시 이름')).toHaveValue('다른 기기')
    const dir = join(root, 'characters', 'local')
    await mkdir(dir)
    await button('새로고침').click()
    await expect(button('local · 파일 확인')).toBeDisabled()
    const files = resources({
      ...manifest,
      handle: 'local',
      displayName: '로컬 모델',
      live2d: { ...manifest.live2d, modelJsonPath: '/data/characters/local/model3.json' }
    })
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
    await button('새로고침').click()
    await button('로컬 모델').click()
    await expect(field('표시 이름')).toHaveValue('로컬 모델')
    await field('기쁨 모션').fill('Missing')
    await expect(button('변경 저장')).toBeDisabled()
    await field('기쁨 모션').fill('Wave')
    await expect(button('변경 저장')).toBeEnabled()
    await fits()
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const volume = process.env.TEST_CHARACTER_VOLUME ?? 'aibo_characters'
docker('volume', 'inspect', volume)
const cid = docker(
  'run',
  '--rm',
  '-d',
  '-w',
  '/aibo',
  '-u',
  '1000:1000',
  '--mount',
  'type=bind,source=' + process.cwd() + ',target=/aibo,readonly',
  '--mount',
  'type=volume,source=' + volume + ',target=/data/characters,readonly',
  '-p',
  '127.0.0.1::4510',
  'node:24-bookworm-slim',
  'node',
  '--import',
  'tsx',
  'tests/stage/server.ts'
)
let vite, browser
try {
  let w
  for (let i = 0; i < 45 && !w; i++) {
    await delay(300)
    const text = docker('logs', cid)
    w = text.match(/workspace ([\w-]+)/)?.[1]
  }
  assert(w, 'Missing fixture workspace')
  const target = 'http://' + docker('port', cid, '4510/tcp')
  vite = await createServer({
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': target } },
    logLevel: 'error'
  })
  await vite.listen()
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 390, height: 620 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (!r.ok() && r.status() !== 304) console.error(r.status(), r.url())
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text().slice(0, 300))
  })
  await page.goto(vite.resolvedUrls.local[0] + 'tests/stage/?' + w)
  await page.waitForSelector('[data-stage=ready]', { timeout: 15000 })
  await page.waitForFunction(() => JSON.parse(document.body.dataset.stats ?? '{}').frames > 1)
  const idle = await page.evaluate(() => JSON.parse(document.body.dataset.stats))
  const original = await page.screenshot()
  await page.mouse.click(180, 220)
  await page.waitForFunction(
    () => JSON.parse(document.body.dataset.stats ?? '{}').mouth > 0.5,
    undefined,
    { timeout: 10000 }
  )
  const speak = await page.evaluate(() => JSON.parse(document.body.dataset.stats))
  const active = await page.screenshot()
  assert.equal(idle.mouth, 0)
  assert.equal(speak.emotion, 'happy')
  assert(original.length > 8000 && active.length > 8000)
  assert(!original.equals(active))
  const studioUrl = vite.resolvedUrls.local[0] + 'tests/stage/?' + w + '#studio'
  await page.setViewportSize({ width: 1100, height: 820 })
  await page.goto(studioUrl)
  await page.reload()
  await page.waitForSelector('.studio-preview[data-stage=ready]')
  await page.getByLabel('미안함 모션').fill('BowOnce')
  await page.getByLabel('표시 이름').fill('아마데우스 테스트')
  await page.getByRole('button', { name: '변경 저장' }).click()
  await page.getByText('설정을 저장했습니다.').waitFor()
  await page.reload()
  await page.waitForSelector('.studio-preview[data-stage=ready]')
  assert.equal(await page.getByLabel('미안함 모션').inputValue(), 'BowOnce')
  assert.equal(await page.getByLabel('표시 이름').inputValue(), '아마데우스 테스트')
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForTimeout(150)
    assert(
      await page.evaluate(() => {
        const p = document.querySelector('.aibo-studio')
        return p.scrollWidth <= p.clientWidth + 1
      })
    )
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      mounted: true,
      editorSaved: true,
      renderedBytes: active.length,
      idle,
      speak,
      renderer: 'headless Chromium, software WebGL'
    })
  )
} finally {
  await browser?.close()
  await vite?.close()
  try {
    docker('rm', '-f', cid)
  } catch {}
}

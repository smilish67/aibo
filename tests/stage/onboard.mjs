import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// A ready canvas can be transparent if two models share GL resources across
// contexts. Sample the two drawing buffers before compositing, and discard
// pixels in the page. The runner receives a boolean, never model assets.
async function checkPortraits(page, count) {
  // Register the readback after the animation callbacks, not during loading.
  // Otherwise readPixels can see a cleared frame before the next redraw.
  await page.locator('.d-assistant .d-portrait[data-stage=ready]').waitFor()
  await page.locator('.studio-preview[data-stage=ready]').waitFor({
    state: count === 2 ? 'visible' : 'detached'
  })
  await page.waitForFunction(
    (expected) => {
      const stages = document.querySelectorAll('.studio-preview, .d-assistant .d-portrait')
      if (stages.length !== expected) return false
      const probe = document.createElement('canvas')
      probe.width = probe.height = 32
      const context = probe.getContext('2d', { willReadFrequently: true })
      return Array.from(stages).every((stage) => {
        const canvas =
          stage.querySelector('canvas') ??
          stage.querySelector('iframe')?.contentDocument?.querySelector('canvas')
        if (stage.dataset.stage !== 'ready' || !canvas?.width || !canvas.height) return false
        const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
        if (!gl || gl.getError() !== gl.NO_ERROR) return false
        context.clearRect(0, 0, 32, 32)
        context.drawImage(canvas, 0, 0, 32, 32)
        const pixels = context.getImageData(0, 0, 32, 32).data
        return pixels.some((value, i) => i % 4 === 3 && value > 40)
      })
    },
    count,
    { polling: 'raf', timeout: 9000 }
  )
}

// Use only the disposable Core URL allocated by hosted.mjs. Never reuse a
// browser profile or credentials. No stored state or login screenshots.
export async function firstUse(address, credentials, handle) {
  assert.equal(new URL(address).hostname, '127.0.0.1')
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage({
      baseURL: address,
      locale: 'ko-KR',
      viewport: { width: 1440, height: 880 }
    })
    page.setDefaultTimeout(18000)
    const button = (name, where = page) => where.getByRole('button', { name, exact: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    page.on('console', (line) => {
      if (/WebGL: INVALID_OPERATION/.test(line.text())) errors.push('invalid WebGL operation')
    })
    await page.goto('/')
    await button('처음이신가요? 계정 만들기').click()
    await page.getByLabel('이름', { exact: true }).fill('아이보')
    await page.getByLabel('이메일', { exact: true }).fill(credentials.email)
    await page
      .getByLabel('비밀번호', { exact: true })
      .fill(credentials.password)
      .catch(() => {
        throw Error('Password control unavailable')
      })
    await button('계정 만들기').click()
    await page.locator('.d-network.online').waitFor()
    await button('프로젝트 만들기', page.locator('.d-welcome')).click()
    await page.getByLabel('프로젝트 이름', { exact: true }).fill('자막 검수')
    await page.getByText('고급 옵션', { exact: true }).click()
    await page.getByLabel('이슈 키', { exact: true }).fill('DR')
    await button('만들기', page.getByRole('dialog')).click()
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    const waiting = page.waitForResponse((r) => r.url().endsWith('/characters/mounts'))
    await page.locator('.d-rail').getByTitle('캐릭터제작소', { exact: true }).click()
    const available = (await (await waiting).json()).find((m) => m.handle === handle && m.valid)
    assert.ok(available, 'Valid external character required')
    await button(available.displayName, page.locator('.studio-mounts')).click()
    await page.locator('.studio-preview[data-stage=ready]').waitFor()
    await button('활성 캐릭터로 지정').click()
    await button('활성 캐릭터').waitFor()
    const portrait = page.locator('.d-assistant [data-stage=ready]')
    await portrait.waitFor()
    await checkPortraits(page, 2)
    await page.keyboard.press('Escape')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    await checkPortraits(page, 1)
    await page.reload()
    await portrait.waitFor()
    await page.locator('.d-rail').getByTitle('자막 검수', { exact: true }).waitFor()
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    await page.locator('.d-rail').getByTitle('캐릭터제작소', { exact: true }).click()
    await checkPortraits(page, 2)
    await page.keyboard.press('Escape')
    await checkPortraits(page, 1)
    assert.deepEqual(errors, [])
    console.log(
      'New owner → first project → preview and assistant both visible → restored after reload and studio reentry'
    )
  } finally {
    await browser.close()
  }
}

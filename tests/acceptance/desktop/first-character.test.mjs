import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

// Stand-ins that carry only what each of the three files is recognised by.
const files = {
  'pixi.min.js': '/*!\n * pixi.js - v6.5.10\n */',
  'live2dcubismcore.min.js': '/* Live2D Cubism Core */',
  'pixi-live2d-display-cubism4.min.js': 'class Cubism4InternalModel {}'
}
const saved = (name, text) => ({ name, mimeType: 'text/javascript', buffer: Buffer.from(text) })

test('the empty studio on the PC says which files are missing and takes them in under any name', async (t) => {
  // Only the PC has these files added from the screen. No agent is looked for.
  const token = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
  t.after(() => {
    if (token === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = token
  })
  const { page, button } = await desktop(t)
  const opened = []
  await page.exposeFunction('openedPage', (name) => opened.push(name))
  await page.addInitScript(() => {
    window.aiboPC = { openPage: async (name) => (await window.openedPage(name), true) }
    // The packaged app marks its page like this.
    const mark = () => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    }
    const observer = new MutationObserver(mark)
    observer.observe(document, { childList: true })
    mark()
  })
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await page.getByTestId('nav-studio').click()
  const studio = page.locator('.aibo-studio')
  const parts = studio.getByRole('region', { name: '캐릭터를 움직이는 파일' })
  const part = (name) =>
    parts.getByRole('button', { name: new RegExp('^' + name.replaceAll('.', '\\.')) })
  await expect(studio.getByRole('heading', { name: '첫 캐릭터를 데려오세요' })).toBeVisible()
  for (const name of Object.keys(files)) await part(name).click()
  await button('모델이 없다면 Live2D 공식 샘플로 시작해 보세요').click()
  await expect.poll(() => opened).toEqual(['pixi', 'live2d-core', 'live2d-display', 'live2d-samples'])

  await page.setViewportSize({ width: 600, height: 400 })
  const add = button('저장한 파일 넣기')
  await add.scrollIntoViewIfNeeded()
  await expect(add).toBeInViewport({ ratio: 1 })
  assert(await studio.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  async function choose(...chosen) {
    const chooser = page.waitForEvent('filechooser')
    await add.click()
    await (await chooser).setFiles(chosen)
  }
  await choose(
    saved('download (3).txt', files['pixi.min.js']),
    saved('live2dcubismcore.min.js', '<!doctype html><title>Download</title>')
  )
  await expect(parts.getByRole('alert')).toContainText('1개는 다른 파일이에요')
  await expect(part('pixi.min.js')).toBeDisabled()
  await expect(part('pixi.min.js').getByLabel('준비됨')).toBeVisible()
  await expect(part('live2dcubismcore.min.js')).toBeEnabled()
  await choose(
    saved('a.js', files['live2dcubismcore.min.js']),
    saved('b.js', files['pixi-live2d-display-cubism4.min.js'])
  )
  await expect(parts).toHaveCount(0)
  await expect(studio.getByRole('heading', { name: '첫 캐릭터를 데려오세요' })).toBeVisible()
})

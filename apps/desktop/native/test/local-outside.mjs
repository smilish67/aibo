// Linux: run node test/local-outside.mjs in apps/desktop/native after the desktop Vite build.
// While the window of the app is out of sight, Aibo comes out of it and can be answered there.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-outside')
else test('local desktop · Aibo comes along when her window is covered', { timeout: 120000 }, journey)

async function journey(t) {
  alone()
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const { host, page } = await open(await stage())
  t.after(() => host.close().catch(() => {}))
  const shots = process.env.AIBO_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const cover = (on) =>
    host.evaluate(({ BrowserWindow }, on) => {
      const [win] = BrowserWindow.getAllWindows()
      if (on) win.hide()
      else win.show()
    }, on)
  /** The window she stands in, if there is one that can be seen. */
  const room = () =>
    host.evaluate(({ BaseWindow, BrowserWindow, screen }) => {
      const mine = BrowserWindow.getAllWindows()
      const [out] = BaseWindow.getAllWindows().filter((win) => !mine.some(({ id }) => id === win.id))
      if (!out?.isVisible()) return
      const { workArea } = screen.getPrimaryDisplay()
      return { box: out.getBounds(), top: out.isAlwaysOnTop(), takes: out.isFocusable(), workArea }
    })
  const say = page.getByLabel('아이보에게 질문', { exact: true })
  /** Asks for something and does not wait for the end. */
  async function ask(...steps) {
    await say.fill(JSON.stringify(steps))
    await page.keyboard.press('Enter')
    await expect(say).toHaveValue('')
  }
  async function out() {
    const other = () => host.windows().find((one) => one !== page && !one.isClosed())
    await expect.poll(other, { timeout: 8000 }).toBeTruthy()
    const she = other()
    await expect(she.locator('.st[data-shown]')).toBeVisible()
    return she
  }
  const shoot = async (she, name) =>
    shots &&
    writeFile(join(shots, 'out-' + name + '.png'), await she.screenshot({ omitBackground: true }))

  let she
  await t.test('she works on in the corner, and can be stopped there', async () => {
    await ask(['wait', 60000])
    assert.equal(await room(), undefined)
    await cover(true)
    she = await out()
    const { box, top, takes, workArea } = await room()
    assert.ok(top && !takes, 'she stands above the others and leaves them the keyboard')
    assert.equal(box.x + box.width, workArea.x + workArea.width)
    assert.equal(box.y + box.height, workArea.y + workArea.height)
    await shoot(she, 'work')
    await she.getByRole('button', { name: '멈추기' }).click()
    await expect(she.getByRole('button', { name: '멈추기' })).toHaveCount(0)
  })
  await t.test('back in her window she is gone from there, at once', async () => {
    await cover(false)
    await expect.poll(room).toBeUndefined()
    await expect(page.locator('.st-figure')).toBeVisible()
  })
  await t.test('a question is answered there', async () => {
    await ask(['permit', 'git push --force origin main'], ['quiet', ['wait', 1500]])
    await expect(page.locator('.st-ask')).toBeVisible()
    await cover(true)
    she = await out()
    await expect(she.locator('.st-ask')).toContainText('git push --force origin main')
    await shoot(she, 'ask')
    await she.locator('.st-ask button').first().click()
    await expect(she.locator('.st-ask')).toHaveCount(0)
  })
  await t.test('one can write to her there, and she takes the keyboard only for that', async () => {
    const line = she.getByLabel('아이보에게 질문', { exact: true })
    await line.click()
    await expect.poll(async () => (await room())?.takes).toBe(true)
    await line.fill(JSON.stringify([['wait', 60000]]))
    await she.keyboard.press('Enter')
    await expect(line).toHaveValue('')
    await expect(she.getByRole('button', { name: '멈추기' })).toBeVisible()
  })
  await t.test('sent back in, she comes out again only for something new', async () => {
    await she.getByRole('button', { name: '들여보내기' }).click()
    await expect.poll(room).toBeUndefined()
    await cover(false)
    await page.getByRole('button', { name: '멈추기' }).click()
    await expect(page.getByRole('button', { name: '멈추기' })).toHaveCount(0)
    await cover(true)
    // Nothing goes on, so there is nothing to come out for.
    await new Promise((done) => setTimeout(done, 1500))
    const still = await room()
    if (still) await expect.poll(room, { timeout: 15000 }).toBeUndefined()
    await cover(false)
  })
  await t.test('she stays in when the person wants that', async () => {
    await page.getByRole('button', { name: '말하기 설정' }).click()
    const pick = page.getByRole('radiogroup', { name: '창 밖으로 나오기' })
    await pick.getByRole('radio', { name: '안 함' }).click()
    await page.keyboard.press('Escape')
    await ask(['wait', 5000])
    await cover(true)
    await new Promise((done) => setTimeout(done, 1500))
    assert.equal(await room(), undefined)
    await cover(false)
  })
  await t.test('the app ends with its window, whether she is out or not', async () => {
    await page.getByRole('button', { name: '말하기 설정' }).click()
    await page
      .getByRole('radiogroup', { name: '창 밖으로 나오기' })
      .getByRole('radio', { name: '늘' })
      .click()
    await cover(true)
    await out()
    const over = new Promise((done) => host.on('close', done))
    await host
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].destroy())
      .catch(() => {})
    await over
  })
}

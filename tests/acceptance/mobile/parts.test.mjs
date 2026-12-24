import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { saveView } from '../../../apps/core/src/desk/views.ts'
import { pc } from './fixture.mjs'

/** A phone with a view on the canvas, and how often its page was loaded anew. */
async function scene(t) {
  const it = await pc(t)
  const { owner, project } = it
  const [, workspaceId, projectId] = /workspaces\/([^/]+)\/projects\/([^/]+)/.exec(project)
  const actor = {
    user: { id: owner.userId, email: '', name: '' },
    deviceId: owner.deviceId,
    workspaceId,
    role: 'owner'
  }
  const html = `<script>aibo.show(() => [aibo.h('button', {}, '끝났어요')])</script>`
  // Nobody is at the PC who could look at how it turned out.
  await saveView(it.ctx, actor, projectId, randomUUID(), { title: '장보기', html }, AbortSignal.abort())
  const phone = await it.phone()
  const { page, button, sheet } = phone
  await page.goto(await it.key())
  await expect(button('아이보')).toBeVisible()
  const loads = { count: 0 }
  page.on('load', () => loads.count++)
  return {
    ...it,
    ...phone,
    loads,
    view: page.frameLocator('.view iframe').getByRole('button', { name: '끝났어요' }),
    whole: page.locator('.whole'),
    async channels() {
      await button(/메뉴 열기/).tap()
      await sheet.getByRole('button', { name: '채널' }).tap()
    }
  }
}

test(
  'a part that can’t be fetched comes by itself once the PC answers',
  { timeout: 60000 },
  async (t) => {
    const { page, button, sheet, line, loads, view, whole, channels } = await scene(t)
    const opening = whole.getByRole('status', { name: '여는 중' })
    await button('프로젝트').tap()
    const card = button(/장보기/)
    await expect(card).toBeVisible()
    line.reach(false)
    await card.tap()
    await expect(opening).toBeVisible()
    // The person is not held there.
    await whole.getByRole('button', { name: '뒤로' }).tap()
    await expect(whole).toHaveCount(0)
    await card.tap()
    await expect(opening).toBeVisible()
    assert.equal(loads.count, 0)

    line.reach(true)
    await expect(view).toBeVisible({ timeout: 15000 })
    assert.equal(loads.count, 1)

    // The same a second time, with another part.
    await whole.getByRole('button', { name: '닫기' }).tap()
    await button('아이보').tap()
    await button(/메뉴 열기/).tap()
    const entry = sheet.getByRole('button', { name: '채널' })
    await expect(entry).toBeVisible()
    line.reach(false)
    await entry.tap()
    await expect(opening).toBeVisible()
    line.reach(true)
    await expect(page.getByRole('region', { name: '채널' }).first()).toBeVisible({ timeout: 15000 })
    assert.equal(loads.count, 2)
  }
)

test(
  'a part the PC has under another name now is found, also a second time',
  { timeout: 60000 },
  async (t) => {
    const { page, button, loads, view, whole, channels } = await scene(t)
    // What the page asks for is gone, as after an update. The page that is loaded anew asks rightly.
    let old = 'original'
    await page.route(/\/assets\/main-.*\.js$/, async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        new RegExp(old + '-[\\w-]+\\.js', 'g'),
        old + '-old.js'
      )
      old = old === 'original' ? 'view' : 'none'
      await route.fulfill({ response, body })
    })
    await page.reload()
    await expect(button('아이보')).toBeVisible()
    loads.count = 0
    await channels()
    await expect(page.getByRole('region', { name: '채널' }).first()).toBeVisible()
    assert.equal(loads.count, 1)

    await whole.getByRole('button', { name: '뒤로' }).tap()
    await button('프로젝트').tap()
    await button(/장보기/).tap()
    await expect(view).toBeVisible()
    assert.equal(loads.count, 2)
  }
)

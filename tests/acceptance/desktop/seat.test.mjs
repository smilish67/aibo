import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

test('아이보는 구석에 작게 서고 보드의 카드와 다른 화면을 가리지 않는다', async (t) => {
  const { page, tab, active, api, root, button } = await desktop(t)
  await page.setViewportSize({ width: 1440, height: 900 })
  const panel = page.getByTestId('right-amadeus-panel')
  const figure = panel.locator('.st-figure')
  const box = (l) => l.boundingBox()
  const stage = page.locator('.d-stage')

  // The canvas runs behind Aibo, whose figure takes a small corner of it.
  await tab('보드').click()
  const board = await box(stage)
  const small = await box(figure)
  assert.equal(board.x + board.width, 1440)
  assert(small.width * small.height < 0.07 * 1440 * 900)
  assert(small.y > 450)
  const tools = await box(active.locator('.b-tools'))
  assert(tools.x + tools.width <= small.x)

  // The pointer reaches the board through Aibo, and the figure steps back.
  const at = { x: small.x + small.width / 2, y: small.y + 40 }
  await page.mouse.move(at.x, at.y)
  assert.equal(
    await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('.d-stage'), at),
    true
  )
  await expect(panel).toHaveAttribute('data-peek', '')
  await page.mouse.move(400, 300)
  await expect(panel).not.toHaveAttribute('data-peek')

  // A card at the far right can always be brought out from behind Aibo.
  const card = await api(root + '/board', {
    cardType: 'material',
    payload: { title: '끝 카드', text: '끝' },
    x: 1500,
    y: 40
  })
  const tile = active.locator('article[data-card-id="' + card.id + '"]')
  await expect(tile).toBeAttached()
  await tile.evaluate((el) => {
    let v = el
    while (v && !v.classList?.contains('edgeless')) v = v.parentNode ?? v.host
    v.scrollLeft = v.scrollWidth
  })
  const end = await box(tile)
  assert(end.x + end.width <= small.x)

  // Views with controls at their right edge end beside Aibo.
  await page.getByTestId('nav-issues').click()
  const issues = await box(stage)
  assert(issues.x + issues.width <= (await box(panel)).x + 1)
  await page.keyboard.press('Escape')

  // Place and size are the person's choice and stay after a restart.
  await button('말하기 설정').click()
  await page.getByRole('radio', { name: '오른쪽 위' }).click()
  await page.getByRole('radio', { name: '작게' }).click()
  await page.reload()
  await expect(panel).toHaveAttribute('data-at', 'top')
  const top = await box(figure)
  assert(top.y + top.height < 450)
  assert(top.width < small.width)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

const create = { name: 'create', args: { resource: 'channel', name: '교정실' } }

async function roomScenario(t, plan) {
  const companion = assistant({}, async () => assert.fail('Unexpected synthesis'), plan)
  const { page, field, button, response, root, ws } = await desktop(t, undefined, { companion })
  const input = field('아이보에게 질문')
  const room = page.locator('.bz-title')
  async function ask(pointer = false) {
    await input.fill('교정할 곳을 만들어 줘')
    return response(root + '/instructions', () =>
      pointer ? button('질문 전송').click() : input.press('Enter')
    )
  }
  return { page, input, room, ask, ws }
}

test('A room rendered during work keeps its route guide when the matching result arrives', async (t) => {
  const finish = Promise.withResolvers()
  const { page, room, ask } = await roomScenario(t, async (_, turn) => {
    await turn.execute(create)
    await finish.promise
    return { name: 'reply', text: '준비했어요.' }
  })
  await page.setViewportSize({ width: 600, height: 400 })
  // Separate stream cleanup from the transient route guide's own expiry.
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 60_000)
  try {
    const response = await ask()
    await expect(room).toHaveAttribute('data-aibo-working', '')
    await expect(room).toHaveAttribute('data-aibo-guide', '')
    const original = await room.elementHandle()
    finish.resolve()
    const result = await response.json()
    await expect(page.locator('[data-aibo-working]')).toHaveCount(0)
    await expect(room).toHaveAttribute('data-aibo-room', result.links[0].id)
    assert.ok(await original.evaluate((el) => el.isConnected && el.hasAttribute('data-aibo-guide')))
    await page.clock.fastForward(5000)
    assert.equal(await room.getAttribute('data-aibo-guide'), null)
  } finally {
    finish.resolve()
  }
})

for (const action of ['wait', 'type', 'leave']) {
  test('Room lookup finishes after the result while the user chooses to ' + action, async (t) => {
    const { page, input, room, ask, ws } = await roomScenario(t, async () => create)
    const render = Promise.withResolvers()
    if (action === 'wait') await page.clock.install()
    await page.route(
      (url) => url.pathname === ws + '/channels',
      async (route) => {
        await render.promise
        await route.continue()
      }
    )
    try {
      const lookup = page.waitForRequest((r) => new URL(r.url()).pathname === ws + '/channels')
      const result = await (await ask(true)).json()
      await lookup
      await expect(page.locator('[data-result=channel]')).toBeVisible()
      await expect(room).toHaveCount(0)
      if (action === 'type') await input.fill('다음 질문 초안')
      if (action === 'leave') await page.getByTestId('nav-inbox').click()
      if (action === 'wait') await page.clock.fastForward(5000)
      render.resolve()
      if (action === 'leave') {
        await expect(page.locator('.d-global')).toHaveAttribute('data-section', 'inbox')
        await expect(room).toHaveCount(0)
        await page.locator('[data-result=channel]').click()
        await expect(room).toHaveAttribute('data-aibo-room', result.links[0].id)
        await expect(room).toHaveAttribute('data-aibo-guide', '')
        return
      }
      await expect(room).toHaveAttribute('data-aibo-room', result.links[0].id)
      await expect(page.locator('[data-aibo-working]')).toHaveCount(0)
      if (action === 'type') {
        await expect(input).toBeFocused()
        await expect(input).toHaveValue('다음 질문 초안')
        assert.equal(await room.getAttribute('data-aibo-guide'), null)
      } else await expect(room).toHaveAttribute('data-aibo-guide', '')
    } finally {
      render.resolve()
    }
  })
}

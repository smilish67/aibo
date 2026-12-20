import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { desktop } from '../desktop/fixture.mjs'

test('Buzz · Solo reply arrives while private membership is being rechecked', async (t) => {
  const { page, ws, id, api, field, button, response } = await desktop(t)
  const origin = new URL(page.url()).origin
  const socketOrigin = origin.replace('http:', 'ws:')
  const list = ws + '/channels'
  const solo = await api(list, { name: '개인 작업', kind: 'private', isSolo: true, projectId: id })
  const messages = list + '/' + solo.id + '/messages'

  // Keep the real Core guard notice, message events and spotlight. Deliver the
  // spotlight after React has hidden private content, before the list returns.
  let spotlight
  await page.routeWebSocket(
    (url) => url.origin === socketOrigin && url.pathname === '/api/ws',
    (socket) => {
      socket.connectToServer().onMessage((payload) => {
        const event = JSON.parse(payload)
        if (event.type === 'aibo:spotlight' && event.channelId === solo.id)
          spotlight = { id: event.blockId, deliver: () => socket.send(payload) }
        else socket.send(payload)
      })
    }
  )
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await page.setViewportSize({ width: 600, height: 400 })
  await page.getByTestId('nav-channels').click()
  const input = field('메시지')
  await page.getByText('아이보에게 보내기').waitFor()
  await input.fill('남은 이슈')
  const refresh = Promise.withResolvers()
  await page.route(
    (url) => url.origin === origin && url.pathname === list,
    async (route) => {
      await refresh.promise
      await route.continue()
    }
  )
  try {
    await response(messages, () => input.press('Control+Enter'))
    await page.locator('.bz-blank [role=status]').waitFor()
    await expect(page.locator('.bz .aw-composer, .bz .aw-message, .aw-thread')).toHaveCount(0)
    await expect.poll(() => !!spotlight).toBe(true)
    spotlight.deliver()
    await expect
      .poll(async () => {
        if (await button('답글 보기').isVisible()) return 'background'
        return new URL(page.url()).searchParams.get('thread')
      })
      .toBe(spotlight.id)
  } finally {
    refresh.resolve()
  }
  await expect(page.locator('.aw-thread article.aw-focus')).toHaveAttribute(
    'data-message-id',
    spotlight.id
  )
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('')
  const rows = await api(messages)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].contentMd, '@아이보 남은 이슈')
  const replies = await api(messages + '?parentMessageId=' + rows[0].id)
  assert.deepEqual(
    replies.map((row) => row.id),
    [spotlight.id]
  )
})

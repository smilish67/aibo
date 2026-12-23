import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

test('A delayed canvas reply preserves the next Space on the same note', async (t) => {
  let reply
  const companion = assistant(
    {},
    async () => reply,
    async () => ({ name: 'review', args: { source: 'selection', format: 'report' } })
  )
  const { page, active, note, button, root, response } = await desktop(t, undefined, { companion })
  await page.setViewportSize({ width: 600, height: 400 })
  const source = await note('교정 원고', '표지 검토')
  const article = active.locator('article[data-card-id="' + source.id + '"]')
  const chip = button('교정 원고 참조 해제')
  const ask = active.getByRole('button', { name: /아이보에게 묻기/ })
  async function send(whilePending) {
    await expect(chip).toBeVisible()
    const gate = Promise.withResolvers()
    reply = gate.promise
    const sent = await response(root + '/instructions', async () => {
      try {
        await ask.click()
        await expect(chip).toHaveCount(0)
        await whilePending()
      } finally {
        gate.resolve('# 검토\n\n표지를 확인했습니다.')
      }
    })
    assert.deepEqual(sent.request().postDataJSON().blockIds, [source.id])
    const report = (await sent.json()).links[0]
    return active.locator('[data-card-id="' + report.id + '"]')
  }
  await article.press('Space')
  // The spotlight lands between focusing the note and pressing Space.
  const initial = await send(() => article.focus())
  await expect(initial).toHaveAttribute('data-spotlight', '')
  await expect(article).toBeFocused()
  await expect(article).toBeInViewport()
  await expect(chip).toHaveCount(0)
  await page.keyboard.press('Space')
  // This time the user selects again before the board refresh.
  const next = await send(async () => {
    await article.press('Space')
    await expect(chip).toBeVisible()
  })
  await expect(next).toBeVisible()
  await expect(chip).toBeVisible()
})

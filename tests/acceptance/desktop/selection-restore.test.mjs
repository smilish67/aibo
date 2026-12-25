import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

test('A delayed canvas reply preserves the next Space on the same note', async (t) => {
  const aibo = []
  const { page, active, note, button, root, response } = await desktop(t, undefined, { aibo })
  await page.setViewportSize({ width: 600, height: 400 })
  const source = await note('교정 원고', '표지 검토')
  const article = active.locator('article[data-card-id="' + source.id + '"]')
  const chip = button('교정 원고 참조 해제')
  const ask = active.getByRole('button', { name: /아이보에게 묻기/ })
  async function send(title, whilePending) {
    await expect(chip).toBeVisible()
    const gate = Promise.withResolvers()
    const write = { name: 'write_document', args: { title, text: '표지를 확인했어요.' } }
    aibo.push(
      async () => {
        await gate.promise
        return { calls: [write] }
      },
      { text: '확인했어요.' }
    )
    const sent = await response(root + '/instructions', async () => {
      try {
        await ask.click()
        await page.keyboard.insertText('확인해 줘')
        await page.keyboard.press('Enter')
        await expect(chip).toHaveCount(0)
        await whilePending()
      } finally {
        gate.resolve()
      }
    })
    assert.deepEqual(sent.request().postDataJSON().blockIds, [source.id])
    const made = (await sent.json()).links[0]
    return active.locator('article[data-card-id="' + made.id + '"]')
  }
  await article.press('Space')
  // The spotlight lands between focusing the note and pressing Space.
  const initial = await send('첫 검토', () => article.focus())
  await expect(initial).toHaveAttribute('data-spotlight', '')
  await expect(article).toBeFocused()
  await expect(article).toBeInViewport()
  await expect(chip).toHaveCount(0)
  await page.keyboard.press('Space')
  // This time the user selects again before the board refresh.
  const next = await send('다음 검토', async () => {
    await article.press('Space')
    await expect(chip).toBeVisible()
  })
  await expect(next).toBeVisible()
  await expect(chip).toBeVisible()
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

test('A suggested reply style belongs to one project and needs a decision', async (t) => {
  // Simulate only the planner. Use the real tool, instruction route, socket and private storage.
  const styles = ['concise', 'detailed', 'detailed', 'concise']
  const seen = []
  const companion = assistant({}, undefined, async (_, turn) => {
    seen.push(turn.style ?? '')
    return { name: 'preference', args: { style: styles.shift() } }
  })
  const { page, field, response, ws, project } = await desktop(t, undefined, { empty: true, companion })
  const composer = field('아이보에게 질문')
  const row = page.getByRole('group', { name: '답변 방식' })
  const button = (name) => row.getByRole('button', { name, exact: true })
  const ask = async (path) => {
    await composer.fill('답변 방식 제안')
    await response(path + '/instructions', () => composer.press('Enter'))
    await expect(row).toBeVisible()
  }
  await ask(ws)
  await expect(row).toContainText('간결하게')
  await button('네').click()
  await expect(row).toHaveCount(0)
  const root = ws + '/projects/' + (await project('작업실', 'LAB'))
  await page.setViewportSize({ width: 600, height: 400 })
  await ask(root)
  await expect(row).toBeInViewport({ ratio: 1 })
  await expect(composer).toBeInViewport({ ratio: 1 })
  await button('아니요').click()
  await expect(row).toHaveCount(0)
  await ask(root)
  // A lost POST must not switch style optimistically or discard the proposal.
  await page.route('**/reply-style', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue()
  )
  await button('네').click()
  await expect(page.locator('.d-toast')).toContainText('저장하지 못했어요')
  await expect(button('네')).toBeEnabled()
  await page.unroute('**/reply-style')
  await button('네').click()
  await expect(row).toHaveCount(0)
  await page.reload()
  await ask(root)
  assert.deepEqual(seen.slice(0, 3), ['', '', ''])
  assert.match(seen[3], /in detail/)
})

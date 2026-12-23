import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('Undo a single conversation clear by pointer and keyboard without replaying a turn', async (t) => {
  const sizes = []
  const companion = assistant(
    {},
    async () => null,
    async (_, input) => {
      sizes.push(input.history.length)
      return { name: 'reply', text: '답변 ' + sizes.length }
    }
  )
  const { page, root, api, field, response, button } = await desktop(t, undefined, { companion })
  const path = root + '/conversation'
  const input = field('아이보에게 질문')
  const lines = page.locator('.d-discussion .d-spoken')
  const clear = button('대화 기록 지우기')
  const undo = page.locator('.st-undo').getByRole('button', { name: '실행 취소', exact: true })
  async function say(prompt) {
    await input.fill(prompt)
    await response(root + '/instructions', () => input.press('Enter'))
  }
  async function cleared() {
    await expect(lines).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(undo).toBeInViewport({ ratio: 1 })
    assert.deepEqual(await api(path), [])
  }

  await expect(clear).toHaveCount(0)
  await say('첫 질문')
  await expect(lines).toHaveText(['첫 질문', '답변 1'])
  await input.fill('작성 중')
  await clear.click()
  await cleared()
  await undo.click()
  await expect(undo).toHaveCount(0)
  await expect(lines).toHaveText(['첫 질문', '답변 1'])
  await expect(input).toHaveValue('작성 중')
  assert.deepEqual(sizes, [0])

  await page.setViewportSize({ width: 600, height: 400 })
  await button('지난 대화').click()
  await clear.focus()
  await page.keyboard.press('Enter')
  await cleared()
  await expect(undo).toBeFocused()
  await expect(undo).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Space')
  await expect(lines).toHaveText(['첫 질문', '답변 1'])
  await expect(page.locator('.d-discussion')).toBeFocused()

  await clear.click()
  await cleared()
  await say('다음 질문')
  await expect(lines).toHaveText(['다음 질문', '답변 2'])
  await expect(undo).toBeInViewport({ ratio: 1 })
  await undo.click()
  const both = ['첫 질문', '답변 1', '다음 질문', '답변 2']
  await expect(lines).toHaveText(both)
  await say('이어서')
  assert.deepEqual(sizes, [0, 0, 2], 'only the post-clear turn entered working memory')
  await page.reload()
  await expect(lines).toHaveText([...both, '이어서', '답변 3'])
  await expect(undo).toHaveCount(0)

  // A second window permanently cleared this scope before the click.
  await clear.click()
  await cleared()
  await api(path, undefined, 'DELETE')
  await undo.click()
  await expect(page.getByText(/대화 기록을 복원하지 못했어요/)).toBeVisible()
  await expect(undo).toHaveCount(0)
  assert.deepEqual(await api(path), [])
  await say('새 질문')
  await expect(lines).toHaveText(['새 질문', '답변 4'])
  assert.deepEqual(sizes, [0, 0, 2, 0])

  await expect(clear).toBeEnabled()
  await clear.press('Enter')
  await cleared()
  await expect(undo).toBeFocused()
  await expect(undo).toHaveCount(0, { timeout: 12_000 })
  assert.deepEqual(await api(path), [])
})

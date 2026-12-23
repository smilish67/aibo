import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('Undo a single conversation clear by pointer and keyboard without replaying a turn', async (t) => {
  // The answers it still knew each time, whichever way they reached it.
  const known = []
  const reply = ({ messages }) => {
    known.push(messages.flatMap((m) => m.content?.match(/답변 \d/g) ?? []))
    return { text: '답변 ' + known.length }
  }
  const aibo = Array(4).fill(reply)
  const { page, root, api, field, response, button } = await desktop(t, undefined, { aibo })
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
  assert.deepEqual(known, [[]])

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
  assert.deepEqual(known, [[], [], ['답변 2']], 'only the post-clear turn entered working memory')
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
  assert.deepEqual(known.at(-1), [])

  await expect(clear).toBeEnabled()
  await clear.press('Enter')
  await cleared()
  await expect(undo).toBeFocused()
  await expect(undo).toHaveCount(0, { timeout: 12_000 })
  assert.deepEqual(await api(path), [])
})

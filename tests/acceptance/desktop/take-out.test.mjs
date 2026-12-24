import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { desktop } from './fixture.mjs'

process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
// No agent of this PC may answer for the test.
process.env.PATH = '/nonexistent'
process.env.HOME = '/nonexistent'

const found = [
  '정률 수수료가 가장 싸요.',
  '- [가 요금](https://a.example/price)은 3%예요',
  '## 업체별 요금',
  '| 업체 | 수수료 | 정산 |\n| --- | --- | --- |\n| 가 | 3% | 2일 |\n| 나 | 3.4% | 1일 |'
].join('\n\n')

test('a finding is taken out of a research as a page of its own, and taken back', async (t) => {
  const desk = await desktop(t)
  const { page, active, button, api, root, ctx } = desk
  const long = '요금 비교: 국내와 해외 결제 업체의 수수료, 정산 주기, 심사 기간'
  const map = {
    state: 'done',
    branches: [
      {
        id: 'b1',
        title: long,
        state: 'found',
        way: [],
        found,
        sources: [{ url: 'https://a.example/price', title: '가 요금' }]
      }
    ]
  }
  const research = await api(root + '/documents', {
    title: '결제 업체',
    markdown: '**가**를 추천해요.'
  })
  await ctx.db.rows(sql`UPDATE board_cards SET
    payload_json=${JSON.stringify({ documentId: research.id, title: '결제 업체', text: '**가**를 추천해요.', map })},
    revision=revision+1 WHERE id=${research.id}`)
  await page.reload()

  const card = active.locator('article[data-card-id="' + research.id + '"]')
  await card.getByRole('button', { name: '조사 과정' }).click()
  await card.locator('summary').click()
  const takeOut = card.getByRole('button', { name: '문서로 꺼내기' })

  const made = await desk.response(root + '/documents/' + research.id + '/branches/b1', () =>
    takeOut.click()
  )
  const { id } = await made.json()
  const added = active.locator('article[data-card-id="' + id + '"]')
  await expect(page.getByText('‘' + long + '’ 문서로 꺼냈어요.')).toBeVisible()
  await expect(added.locator('table')).toContainText('3.4%')
  const whole = (text) => text.scrollHeight <= text.clientHeight
  assert.ok(await added.locator('.md').evaluate(whole), 'nothing of a short page fades out')
  await expect(added).toBeInViewport({ ratio: 0.9 })

  await button('실행 취소').click()
  await expect(added).toHaveCount(0)
  await expect
    .poll(async () => (await api(root + '/documents?archived=1')).map((item) => item.id))
    .toEqual([id])
  assert.equal((await api(root + '/board')).length, 1)

  // A small window moves as well, so the new page is not left outside of it.
  await page.setViewportSize({ width: 900, height: 700 })
  const again = await desk.response(root + '/documents/' + research.id + '/branches/b1', async () => {
    await takeOut.scrollIntoViewIfNeeded()
    await takeOut.click()
  })
  const second = active.locator('article[data-card-id="' + (await again.json()).id + '"]')
  await expect(second).toBeInViewport({ ratio: 0.9 })
})

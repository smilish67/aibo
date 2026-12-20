import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

test('T2.1 · delegate the only issue, recover a failed request and reopen the personal review', async (t) => {
  const { page, api, root, ws, button, field, active, response, tab } = await desktop(t)
  const chat = field('아이보에게 질문')
  const instructions = root + '/instructions'
  await chat.fill('이슈 만들기: 첫 장면 음량 확인')
  await response(instructions, () => chat.press('Enter'))
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const [row] = await api(root + '/issues')
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  await api(ws + '/issues/' + row.id + '/comments', { bodyMd: '첫 장면에서 소리가 작아요.' })

  await page.route(
    '**' + instructions,
    (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }),
    { times: 1 }
  )
  await button('아이보에게 위임').click()
  const log = page.getByRole('log')
  const retry = log.getByRole('button', { name: '다시 보내기' })
  await expect(retry).toBeVisible()
  assert.deepEqual(await api(root + '/board'), [])
  const result = await response(instructions, () => retry.press('Enter'))
  const { anchorId, links, text } = await result.json()
  assert.match(text, /^DOC-1 검토 세션[^\n.!?]+\.$/)
  assert.deepEqual(
    links.map((link) => link.kind),
    ['report', 'issue']
  )
  assert.equal(links[1].id, row.id)
  await expect(log.getByText(text, { exact: true })).toHaveCount(1)
  await expect(retry).toHaveCount(0)
  const tile = (id) => active.locator('[data-card-id="' + id + '"]')
  await expect(tile(links[0].id)).toBeVisible()
  await log.getByRole('button', { name: '세션 보기' }).click()
  await expect(tile(anchorId)).toHaveAttribute('data-spotlight', /.*/)
  await log.locator('[data-result=report]').press('Enter')
  const report = active.locator('article[data-report="' + links[0].id + '"]')
  await expect(report).toContainText('첫 장면에서 소리가 작아요.')
  await expect(report).toContainText('나만 보기')
  await expect(report).toContainText('담당자')
  await report.getByTitle('원본 이슈 보기').click()
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(report).toBeVisible()
  await tab('보드').click()
  await tile(links[0].id)
    .getByRole('button', { name: /미리보기/ })
    .click()
  await expect(report).toBeVisible()
  await page.setViewportSize({ width: 600, height: 400 })
  await page.reload()
  await expect(report).toContainText('첫 장면에서 소리가 작아요.')
  assert(await report.evaluate((el) => el.clientWidth > 0 && el.scrollWidth === el.clientWidth))
  await report.getByTitle('원본 이슈 보기').press('Enter')
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  assert.equal((await api(root + '/issues'))[0].stateId, row.stateId)
  assert.equal((await api(root + '/anchors')).length, 1)
  assert.equal((await api(root + '/board')).length, 2)
})

test('T3.2 · keyboard delegation uses the visible issue, then reopens the same review and its child', async (t) => {
  const { page, root, field, response, api, active } = await desktop(t)
  const chat = field('아이보에게 질문')
  const ask = async (prompt) => {
    await chat.fill(prompt)
    return (await response(root + '/instructions', () => chat.press('Enter'))).json()
  }
  const missing = await ask('DOC-1 이슈를 맡아 줘')
  assert.match(missing.text, /찾지 못/)
  assert.equal(missing.anchorId, undefined)
  assert.deepEqual(await api(root + '/board'), [])
  const created = await ask('이슈 만들기: 배포 문서 점검')
  const parent = created.links[0].id
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await expect(detail).toHaveAttribute('data-aibo-issue', parent)
  const child = await api(root + '/issues', { title: '설치 단계 대조', parentId: parent })
  const answer = await ask('이 이슈를 맡아 줘')
  const [link, original, followUp] = answer.links
  assert.equal(original.id, parent)
  assert.equal(followUp.id, child.id)
  await expect(active.locator('[data-card-id="' + link.id + '"]')).toHaveAttribute(
    'data-spotlight',
    /.*/
  )
  const turn = page.locator('.d-message').filter({ hasText: answer.text })
  await turn.locator('[data-result=report]').focus()
  await page.keyboard.press('Tab')
  await expect(turn.locator('[data-result=issue]').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(detail).toHaveAttribute('data-aibo-issue', parent)
  await turn.getByRole('button', { name: '세션 보기' }).press('Enter')
  await expect(active.locator('[data-card-id="' + answer.anchorId + '"]')).toHaveAttribute(
    'data-spotlight',
    /.*/
  )
  const again = await ask('보고서 다시 보여 줘')
  assert.equal(again.links[0].id, link.id)
  const report = active.locator('article[data-report="' + link.id + '"]')
  await expect(report).toContainText('DOC-2의 남은 작업')
  await report.getByRole('button', { name: /DOC-2/ }).press('Enter')
  await expect(detail).toHaveAttribute('data-aibo-issue', child.id)
  assert.equal((await api(root + '/board')).length, 2)
})

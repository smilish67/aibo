import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { showHistory, transcript, checkShell, desktop } from './fixture.mjs'

transcript.open = true

/** A table of issues as an earlier version left it on the canvas, only for the one who asked. */
async function issueReport({ api, ctx, ws, id }, title, issues) {
  const me = await api('/api/auth/me')
  const actor = { ...me, workspaceId: ws.split('/').at(-1), role: 'owner' }
  const rows = issues.map((row) => '| ' + row.issueKey + ' | ' + row.title + ' |')
  const text = ['# ' + title, '', '| 이슈 | 제목 |', '| --- | --- |', ...rows].join('\n')
  const sources = issues.map((row) => ({
    kind: 'issue',
    id: row.id,
    title: row.issueKey + ' · ' + row.title
  }))
  const payload = { title, text, artifactType: 'document', basis: 'project', sources }
  const card = await insertCard(ctx.db, actor, id, { cardType: 'artifact', payload, personal: true })
  await announceCard(ctx, actor, card)
  return card
}

const call = (name, args) => ({ calls: [{ name, args }] })

test('T2.1 · at 600×400 a report opens its issues, and the one on screen is the one meant', async (t) => {
  const aibo = []
  const env = await desktop(t, undefined, { aibo })
  const { page, root, ws, api, active, field, button, response } = env
  await page.setViewportSize({ width: 600, height: 400 })
  const rows = []
  for (const title of ['겨울호 원고 검수', '첫 장면 수정'])
    rows.push(await api(root + '/issues', { title }))
  const second = rows[1]
  const report = await issueReport(env, '남은 이슈', rows)
  const chat = field('아이보에게 질문')
  async function say(prompt) {
    await chat.fill(prompt)
    const turn = await response(root + '/instructions', () => chat.press('Enter'))
    return turn.request().postDataJSON()
  }
  aibo.push(call('open', { thing: report.id }), { text: '남은 이슈를 열었어요.' })
  await say('남은 이슈 보여 줘')
  const article = active.locator('article[data-report="' + report.id + '"]')
  await expect(article.getByRole('table').getByRole('row')).toHaveCount(3)
  const cell = article.getByRole('button', { name: second.issueKey + ' 이슈 열기' })
  await cell.focus()
  await page.keyboard.press('Enter')
  const detail = page.locator('.pl-detail:visible')
  await expect(detail).toHaveAttribute('data-aibo-issue', second.id)

  aibo.push(call('write_issues', { issues: [{ key: second.issueKey, priority: 'urgent' }] }), {
    text: '긴급으로 바꿨어요.'
  })
  const changed = await say('이 이슈 우선순위를 긴급으로 바꿔 줘')
  assert.deepEqual(changed.subject, { kind: 'issue', id: second.id })
  assert.equal((await api(ws + '/issues/' + second.id)).priority, 'urgent')
  await expect(detail).toHaveAttribute('data-aibo-issue', second.id)

  await page.keyboard.press('Escape')
  if (await button('상세 닫기').isVisible()) await page.keyboard.press('Escape')
  await showHistory(page)
  await page.locator('[data-result=report]:visible').first().click()
  await expect(article).toBeVisible()
  aibo.push({ text: '보고 있어요.' })
  const again = await say('이 보고서를 짧게 말해 줘')
  assert.deepEqual(again.subject, { kind: 'report', id: report.id })
  const bounds = await active.locator('.d-panes').boundingBox()
  const companion = await page.getByTestId('right-amadeus-panel').boundingBox()
  assert.ok(bounds && companion && bounds.height > 0 && companion.height > 0)
  const between = companion.y - bounds.y - bounds.height
  assert.ok(
    between >= 0 && between <= 10,
    'Narrow layout keeps the companion directly below the workspace'
  )
  assert.ok(Math.abs(companion.y + companion.height - 400) <= 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(article).toBeVisible()
  await checkShell(page)
})

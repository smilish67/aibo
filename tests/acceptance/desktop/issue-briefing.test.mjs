import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { localDay } from '../../../apps/core/src/apps/clock.ts'
import { showHistory, transcript, checkShell, desktop } from './fixture.mjs'

transcript.open = true

// The dialogue provider is controlled. Navigation, state, permissions and
// rendering are real. The installed AGY check lives in tests/stage.
function browser(t, ...actions) {
  return desktop(t, undefined, {
    companion: assistant({}, undefined, async () => actions.shift() ?? null)
  })
}

function askFrom({ field, response, root, button }) {
  const chat = field('아이보에게 질문')
  return async (prompt, mouse = false) => {
    await chat.fill(prompt)
    const turn = await response(root + '/instructions', () =>
      mouse ? button('질문 전송').click() : chat.press('Enter')
    )
    return { reply: await turn.json(), sent: turn.request().postDataJSON() }
  }
}

test('T2.1 · ask for my due work, open the right issue from its table and keep the original order after reprioritizing', async (t) => {
  const env = await browser(
    t,
    { name: 'briefing', args: { due: 'today', assignee: 'mine', format: 'report' } },
    { name: 'inspect', args: { target: 'visible', fields: ['assignee'] } },
    { name: 'update', args: { target: 'visible', priority: 'urgent' } },
    { name: 'position', args: { index: 2 } }
  )
  const { page, root, ws, api, active, field } = env
  const today = localDay(new Date())
  const me = (await api('/api/auth/me')).user.id
  const rows = []
  for (const title of ['겨울호 원고 검수', '첫 장면 수정', '녹음 | 대본', '배포 준비'])
    rows.push(await api(root + '/issues', { title, dueDate: today, assigneeIds: [me] }))
  await api(root + '/issues', { title: '같은 날 다른 일', dueDate: today, priority: 'urgent' })
  await api(root + '/issues', { title: '다음 회의 준비', assigneeIds: [me] })
  const say = askFrom(env)
  const { reply } = await say('오늘 내가 맡은 할 일을 표로 정리해 줘', true)
  assert.match(reply.text, /4건/)
  assert.deepEqual(
    reply.links.map((l) => l.kind),
    ['report']
  )
  const link = page.locator('[data-result=report]:visible').last()
  await link.press('Enter')
  const report = active.locator('article[data-report="' + reply.links[0].id + '"]')
  await expect(report).toContainText('녹음 | 대본')
  await expect(report).not.toContainText('같은 날 다른 일')
  await expect(report).not.toContainText('다음 회의 준비')
  const table = report.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(5)
  const cells = table.getByRole('button')
  await expect(cells).toHaveCount(4)
  const second = await cells.nth(1).innerText()
  const original = rows.find((i) => i.issueKey === second)
  assert.ok(original)
  await cells.nth(1).focus()
  await page.keyboard.press('Enter')
  const detail = page.locator('.pl-detail:visible')
  await expect(detail).toHaveAttribute('data-aibo-issue', original.id)
  const who = await say('이 이슈 담당자가 누구야?')
  assert.deepEqual(who.sent.subject, { kind: 'issue', id: original.id })
  assert.match(who.reply.text, /검수자/)
  await say('이 이슈 우선순위를 긴급으로 바꿔 줘')
  assert.equal((await api(ws + '/issues/' + original.id)).priority, 'urgent')
  await expect(detail).toHaveAttribute('data-aibo-issue', original.id)
  await page.keyboard.press('Escape')
  if (await page.getByRole('button', { name: '상세 닫기' }).isVisible())
    await page.keyboard.press('Escape')
  await showHistory(page)
  await link.click()
  await expect(table).toBeVisible()
  const resumed = await say('두 번째 이슈 열어 줘')
  assert.deepEqual(resumed.sent.subject, { kind: 'report', id: reply.links[0].id })
  assert.equal(resumed.reply.links[0].id, original.id)
  await expect(detail).toHaveAttribute('data-aibo-issue', original.id)
  await expect(field('아이보에게 질문')).toBeVisible()
  assert.equal((await api(root + '/board')).length, 1)
})

test('T2.1 · at 600×400 the only issue opens from a report, updates once and stays out of the next deadline query', async (t) => {
  const env = await browser(
    t,
    { name: 'briefing', args: { due: 'today', format: 'report' } },
    { name: 'update', args: { target: 'visible', dueDate: 'tomorrow' } },
    { name: 'briefing', args: { due: 'today' } }
  )
  const { page, root, ws, api, active } = env
  await page.setViewportSize({ width: 600, height: 400 })
  const today = localDay(new Date())
  const row = await api(root + '/issues', { title: '자막 납품', dueDate: today })
  const say = askFrom(env)
  const { reply } = await say('오늘 마감인 이슈를 표로 정리해 줘')
  assert.match(reply.text, /1건/)
  const button = page.locator('[data-result=report]:visible').last()
  await button.click()
  const article = active.locator('article[data-report="' + reply.links[0].id + '"]')
  const open = article.getByRole('table').getByRole('button', { name: row.issueKey + ' 이슈 열기' })
  await open.click()
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', row.id)
  const change = await say('이 이슈 마감일을 내일로 바꿔 줘', true)
  assert.deepEqual(change.sent.subject, { kind: 'issue', id: row.id })
  assert.notEqual((await api(ws + '/issues/' + row.id)).dueDate, today)
  const again = await say('오늘 마감인 이슈 보여 줘')
  assert.equal(again.reply.links?.length ?? 0, 0)
  assert.match(again.reply.text, /없어요|0건/)
  assert.equal((await api(root + '/board')).length, 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.keyboard.press('Escape')
  await showHistory(page)
  await button.press('Enter')
  await expect(article).toBeVisible()
  const bounds = await active.locator('.d-panes').boundingBox()
  const companion = await page.getByTestId('right-amadeus-panel').boundingBox()
  assert.ok(bounds && companion && bounds.height > 0 && companion.height > 0)
  const between = companion.y - bounds.y - bounds.height
  assert.ok(
    between >= 0 && between <= 10,
    'Narrow layout keeps the companion directly below the workspace'
  )
  assert.ok(Math.abs(companion.y + companion.height - 400) <= 1)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(article).toBeVisible()
  await checkShell(page)
})

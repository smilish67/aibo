import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

/** @typedef {import('../../../apps/core/src/assistant/toolkit.ts').Call} Call */
/** @param {(Call | [Call, Call])[]} steps */
async function reviewDesk(t, steps, markdown) {
  let db
  const turns = []
  const count = steps.length
  /** @type {import('../../../apps/core/src/assistant/brain-tools.ts').Planner} */
  const planner = async (_, turn) => {
    turns.push(turn.scope)
    const next = steps.shift()
    if (!Array.isArray(next)) return next
    assert.ok(turn.execute)
    const update = await turn.execute(next[0])
    assert.equal(update.status, 'playing')
    return next[1]
  }
  const requests = []
  const synthesis = async (_, { purpose, references }) => {
    requests.push({ purpose, references })
    return markdown
  }
  const install = assistant({}, synthesis, planner)
  const env = await desktop(t, undefined, {
    companion: async (ctx) => {
      db = ctx.db
      await install(ctx)
    }
  })
  const sessions = () => db.rows(sql`SELECT id, status FROM session_anchors WHERE project_id=${env.id}`)
  t.after(() => {
    assert.equal(turns.length, count)
    assert.ok(turns[0] && turns.every((scope) => scope === turns[0]))
    assert.equal(requests.length, 1)
  })
  async function completed(result, issues) {
    assert.ok(result.anchorId)
    assert.deepEqual(await sessions(), [{ id: result.anchorId, status: 'completed' }])
    assert.equal(requests.length, 1)
    assert.equal(requests[0].purpose, 'report')
    const [report, ...links] = result.links
    assert.equal(report.kind, 'report')
    assert.deepEqual(
      links.map((l) => [l.kind, l.id]),
      [...issues.map((row) => ['issue', row.id]), ['board', result.anchorId]]
    )
    const cards = await env.api(env.root + '/board')
    assert.equal(cards.length, 2)
    const saved = cards.find((c) => c.id === report.id)
    assert.equal(saved.personal, true)
    assert.equal(saved.payload.basis, 'model')
    assert.equal(saved.payload.workSessionId, result.anchorId)
    assert.equal(saved.payload.text, markdown)
    assert.deepEqual(
      saved.payload.sources.map((s) => s.id),
      issues.map((row) => row.id)
    )
    const anchor = cards.find((c) => c.id === result.anchorId)
    assert.equal(anchor.payload.reviewIssueId, issues[0].id)
    assert.ok(requests[0].references.some((ref) => ref.includes(issues[0].title)))
    for (const row of issues) {
      assert.ok(requests[0].references.some((ref) => ref.includes(row.issueKey)))
      assert.equal((await env.api(env.ws + '/issues/' + row.id)).stateId, row.stateId)
    }
  }
  return { ...env, completed, sessions, requests }
}

test('T2.1 · delegate the only issue, recover a failed request and reopen the personal review', async (t) => {
  // The delegation button supplies the action directly. Only issue creation needs a plan.
  const { page, api, root, ws, button, field, active, response, tab, completed, sessions, requests } =
    await reviewDesk(
      t,
      [{ name: 'create', args: { resource: 'issue', name: '첫 장면 음량 확인' } }],
      '# 첫 장면 음량 확인\n\n> 첫 장면에서 소리가 작아요.\n\n## 다음 단계\n\n담당자와 첫 장면의 음량을 다시 확인하세요.'
    )
  const chat = field('아이보에게 질문')
  const instructions = root + '/instructions'
  await chat.fill('이슈 만들기: 첫 장면 음량 확인')
  const created = await (await response(instructions, () => chat.press('Enter'))).json()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const [row] = await api(root + '/issues')
  assert.equal(row.id, created.links[0].id)
  assert.equal(row.title, '첫 장면 음량 확인')
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  await api(ws + '/issues/' + row.id + '/comments', { bodyMd: '첫 장면에서 소리가 작아요.' })

  await page.route(
    '**' + instructions,
    (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }),
    { times: 1 }
  )
  await button('아이보에게 위임').click()
  const log = page.getByRole('log')
  const retry = page.getByRole('button', { name: '다시 보내기', exact: true })
  await expect(retry).toBeVisible()
  assert.deepEqual(await api(root + '/board'), [])
  assert.deepEqual(await sessions(), [])
  assert.equal(requests.length, 0)
  const result = await response(instructions, () => retry.press('Enter'))
  const answer = await result.json()
  await completed(answer, [row])
  assert.ok(requests[0].references.some((ref) => ref.includes('첫 장면에서 소리가 작아요.')))
  const { anchorId, links, text } = answer
  assert.match(text, /^DOC-1 검토 결과[^\n.!?]+\.$/)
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
  const progress = '하위 이슈까지 함께 확인할게요.'
  const { page, root, field, response, api, active, completed, sessions } = await reviewDesk(
    t,
    [
      { name: 'delegate', args: { target: 'DOC-1' } },
      { name: 'create', args: { resource: 'issue', name: '배포 문서 점검' } },
      [
        { name: 'speak', args: { text: progress } },
        { name: 'delegate', args: { target: 'visible' } }
      ],
      { name: 'reopen', args: { target: 'recent' } }
    ],
    '# 배포 문서 점검\n\n## DOC-2의 남은 작업\n\n배포 문서를 확정하기 전에 하위 이슈의 진행 상황을 확인하세요.'
  )
  const chat = field('아이보에게 질문')
  const ask = async (prompt, update) => {
    await chat.fill(prompt)
    const reply = await response(root + '/instructions', () => chat.press('Enter'))
    if (update) {
      const first = JSON.parse((await reply.text()).split('\n')[0])
      assert.equal(first.type, 'speak')
      assert.equal(first.text, update)
    }
    return reply.json()
  }
  const missing = await ask('DOC-1 이슈를 맡아 줘')
  await expect(page.getByRole('log').getByText(missing.text, { exact: true })).toBeVisible()
  assert.equal(missing.links, undefined)
  assert.equal(missing.anchorId, undefined)
  assert.deepEqual(await sessions(), [])
  assert.deepEqual(await api(root + '/board'), [])
  const created = await ask('이슈 만들기: 배포 문서 점검')
  const parent = created.links[0].id
  const [row] = await api(root + '/issues')
  assert.equal(row.id, parent)
  assert.equal(row.title, '배포 문서 점검')
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await expect(detail).toHaveAttribute('data-aibo-issue', parent)
  const child = await api(root + '/issues', { title: '설치 단계 대조', parentId: parent })
  const answer = await ask('이 이슈를 맡아 줘', progress)
  await completed(answer, [row, child])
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
  assert.deepEqual(await sessions(), [{ id: answer.anchorId, status: 'completed' }])
  assert.equal((await api(root + '/board')).length, 2)
  // Check the missing-key explanation after exercising the full recovery path.
  assert.match(missing.text, /찾지 못/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('T3.3 · instruct, find the owned web tab over WebSocket, hand off login and return', async (t) => {
  const site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html;charset=utf-8')
    res.end('<title>로그인 확인</title><label>로그인<input type="password"></label>')
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  t.after(() => {
    site.close()
    site.closeAllConnections()
  })
  const origin = 'http://127.0.0.1:' + site.address().port
  const update = '로그인 화면을 확인할게요.'
  const steps = [
    { name: 'speak', args: { text: update } },
    { name: 'web', args: { address: 1 } }
  ]
  let planned = 0,
    synthesized = 0
  const companion = assistant(
    {},
    async () => {
      synthesized++
      return null
    },
    async (_, turn) => {
      planned++
      await turn.execute(steps.shift())
      return steps.shift()
    }
  )
  const { page, field, api, button, root, response, frame } = await desktop(t, origin, { companion })
  const chat = field('아이보에게 질문')
  await chat.fill(origin + '/login 열어 줘')
  const [res, takeover] = await Promise.all([
    response(root + '/instructions', () => chat.press('Enter')),
    frame('anchor:takeover')
  ])
  const answer = await res.json()
  assert.ok(answer.anchorId)
  assert.match(answer.text, /제어권/)
  const spoken = (await res.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((e) => e.type === 'speak')
  assert.deepEqual(
    spoken.map((e) => e.text),
    [update]
  )
  assert.equal(planned, 1)
  assert.equal(synthesized, 0)
  await button('제어권 반환').waitFor()
  const tabspace = await api(root + '/tabs')
  const owned = tabspace.tabs.find((tab) => tab.id === tabspace.activeTabId)
  assert.equal(owned.anchorId, answer.anchorId)
  assert.equal(takeover.tabId, owned.id)
  assert.equal(takeover.anchorId, answer.anchorId)
  assert.equal((await api(root + '/anchors'))[0].status, 'waiting_approval')
  assert.equal(owned.url, origin + '/login')
  const panes = page.getByRole('tabpanel')
  assert.equal(await panes.count(), 2)
  const [left, right] = await Promise.all([panes.nth(0).boundingBox(), panes.nth(1).boundingBox()])
  assert.ok(left.width > 0 && Math.abs(left.width - right.width) <= 1)
  await page.frameLocator('iframe[title="127.0.0.1"]').getByLabel('로그인').waitFor()
  await response(root + '/anchors/' + answer.anchorId + '/return', () => button('제어권 반환').click())
  await button('제어권 반환').waitFor({ state: 'hidden' })
  assert.equal((await api(root + '/anchors'))[0].status, 'active')
  assert.equal((await api(root + '/tabs')).tabs.length, 2)
})

test('T2.1 · an explicit instruction opens its issue, then delegation starts a scoped review', async (t) => {
  const markdown =
    '# 첫 장면 자막 검토\n\n첫 대사의 시작 시각을 확인하세요.\n\n## 다음 단계\n\n- 영상과 자막을 대조하세요.'
  // The explicit delegation button supplies its own target after issue creation.
  const decisions = [{ name: 'create', args: { resource: 'issue', name: '첫 장면 자막 검토' } }]
  let db,
    planned = 0
  const evidence = []
  const agent = assistant(
    {},
    async (_, input) => {
      evidence.push(input.references.join('\n'))
      return markdown
    },
    async () => decisions[planned++] ?? null
  )
  const { page, root, id, field, response, api, button } = await desktop(t, undefined, {
    companion: async (ctx) => {
      db = ctx.db
      await agent(ctx)
    }
  })
  const chat = field('아이보에게 질문')
  await chat.fill('이슈 만들기: 첫 장면 자막 검토')
  await response(root + '/instructions', () => chat.press('Enter'))
  await page.getByRole('complementary', { name: '이슈 상세' }).waitFor()
  const row = (await api(root + '/issues'))[0]
  assert.equal(row.issueKey, 'DOC-1')
  assert.equal(row.title, '첫 장면 자막 검토')
  const result = await response(root + '/instructions', () => button('아이보에게 위임').click())
  const { anchorId, links } = await result.json()
  assert.ok(anchorId)
  await page.locator('[data-card-id="' + anchorId + '"]').waitFor()
  assert.equal(planned, decisions.length)
  assert.equal(evidence.length, 1)
  assert.ok(evidence[0].includes(row.title))
  assert.equal(links[0].kind, 'report')
  assert.equal(links[1].id, row.id)
  const session = await db.one(
    sql`SELECT status FROM session_anchors WHERE id=${anchorId} AND project_id=${id}`
  )
  assert.equal(session?.status, 'completed')
  const saved = (await api(root + '/board')).find((c) => c.id === links[0].id)
  assert.ok(saved.personal)
  assert.equal(saved.payload.text, markdown)
  assert.equal(saved.payload.workSessionId, anchorId)
  assert.deepEqual(saved.payload.sources, [{ kind: 'issue', id: row.id, title: row.issueKey }])
  const log = page.getByRole('log')
  await expect(log.getByRole('button', { name: '세션 보기' })).toBeVisible()
  await log.locator('[data-result=report]').click()
  const report = page.locator('article[data-report="' + saved.id + '"]:visible')
  await expect(report).toContainText('첫 대사의 시작 시각을 확인하세요.')
  await expect(report.locator('.d-evidence')).toContainText('DOC-1')
  assert.equal((await api(root + '/anchors'))[0].id, anchorId)
  assert.deepEqual(await api(root + '/issues'), [row])
})

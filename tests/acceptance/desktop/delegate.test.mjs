import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { desktop } from './fixture.mjs'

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
  const { page, field, api, button, root, response } = await desktop(t, origin)
  const chat = field('아이보에게 질문')
  await chat.fill(origin + '/login 열어 줘')
  const res = await response(root + '/instructions', () => chat.press('Enter'))
  const answer = await res.json()
  assert.match(answer.text, /제어권/)
  await button('제어권 반환').waitFor()
  const tabspace = await api(root + '/tabs')
  const owned = tabspace.tabs.find((tab) => tab.id === tabspace.activeTabId)
  assert.equal(owned.anchorId, answer.anchorId)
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
  const { page, root, field, response, api, button } = await desktop(t)
  const chat = field('아이보에게 질문')
  await chat.fill('이슈 만들기: 첫 장면 자막 검토')
  await response(root + '/instructions', () => chat.press('Enter'))
  await page.getByRole('complementary', { name: '이슈 상세' }).waitFor()
  const row = (await api(root + '/issues'))[0]
  assert.equal(row.issueKey, 'DOC-1')
  const result = await response(root + '/instructions', () => button('아이보에게 위임').click())
  const { anchorId } = await result.json()
  assert.ok(anchorId)
  await page.locator('[data-card-id="' + anchorId + '"]').waitFor()
  await page
    .getByRole('log')
    .getByText(/DOC-1 검토 세션/)
    .waitFor()
  assert.equal((await api(root + '/anchors'))[0].id, anchorId)
  assert.equal((await api(root + '/issues')).length, 1)
})

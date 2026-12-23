import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect } from 'playwright/test'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('T3.3 · a page that asks for a login is handed to the person, who gives control back', async (t) => {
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
  const before = process.env.AIBO_BROWSER_ORIGINS
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_BROWSER_ORIGINS
    else process.env.AIBO_BROWSER_ORIGINS = before
  })
  const aibo = [
    { calls: [{ name: 'open', args: { thing: origin + '/login' } }] },
    { text: '로그인하신 뒤 제어권을 돌려주세요.' }
  ]
  const { page, field, api, button, root, response, frame, asked } = await desktop(t, origin, { aibo })
  const chat = field('아이보에게 질문')
  await chat.fill(origin + '/login 열어 줘')
  const [, takeover] = await Promise.all([
    response(root + '/instructions', () => chat.press('Enter')),
    frame('anchor:takeover')
  ])
  await button('제어권 반환').waitFor()
  const told = asked.at(-1).messages.at(-1)
  assert.equal(told.role, 'tool')
  assert.match(told.content, /log in.*give control back/)
  const tabspace = await api(root + '/tabs')
  const owned = tabspace.tabs.find((tab) => tab.id === tabspace.activeTabId)
  assert.equal(owned.anchorId, takeover.anchorId)
  assert.equal(takeover.tabId, owned.id)
  assert.equal(owned.url, origin + '/login')
  assert.equal((await api(root + '/anchors'))[0].status, 'waiting_approval')
  const panes = page.getByRole('tabpanel')
  assert.equal(await panes.count(), 2)
  const [left, right] = await Promise.all([panes.nth(0).boundingBox(), panes.nth(1).boundingBox()])
  assert.ok(left.width > 0 && Math.abs(left.width - right.width) <= 1)
  await page.frameLocator('iframe[title="127.0.0.1"]').getByLabel('로그인').waitFor()
  await response(root + '/anchors/' + takeover.anchorId + '/return', () => button('제어권 반환').click())
  await button('제어권 반환').waitFor({ state: 'hidden' })
  assert.equal((await api(root + '/anchors'))[0].status, 'active')
  assert.equal((await api(root + '/tabs')).tabs.length, 2)
})

test('T2.1 · the button on an issue hands it to Aibo, which works on it and leaves it as it was', async (t) => {
  const markdown = '첫 대사의 시작 시각을 확인하세요.'
  const aibo = [
    { calls: [{ name: 'write_issues', args: { issues: [{ title: '첫 장면 자막 검토' }] } }] },
    { calls: [{ name: 'open', args: { thing: 'DOC-1' } }] },
    { text: '이슈를 만들었어요.' },
    { calls: [{ name: 'write_document', args: { title: '자막 검토 메모', text: markdown } }] },
    { text: '검토 메모를 적어 뒀어요.' }
  ]
  const { page, root, field, response, api, button, asked } = await desktop(t, undefined, { aibo })
  const chat = field('아이보에게 질문')
  await chat.fill('이슈 만들기: 첫 장면 자막 검토')
  await response(root + '/instructions', () => chat.press('Enter'))
  await page.getByRole('complementary', { name: '이슈 상세' }).waitFor()
  const [row] = await api(root + '/issues')
  assert.equal(row.issueKey, 'DOC-1')
  const result = await response(root + '/instructions', () => button('아이보에게 위임').click())
  const answer = await result.json()
  const handed = JSON.stringify(asked[3].messages.at(-1))
  assert.match(handed, /handed this over with a button/)
  assert.match(handed, /DOC-1/)
  const written = answer.links.find((link) => link.kind === 'document')
  await page.locator('[data-card-id="' + written.id + '"]').waitFor()
  await expect(page.getByRole('log')).toContainText('검토 메모를 적어 뒀어요.')
  assert.deepEqual(await api(root + '/issues'), [row])
})

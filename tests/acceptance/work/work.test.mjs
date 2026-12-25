// npm run build -w @aibo/desktop && node --import tsx --test tests/acceptance/work/work.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { desktop } from '../desktop/fixture.mjs'

const message = (page, text) =>
  page.locator('article.aw-message[data-delivery=sent]').filter({ hasText: text })
const room = (page, name) =>
  page.getByRole('navigation', { name: '대화 목록' }).getByRole('button').filter({ hasText: name })
const detail = (page) => page.getByRole('complementary', { name: '이슈 상세' })
const search = async (page, term) => {
  await page.keyboard.press('Control+k')
  const field = page.getByRole('textbox', { name: '통합 검색' })
  await field.fill(term)
  await page.locator('.aw-hit').first().waitFor()
  return field
}

// Use the same production build and temporary SQLite Core as desktop acceptance.
// A second ephemeral profile has its own cookie jar, device and socket.
async function pair(t, options) {
  // Close both profiles before desktop() tears down its loopback server.
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  const errors = []
  t.after(async () => {
    await browser.close()
    assert.deepEqual(errors, [])
  })
  const owner = await desktop(t, undefined, options)
  const { ws, id, api } = owner
  const origin = new URL(owner.page.url()).origin
  const page = await browser.newPage({
    viewport: { width: 1620, height: 920 },
    locale: 'ko-KR',
    serviceWorkers: 'block'
  })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await page.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (socket) => socket.close()
  )
  async function request(path, data, method = data ? 'POST' : 'GET', status = 200) {
    const res = await page.request.fetch(origin + path, {
      data,
      method,
      headers: { origin },
      maxRedirects: 0
    })
    assert.equal(res.status(), status, method + ' ' + path.split('?')[0])
    return res.json()
  }
  const { user } = await request('/api/auth/register', {
    email: 'peer@example.invalid',
    password: randomUUID(),
    name: '나래'
  })
  await api(ws + '/invites', { userId: user.id })
  const delivered = []
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/api/ws') return
    socket.on('framereceived', ({ payload }) => {
      const event = JSON.parse(payload)
      if (event.type === 'channel:message') delivered.push(event.message.id)
    })
  })
  await page.goto(origin)
  await page.locator('.d-network.online').waitFor()
  await page.locator('.d-desk[data-project="' + id + '"] editor-host').waitFor({ state: 'attached' })
  const open = async (section) => {
    await Promise.all(
      [owner.page, page].map(async (p) => {
        await p.getByTitle(section, { exact: true }).click()
        await p.locator('.aibo-work[aria-label="' + section + '"]').waitFor()
      })
    )
  }
  return { ...owner, open, peer: page, request, user, delivered }
}

test('T2.2 · private membership, unread cursors, revoked history, live feed and search', async (t) => {
  const { page, api, ws, id, open, peer, request, user, delivered } = await pair(t)
  const channels = ws + '/channels'
  const lobby = await api(channels, { name: '로비', projectId: id })
  const channel = await api(channels, { name: '비공개', kind: 'private', projectId: id })
  const path = channels + '/' + channel.id
  const member = path + '/members/' + user.id
  const post = (text) => api(path + '/messages', { contentMd: text })
  const source = await post('비밀문서')
  await open('채널')
  const composer = page.getByRole('textbox', { name: '메시지', exact: true })
  await composer.fill('@')
  await page.getByRole('option', { name: '@검수자' }).waitFor()
  const suggested = page.getByRole('option', { name: '@나래' })
  assert.equal(await suggested.count(), 0)
  await room(peer, lobby.name).waitFor()
  const button = room(peer, channel.name)
  await request(path + '/messages', undefined, 'GET', 404)
  assert.equal(await button.count(), 0)
  assert.deepEqual(await request(ws + '/search?q=비밀문서'), [])
  await api(member, {}, 'PUT')
  await suggested.waitFor()
  await button.waitFor()
  assert((await request(path + '/members')).some((m) => m.userId === user.id))
  const second = await post('변경기록')
  await button.getByText('1', { exact: true }).waitFor()
  assert.equal(await room(peer, lobby.name).getAttribute('aria-pressed'), 'true')
  const cursor = async () => (await request(channels)).find((r) => r.id === channel.id)
  assert.equal((await cursor()).unreadCount, 1)
  await button.click()
  await message(peer, source.contentMd).waitFor()
  await button.locator('b').waitFor({ state: 'detached' })
  assert.equal((await cursor()).lastReadMessageId, second.id)
  const stale = await request(path + '/read', { messageId: source.id })
  assert.equal(stale.lastReadMessageId, second.id)
  await api(member, undefined, 'DELETE')
  await suggested.waitFor({ state: 'detached' })
  await button.waitFor({ state: 'detached' })
  await message(peer, source.contentMd).waitFor({ state: 'detached' })
  await request(ws + '/messages/' + source.id, undefined, 'GET', 404)
  await request(path + '/messages', { contentMd: '거부' }, 'POST', 404)
  assert.equal(await cursor(), undefined)
  const late = await post('비밀문서 후속')
  const signal = await api(channels + '/' + lobby.id + '/messages', { contentMd: '공개 확인' })
  await message(peer, signal.contentMd).waitFor()
  assert(delivered.includes(signal.id) && delivered.includes(second.id))
  assert(!delivered.includes(late.id))
  await api(member, {}, 'PUT')
  await button.waitFor()
  assert.equal(await room(peer, lobby.name).getAttribute('aria-pressed'), 'true')
  await search(peer, source.contentMd)
  await api(member, undefined, 'DELETE')
  await peer.getByText('찾은 것이 없어요').waitFor()
  assert.deepEqual(await request(ws + '/search?q=비밀문서'), [])
})

test('T2.2 · off-page changes preserve reverse pagination and scroll position', async (t) => {
  const { api, ws, id, peer, open } = await pair(t)
  const channel = await api(ws + '/channels', { name: '기록', projectId: id })
  const path = ws + '/channels/' + channel.id + '/messages'
  const rows = []
  for (let i = 0; i < 53; i++)
    rows.push(await api(path, { contentMd: '기록 ' + String(i).padStart(2, '0') }))
  await open('채널')
  const feed = peer.getByRole('log', { name: '메시지 목록' })
  const anchor = message(peer, rows[13].contentMd)
  await anchor.waitFor()
  await peer.waitForFunction(() => document.querySelector('.aw-feed')?.scrollTop > 0)
  const old = rows[0]
  const [sync] = await Promise.all([
    peer.waitForResponse((r) => r.url().endsWith('/messages/' + old.id)),
    api(path + '/' + old.id + '/reactions', { emoji: '👍' })
  ])
  await sync.finished()
  const next = peer.waitForResponse((r) => new URL(r.url()).searchParams.has('before_message_id'))
  const before = await feed.evaluate((el) => {
    el.scrollTop = 0
    return el.querySelector('article').getBoundingClientRect().top
  })
  assert.equal(new URL((await next).url()).searchParams.get('before_message_id'), rows[13].id)
  await message(peer, old.contentMd).getByText('👍 1').waitFor()
  await feed.getByText('이전 메시지').waitFor({ state: 'detached' })
  assert.deepEqual(
    await feed.locator('article p').allTextContents(),
    rows.map((m) => m.contentMd)
  )
  assert(Math.abs((await anchor.boundingBox()).y - before) <= 1)
})

test('T2.2 · private board previews follow membership in an already open shell', async (t) => {
  const { api, request, ws, root, id, user, peer } = await pair(t)
  const room = await api(ws + '/channels', {
    name: '내부',
    kind: 'private',
    projectId: id,
    memberIds: [user.id]
  })
  const path = ws + '/channels/' + room.id
  const source = await api(path + '/messages', { contentMd: '내부 자료' })
  const card = await api(root + '/board', {
    cardType: 'live_ref',
    payload: { refType: 'thread', refId: source.id }
  })
  const preview = peer.locator('[data-card-id="' + card.id + '"]')
  await preview.getByText(source.contentMd).waitFor()
  await api(path + '/members/' + user.id, undefined, 'DELETE')
  const [redacted] = await request(root + '/board')
  assert.equal(redacted.payload.summary, undefined)
  assert.equal(redacted.payload.refId, undefined)
  await preview.getByText('표시할 수 없는 스레드').waitFor()
  assert.equal(await preview.getByText(source.contentMd).count(), 0)
})

test('T2.2 · synchronous send, Korean composition, mentions, threads, reactions, board and promotion', async (t) => {
  const { page, peer, api, ws, id, open, field, button, response, active, root } = await pair(t, {
    aibo: [
      () => ({ calls: [{ name: 'read', args: { things: ['DOC-1'] } }] }),
      // It says again what it has read.
      ({ messages }) => ({ text: messages.at(-1).content })
    ]
  })
  const channel = await api(ws + '/channels', { name: '협업', projectId: id })
  const path = ws + '/channels/' + channel.id + '/messages'
  await open('채널')
  const input = field('메시지')
  await input.fill('@나')
  await page.getByRole('option', { name: '@나래' }).waitFor()
  await input.press('Tab')
  await page.keyboard.insertText('첫 줄')
  await input.press('Shift+Enter')
  const ime = await page.context().newCDPSession(page)
  await ime.send('Input.imeSetComposition', { text: '둘째 줄', selectionStart: 4, selectionEnd: 4 })
  const text = '@나래 첫 줄\n둘째 줄'
  assert.equal(await input.inputValue(), text)
  // Simulate the OS composition boundary. Sample the DOM at native fetch entry,
  // without buffering, replacing or logging the actual request.
  await page.evaluate(() => {
    const send = window.fetch
    window.fetch = function (url, init) {
      if (init?.method === 'POST' && String(url).endsWith('/messages'))
        document.body.dataset.pending = String(
          document.querySelectorAll('article[data-delivery=sending]').length
        )
      return send.call(this, url, init)
    }
  })
  await input.dispatchEvent('keydown', {
    key: 'Enter',
    isComposing: true,
    bubbles: true,
    cancelable: true
  })
  await ime.send('Input.insertText', { text: '둘째 줄' })
  await ime.detach()
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true })
  assert.equal(await input.inputValue(), text)
  assert.equal(await page.locator('body').getAttribute('data-pending'), null)
  const sent = await (await response(path, () => input.press('Enter'))).json()
  assert.equal(await page.locator('body').getAttribute('data-pending'), '1')
  assert.equal(sent.contentMd, text)
  assert(sent.clientMsgId)
  const mine = message(page, '첫 줄')
  await mine.waitFor()
  await message(peer, '첫 줄').waitFor()
  assert.equal(await mine.count(), 1)
  assert.equal((await api(path)).length, 1)
  await peer.getByRole('button', { name: '내 멘션' }).click()
  const peerMessage = message(peer, '첫 줄')
  await peerMessage.waitFor()
  await peerMessage.click({ button: 'right' })
  await peer.getByRole('button', { name: '👍', exact: true }).click()
  await mine.getByText('👍 1').click()
  await peerMessage.getByText('👍 2').waitFor()
  await peerMessage.getByRole('button', { name: '답글' }).click()
  const reply = peer.getByRole('textbox', { name: '스레드 답장' })
  await reply.fill('후속 검토')
  await reply.press('Enter')
  await mine.getByText('답글 1').click()
  await message(page, '후속 검토').click({ button: 'right' })
  await button('🎉').click()
  await message(peer, '후속 검토').getByText('🎉 1').waitFor()
  await button('스레드 닫기').click()
  await page.setViewportSize({ width: 1200, height: 820 })
  await mine.click({ button: 'right' })
  await button('보드에 참조 추가').click()
  const card = active.locator('[data-kind=live_ref]').filter({ hasText: '첫 줄' })
  await card.getByText('답글 1').waitFor()
  const [saved] = await api(root + '/board')
  assert.equal(saved.payload.refId, sent.id)
  await page.setViewportSize({ width: 1620, height: 920 })
  await card.click()
  await message(page, '후속 검토').waitFor()
  await mine.click({ button: 'right' })
  const issue = await (
    await response(path + '/' + sent.id + '/promote', () => button('이슈로 만들기').click())
  ).json()
  assert.equal(issue.issueKey, 'DOC-1')
  assert.equal(issue.descriptionMd, text)
  await detail(page).getByText(issue.title, { exact: true }).waitFor()
  await page.getByTitle('채널', { exact: true }).click()
  await input.fill('@아이')
  await page.getByRole('option', { name: '@아이보' }).click()
  await page.keyboard.insertText(issue.issueKey)
  await input.press('Enter')
  await page.locator('.aw-thread article.aw-focus').filter({ hasText: issue.issueKey }).waitFor()
  const [parent] = await api(path + '?limit=1')
  const [answer] = await api(path + '?parentMessageId=' + parent.id)
  assert.equal(answer.authorType, 'aibo')
  assert(answer.contentMd.includes(issue.title))
})

test('T2.1 · authenticated SQLite timings, keyboard navigation, state, filters, comments and deep links', async (t) => {
  const { page, peer, api, ws, root, open, button, field } = await pair(t)
  const states = await api(root + '/states')
  assert.deepEqual(
    states.map((s) => s.stateGroup),
    ['backlog', 'unstarted', 'started', 'started', 'completed', 'cancelled']
  )
  const times = {}
  async function timed(name, action) {
    const start = performance.now()
    const result = await action()
    times[name] = performance.now() - start
    return result
  }
  const row = await timed('create', () => api(root + '/issues', { title: '사전 점검' }))
  const path = ws + '/issues/' + row.id
  const moved = await timed('state', () => api(path, { stateId: states[2].id }, 'PATCH'))
  assert.equal(moved.stateId, states[2].id)
  const filtered = await timed('filter', () => api(ws + '/issues?stateGroup=started'))
  assert.deepEqual(
    filtered.map((i) => i.id),
    [row.id]
  )
  const note = await timed('comment', () => api(path + '/comments', { bodyMd: '준비 확인' }))
  assert.equal((await api(path + '/comments'))[0].id, note.id)
  t.diagnostic(
    Object.entries(times)
      .map(([key, ms]) => key + ' ' + ms.toFixed(1) + ' ms')
      .join(', ')
  )
  assert(Object.values(times).every((ms) => ms < 100))
  await open('이슈')
  await page.locator('.aw-open').waitFor()
  await page.keyboard.press('c')
  const title = field('제목')
  await title.waitFor()
  assert(await title.evaluate((el) => document.activeElement === el), 'C should focus title')
  await page.keyboard.insertText('검토회의')
  await button('이슈 생성').click()
  await detail(page).locator(':scope > header').getByText('DOC-2', { exact: true }).waitFor()
  await peer.locator('.aw-open').filter({ hasText: '검토회의' }).click()
  await detail(peer).locator(':scope > header').getByText('DOC-2', { exact: true }).waitFor()
  await detail(page)
    .getByRole('combobox', { name: 'DOC-2 상태', exact: true })
    .selectOption(states[1].id)
  await detail(peer).getByRole('button', { name: 'DOC-2 진행 중 상태로 전환' }).waitFor()
  await field('댓글').fill('검토 진행')
  await button('댓글 등록').click()
  await detail(peer).getByText('검토 진행').waitFor()
  await button('상세 닫기').click()
  await field('상태 필터').selectOption('unstarted')
  await page.locator('.aw-open').filter({ hasText: '검토회의' }).waitFor()
  assert.equal(await page.locator('.aw-open').count(), 1)
  await button('초기화').click()
  await page.locator('.aw-open').nth(1).waitFor()
  await page.keyboard.press('v')
  await page.locator('.aw-kanban').waitFor()
  assert.equal(await page.locator('.aw-kanban > section').count(), 5)
  await page.keyboard.press('j')
  await page.locator('.aw-open:focus').filter({ hasText: row.title }).waitFor()
  await page.keyboard.press('k')
  await page.keyboard.press('Enter')
  await detail(page).locator(':scope > header').getByText('DOC-2', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await detail(page).waitFor({ state: 'detached' })
  const box = await search(page, row.issueKey)
  await box.press('Enter')
  await detail(page).locator('h3.aw-focus').filter({ hasText: row.title }).waitFor()
  await detail(page).getByText('준비 확인').waitFor()
  await button('보드에 참조 추가').click()
  const card = page.locator('[data-kind=live_ref]').filter({ hasText: row.issueKey })
  await card.click()
  await detail(page).getByText(row.issueKey).waitFor()
})

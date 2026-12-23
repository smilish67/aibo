import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

const workspace = (ws) => ws.split('/').at(-1)
const address = (page, key) => new URL(page.url()).searchParams.get(key)
const room = (page, name) => page.locator('.bz-room').filter({ hasText: name })
const heading = (page) => page.locator('.bz-title strong')

test('An empty channel spotlight replaces a different room, reloads and preserves both drafts and message links', async (t) => {
  const { page, ws, id, api, field, button, active } = await desktop(t)
  const list = ws + '/channels'
  const first = await api(list, { name: '가편집', projectId: id })
  const other = await api(list, { name: '공용 자료' })
  // Only the new assistant result is synthetic. Keep the real socket and
  // all authentication, visibility, history, read and write requests.
  let socket
  await page.routeWebSocket(
    (url) => url.pathname === '/api/ws',
    (route) => {
      socket = route
      route.connectToServer()
    }
  )
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await page.getByTestId('nav-channels').click()
  await room(page, first.name).click()
  const editor = field('메시지')
  await editor.fill('앞 채널에 남겨 둔 문장')
  const next = await api(list, { name: '후반 작업', projectId: id })
  const path = list + '/' + next.id + '/messages'
  const spot = (channelId, blockId) =>
    socket.send(
      JSON.stringify({
        type: 'aibo:spotlight',
        tabId: 'channels',
        projectId: id,
        channelId,
        blockId,
        durationMs: 2500
      })
    )
  const lookups = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith(ws + '/messages/')) lookups.push(request.method())
  })
  spot(next.id)
  await expect(heading(page)).toHaveText(next.name)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('')
  await expect(room(page, other.name)).toHaveCount(0)
  await expect(page.locator('.bz-begin')).toContainText('함께 이야기해요')
  await expect(page.locator('.aw-thread, .aw-message')).toHaveCount(0)
  await expect(button('답글 보기')).toHaveCount(0)
  assert.deepEqual(lookups, [])
  assert.deepEqual(await api(path), [])
  assert.equal(address(page, 'channel'), next.id)
  assert.equal(address(page, 'thread'), null)
  await editor.fill('새 방의 원고')
  await page.reload()
  await expect(heading(page)).toHaveText(next.name)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('새 방의 원고')
  await expect(page.getByTestId('right-amadeus-panel')).toBeVisible()
  const parent = await api(path, { contentMd: '한 장면' })
  const reply = await api(path, { parentMessageId: parent.id, contentMd: '시작 부분' })
  spot(next.id, reply.id)
  await expect(page.locator('.aw-thread article.aw-focus')).toContainText(reply.contentMd)
  assert.equal(address(page, 'thread'), reply.id)
  assert.equal(address(page, 'channel'), null)
  await field('스레드 답장').fill('답글 원고')
  spot(first.id)
  await expect(editor).toHaveValue('앞 채널에 남겨 둔 문장')
  await expect(editor).toBeFocused()
  await expect(page.locator('.aw-thread')).toHaveCount(0)
  spot(next.id, reply.id)
  await expect(button('답글 보기')).toBeVisible()
  await expect(heading(page)).toHaveText(first.name)
  await button('답글 보기').click()
  await expect(field('스레드 답장')).toHaveValue('답글 원고')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveValue('새 방의 원고')
  await page.keyboard.press('Escape')
  await expect(active).toHaveAttribute('data-project', id)
  assert.equal(address(page, 'workspace'), null)
})

test('At 600×400 creation survives failure, focuses the first post, and a shared reply is delivered once', async (t) => {
  const { page, ws, id, api, field, button, response, dialog, tab } = await desktop(t)
  await page.setViewportSize({ width: 600, height: 400 })
  await page.getByTestId('nav-channels').press('Enter')
  await button('새 대화').click()
  await field('대화 이름').fill('검토 모임')
  const list = ws + '/channels'
  const create = (url) => url.pathname === list
  await page.route(create, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue()
  )
  await button('대화 만들기').click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(field('대화 이름')).toHaveValue('검토 모임')
  await page.unroute(create)
  const created = await (await response(list, () => field('대화 이름').press('Enter'))).json()
  assert.equal(created.projectId, id)
  const path = list + '/' + created.id + '/messages'
  const editor = field('메시지')
  await expect(editor).toBeFocused()
  await expect(page.locator('.bz-begin')).toContainText('함께 이야기해요')
  await expect(page.locator('.bz-begin').getByRole('button', { name: '멤버 초대' })).toHaveCount(0)
  assert.equal(address(page, 'channel'), created.id)
  await page.keyboard.insertText('첫 글을 확인하세요')
  const source = await (await response(path, () => editor.press('Enter'))).json()
  const row = page.locator('.aw-conversation article[data-delivery=sent]')
  await expect(row).toHaveCount(1)
  await expect(row).toBeInViewport()
  await expect(editor).toBeInViewport()
  await editor.press('ArrowUp')
  await expect(row).toBeFocused()
  await page.keyboard.press('t')
  const reply = field('스레드 답장')
  await expect(reply).toBeFocused()
  await page.getByLabel('채널에도 보내기').check()
  await reply.fill('확인했어요')
  const posted = await (await response(path, () => button('답장 보내기').click())).json()
  assert.equal(posted.parentMessageId, source.id)
  assert.equal(posted.sharedToChannel, true)
  await page.keyboard.press('Escape')
  await expect(row).toHaveCount(2)
  assert.equal(address(page, 'channel'), created.id)
  assert.equal(address(page, 'thread'), null)
  assert.deepEqual(
    (await api(path)).map((m) => m.id),
    [source.id, posted.id]
  )
  await page.keyboard.press('Escape')
  await expect(tab('보드')).toBeVisible()
})

test('Choosing another room supersedes slow history and a dismissed creation, including its draft and URL', async (t) => {
  const { page, api, button, field, ws, id } = await desktop(t)
  const list = ws + '/channels'
  const a = await api(list, { name: '월요일', projectId: id })
  const b = await api(list, { name: '화요일', projectId: id })
  const original = list + '/' + a.id + '/messages'
  await api(original, { contentMd: '이전 대화의 글' })
  const url = new URL('/?workspace=' + workspace(ws) + '&channel=' + a.id, page.url())
  const hold = async (match, method) => {
    const release = Promise.withResolvers()
    const done = Promise.withResolvers()
    t.after(() => release.resolve())
    await page.route(match, async (route) => {
      if (route.request().method() !== method) return route.continue()
      const response = await route.fetch()
      await release.promise
      await route.fulfill({ response })
      done.resolve()
    })
    return async () => {
      release.resolve()
      await done.promise
      await page.unroute(match)
    }
  }
  const history = (url) => url.pathname === original && url.searchParams.has('limit')
  const deliver = await hold(history, 'GET')
  const loading = page.waitForRequest((r) => history(new URL(r.url())))
  await page.goto(url.href)
  await loading
  const editor = field('메시지')
  await editor.fill('월요일 원고')
  await room(page, b.name).click()
  await page.keyboard.press('Control+l')
  await expect(editor).toBeFocused()
  await editor.fill('화요일 원고')
  await deliver()
  await expect(heading(page)).toHaveText(b.name)
  await expect(editor).toHaveValue('화요일 원고')
  await expect(page.locator('.aw-conversation')).not.toContainText('이전 대화의 글')
  const complete = await hold((url) => url.pathname === list, 'POST')
  await button('새 대화').click()
  await field('대화 이름').fill('수요일')
  await button('대화 만들기').click()
  await expect(room(page, '수요일')).toBeAttached()
  await page.keyboard.press('Escape')
  await room(page, a.name).click()
  await expect(editor).toHaveValue('월요일 원고')
  await complete()
  await expect(heading(page)).toHaveText(a.name)
  assert.equal(address(page, 'channel'), a.id)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.locator('.bz-title').click()
  await button('대화 링크 복사').click()
  await expect(page.getByLabel(/링크를 직접 복사하세요/)).toHaveValue(url.href)
})

test('An authorized fragment opens a different workspace, a failed list retries, and scope changes cancel the link', async (t) => {
  const { page, api, field, button } = await desktop(t)
  const team = await api('/api/workspaces', { name: '협업', slug: 'room-review' })
  const ws = '/api/workspaces/' + team.id
  // Two projects, so that there is something to narrow the list to.
  await api(ws + '/projects', { name: '운영', keyPrefix: 'OPS' })
  await api(ws + '/projects', { name: '기획', keyPrefix: 'PLAN' })
  const [project] = await api(ws + '/projects')
  const current = await api(ws + '/channels', { name: '운영 대화', projectId: project.id })
  const shared = await api(ws + '/channels', { name: '공용 대화' })
  const list = (url) => url.pathname === ws + '/channels'
  await page.route(list, (route) => route.abort())
  await page.goto(new URL('/#/w/' + team.id + '/channel/' + shared.id, page.url()).href)
  await expect(page.locator('.bz-blank [role=alert]')).toContainText('대화 목록을 불러오지 못했어요')
  await expect(field('메시지')).toHaveCount(0)
  assert.equal(address(page, 'channel'), shared.id)
  await page.unroute(list)
  await button('다시 시도').click()
  await expect(heading(page)).toHaveText(shared.name)
  await expect(field('메시지')).toBeFocused()
  await field('메시지').fill('모두에게 쓸 초안')
  await button('모든 프로젝트').click()
  await expect(heading(page)).toHaveText(current.name)
  assert.equal(address(page, 'channel'), null)
  await expect(field('메시지')).toHaveValue('')
  await page.keyboard.press('Escape')
  await page.goto(new URL('/#/w/not-a-member/channel/' + shared.id, page.url()).href)
  await expect(page.getByText(/이 링크를 열 수 없어요/)).toBeVisible()
  await expect(heading(page)).toHaveCount(0)
})

test('A private channel link never opens the fallback room or exposes a previous grant after removal', async (t) => {
  const { page, api, ws, id, field, button } = await desktop(t)
  const origin = new URL(page.url()).origin
  const peer = await page.context().browser().newContext()
  t.after(() => peer.close())
  const post = async (path, data) => {
    const result = await peer.request.post(origin + path, { data, headers: { origin } })
    assert.equal(result.status(), 200)
    return result.json()
  }
  const { user } = await post('/api/auth/register', {
    name: '공동 작성자',
    email: randomUUID() + '@example.invalid',
    password: randomUUID()
  })
  await api(ws + '/invites', { userId: user.id })
  const me = (await api('/api/auth/me')).user
  const room = await post(ws + '/channels', { name: '초대 전용', kind: 'private', projectId: id })
  const channel = ws + '/channels/' + room.id
  const membership = channel + '/members/' + me.id
  await post(channel + '/messages', { contentMd: '검토 전 원고' })
  await api(ws + '/channels', { name: '공개 회의', projectId: id })
  const url = origin + '/?workspace=' + workspace(ws) + '&channel=' + room.id
  const denied = async () => {
    await expect(page.locator('.bz-blank [role=alert]')).toContainText('접근 권한')
    await expect(page.locator('.bz')).not.toContainText(/초대 전용|검토 전 원고/)
    await expect(field('메시지')).toHaveCount(0)
    assert.equal(address(page, 'channel'), null)
  }
  await page.goto(url)
  await denied()
  const change = async (method) => {
    const res = await peer.request.fetch(origin + membership, { method, headers: { origin }, data: {} })
    assert.equal(res.status(), 200)
  }
  await change('PUT')
  await page.goto(url)
  await expect(heading(page)).toHaveText(room.name)
  await field('메시지').fill('개인 초안')
  await change('DELETE')
  await denied()
  await button('다른 대화 보기').click()
  await expect(heading(page)).toHaveText('공개 회의')
  await change('PUT')
  await page.goto(url)
  await expect(heading(page)).toHaveText(room.name)
  await expect(field('메시지')).toHaveValue('')
})

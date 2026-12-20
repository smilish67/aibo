import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { expect } from 'playwright/test'
import { desktop } from '../desktop/fixture.mjs'

async function conversations(t) {
  const { page, api, ws, id, field, button } = await desktop(t)
  const origin = new URL(page.url()).origin
  const peer = await page.context().browser().newContext()
  t.after(() => peer.close())
  async function owner(path, data, method = 'POST') {
    const response = await peer.request.fetch(origin + path, { headers: { origin }, data, method })
    assert.equal(response.status(), 200)
    return response.json()
  }
  const { user } = await owner('/api/auth/register', {
    name: '방장',
    email: randomUUID() + '@example.invalid',
    password: randomUUID()
  })
  await api(ws + '/invites', { userId: user.id })
  const me = (await api('/api/auth/me')).user
  const list = ws + '/channels'
  const first = await api(list, { name: '가족 모임', projectId: id })
  const previous = await api(list, { name: '독서 모임', projectId: id })
  const target = await owner(list, {
    name: '초대 전용',
    kind: 'private',
    memberIds: [me.id],
    projectId: id
  })
  const path = list + '/' + target.id
  const membership = path + '/members/' + me.id
  const messages = path + '/messages'
  const root = await owner(messages, { contentMd: '비공개 원문' })
  const reply = await owner(messages, { contentMd: '교정 의견', parentMessageId: root.id })
  const link = origin + '/?workspace=' + ws.split('/').at(-1) + '&thread=' + reply.id
  const room = (r) => page.locator('.bz-room').filter({ hasText: r.name })
  const title = page.locator('.bz-title strong')
  const editor = field('메시지')
  const address = (key) => new URL(page.url()).searchParams.get(key)
  const posts = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/messages')) posts.push(r.url())
  })
  async function start() {
    await page.getByTestId('nav-channels').click()
    await room(previous).click()
    await expect(title).toHaveText(previous.name)
    await editor.fill('읽던 책 원고')
    assert.equal((await api(list)).filter((r) => r.id !== target.id)[0].id, first.id)
  }
  async function returned() {
    await expect(title).toHaveText(previous.name)
    assert.equal(address('thread'), null)
    assert.equal(address('channel'), previous.id)
    await expect(page.locator('.aw-thread')).toHaveCount(0)
    await expect(editor).toHaveValue('읽던 책 원고')
    await expect(editor).not.toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+l')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('읽던 책 원고')
    assert.deepEqual(posts, [])
    for (const r of [first, previous]) assert.deepEqual(await api(list + '/' + r.id + '/messages'), [])
  }
  return {
    page,
    button,
    field,
    room,
    first,
    target,
    title,
    start,
    returned,
    link,
    address,
    list,
    lookup: ws + '/messages/' + reply.id,
    revoke: () => owner(membership, undefined, 'DELETE'),
    invite: () => owner(membership, {}, 'PUT'),
    removeReply: () => owner(messages + '/' + reply.id, undefined, 'DELETE')
  }
}

// Hold a real Core response after authorization, so an earlier success can
// arrive after the user has moved on or lost access.
async function hold(page, path, matches = () => true) {
  const ready = Promise.withResolvers()
  const release = Promise.withResolvers()
  const done = Promise.withResolvers()
  let intercepted = false
  const handler = async (route) => {
    if (intercepted) return route.continue()
    const response = await route.fetch()
    if (!matches(await response.json())) return route.fulfill({ response })
    intercepted = true
    ready.resolve(response.status())
    await release.promise
    await route.fulfill({ response })
    done.resolve()
  }
  await page.route('**' + path, handler)
  return {
    ready: ready.promise,
    async deliver() {
      release.resolve()
      await done.promise
      await page.unroute('**' + path, handler)
    }
  }
}

test('A revoked open reply returns to the previous room and keeps Enter away from its draft', async (t) => {
  const { page, start, returned, link, field, revoke, invite, room, target, list } =
    await conversations(t)
  await start()
  await page.goto(link)
  await expect(page.locator('.aw-thread article.aw-focus')).toContainText('교정 의견')
  await field('스레드 답장').fill('남겨 둔 답글')
  const slow = await hold(page, list, (rooms) => !rooms.some((r) => r.id === target.id))
  await revoke()
  assert.equal(await slow.ready, 200)
  await expect(page.locator('.bz .aw-composer, .bz .aw-message, .aw-thread')).toHaveCount(0)
  await expect(page.locator('.bz')).not.toContainText(/초대 전용|비공개 원문|교정 의견/)
  await slow.deliver()
  await returned()
  await expect(page.locator('.bz')).not.toContainText(/초대 전용|비공개 원문|교정 의견/)
  assert.equal(
    await page.evaluate(() => Object.values(localStorage).some((v) => v.includes('남겨 둔 답글'))),
    false
  )
  await invite()
  await room(target).press('Enter')
  await page.locator('.aw-conversation article').press('t')
  await expect(field('스레드 답장')).toHaveValue('')
})

test('A stale search hit cannot open a revoked thread during lookup', async (t) => {
  const { page, start, field, lookup, revoke, returned, room, target } = await conversations(t)
  await start()
  const slow = await hold(page, lookup)
  await page.keyboard.press('Control+t')
  await field('검색어').fill('교정 의견')
  await page.locator('.bz-event').filter({ hasText: '교정 의견' }).press('Enter')
  assert.equal(await slow.ready, 200)
  await expect(page.locator('.aw-composer')).toHaveCount(0)
  await revoke()
  await expect(room(target)).toHaveCount(0)
  await slow.deliver()
  await returned()
  await expect(page.locator('.bz')).not.toContainText(/초대 전용|비공개 원문|교정 의견/)
})

test('Deleted reply links recover from both an open thread and a fresh lookup', async (t) => {
  const { page, start, link, removeReply, returned } = await conversations(t)
  await start()
  await page.goto(link)
  await expect(page.locator('.aw-thread article.aw-focus')).toContainText('교정 의견')
  await removeReply()
  await returned()
  await page.goto(link)
  await expect(page.locator('.bz [role=alert]')).toContainText('연결된 메시지를 찾을 수 없습니다.')
  await returned()
})

test('A keyboard switch at 600×400 supersedes a delayed reply lookup', async (t) => {
  const { page, start, link, lookup, room, first, button, title, address, field } =
    await conversations(t)
  await start()
  await page.setViewportSize({ width: 600, height: 400 })
  const slow = await hold(page, lookup)
  await page.goto(link)
  assert.equal(await slow.ready, 200)
  await expect(button('대화 목록 열기')).toBeVisible()
  await button('대화 목록 열기').press('Enter')
  await expect(room(first)).toBeVisible()
  await room(first).press('Enter')
  await expect(title).toHaveText(first.name)
  await expect(field('메시지')).toBeFocused()
  await field('메시지').fill('이번에 고른 방')
  await slow.deliver()
  await expect(title).toHaveText(first.name)
  await expect(field('메시지')).toHaveValue('이번에 고른 방')
  await expect(page.locator('.aw-thread')).toHaveCount(0)
  assert.equal(address('channel'), first.id)
  assert.equal(address('thread'), null)
})

test('A denied first link has no implicit recipient and reinvitation cannot reopen it', async (t) => {
  const { page, link, revoke, address, room, first, target, invite, title } = await conversations(t)
  await revoke()
  await page.goto(link)
  await expect(page.locator('.bz [role=alert]')).toContainText('연결된 메시지를 찾을 수 없습니다.')
  assert.equal(address('thread'), null)
  assert.equal(address('channel'), null)
  await page.keyboard.press('Control+l')
  await page.keyboard.press('Enter')
  await expect(page.locator('.bz .aw-composer, .bz .aw-message, .aw-thread')).toHaveCount(0)
  await invite()
  await expect(room(target)).toBeVisible()
  await expect(page.locator('.bz .aw-composer, .bz .aw-message, .aw-thread')).toHaveCount(0)
  await room(first).press('Enter')
  await expect(title).toHaveText(first.name)
  assert.equal(address('channel'), first.id)
})

test('A manual thread inside a selected room also keeps the prior room on revocation', async (t) => {
  const { page, start, room, target, field, revoke, returned } = await conversations(t)
  await start()
  await room(target).press('Enter')
  await page.locator('.aw-conversation article').press('t')
  await expect(field('스레드 답장')).toBeFocused()
  await revoke()
  await returned()
})

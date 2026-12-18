import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'buzz-core-'))
  const app = await createApp(
    await connect(process.env.WORK_TEST_DATABASE_URL ?? 'sqlite::memory:'),
    [installSecurity, installWork],
    root
  )
  t.after(async () => {
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  async function account(name: string) {
    const registered = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: randomUUID() + '@example.invalid', name, password: randomUUID() }
    })
    assert.equal(registered.statusCode, 200)
    const cookie = registered.cookies.map((c) => c.name + '=' + c.value).join('; ')
    async function api(
      url: string,
      payload?: Record<string, unknown>,
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT' = payload ? 'POST' : 'GET',
      status = 200,
      viewer?: string
    ) {
      const res = await app.inject({
        url,
        payload,
        method,
        headers: { cookie, ...(viewer ? { 'x-aibo-viewer': viewer } : {}) }
      })
      assert.equal(res.statusCode, status, method + ' ' + url.split('?')[0])
      return res.json()
    }
    return { id: registered.json().user.id, api }
  }
  const a = await account('나래'),
    b = await account('가람'),
    c = await account('마루')
  const ws = '/api/workspaces/' + (await a.api('/api/workspaces'))[0].id
  for (const user of [b, c]) await a.api(ws + '/invites', { userId: user.id })
  const project = await a.api(ws + '/projects', { name: '기록', keyPrefix: 'JR' })
  const channels = ws + '/channels'
  const create = async (name: string, extra: Record<string, unknown> = {}) =>
    channels + '/' + (await a.api(channels, { name, projectId: project.id, ...extra })).id
  return { a, b, c, ws, create, channels, account }
}

test('Buzz · thread targets, broadcast identity, participant summaries and stale targets', async (t) => {
  const { a, b, create } = await fixture(t)
  const channel = await create('기록'),
    path = channel + '/messages'
  const first = await a.api(path, { contentMd: '첫 글' })
  const second = await a.api(path, { contentMd: '다른 원글' })
  const reply = {
    parentMessageId: first.id,
    contentMd: '답글',
    sharedToChannel: true,
    client_msg_id: randomUUID()
  }
  const shared = await b.api(path, reply)
  assert.equal((await b.api(path, reply)).id, shared.id)
  await b.api(path, { ...reply, sharedToChannel: false }, 'POST', 409)
  assert.equal((await a.api(path)).at(-1).id, shared.id)
  assert.equal((await a.api(path + '?parentMessageId=' + first.id))[0].id, shared.id)
  assert.equal((await a.api(path + '?before_message_id=' + shared.id))[0].participants[0].author, b.id)
  const sub = { parentMessageId: first.id, replyToId: shared.id, contentMd: '재답글' }
  const quote = await a.api(path, sub)
  assert.equal(quote.quote.excerpt, reply.contentMd)
  await a.api(path, { ...sub, sharedToChannel: true }, 'POST', 400)
  await a.api(path, { ...sub, parentMessageId: second.id }, 'POST', 400)
  const other = (await create('다른 대화')) + '/messages'
  await a.api(other, sub, 'POST', 404)
  await b.api(path + '/' + shared.id, undefined, 'DELETE')
  await a.api(path, sub, 'POST', 404)
  assert.equal((await a.api(path + '?parentMessageId=' + first.id))[0].quote, undefined)
})

test('Buzz · invite atomically, scoped activity and search, muted preferences and revocation', async (t) => {
  const { a, b, c, create, ws, channels } = await fixture(t)
  const room = await create('초대', { kind: 'private' }),
    path = room + '/messages'
  const event = ws + '/channel-activity?'
  const find = event + 'kind=search&q=' + encodeURIComponent('비공개')
  await a.api(path, { contentMd: '취소', inviteIds: [b.id], attachmentIds: ['missing'] }, 'POST', 400)
  await b.api(path, undefined, 'GET', 404)
  const row = await a.api(path, { contentMd: '@가람 비공개', inviteIds: [b.id] })
  assert.equal((await b.api(find))[0].id, row.id)
  assert.equal((await b.api(event + 'kind=mentions&unread=true'))[0].id, row.id)
  assert.deepEqual(await c.api(find), [])
  await b.api(path, { contentMd: '숨김', inviteIds: [c.id] }, 'POST', 403)
  await b.api(path + '/' + row.id + '/reactions', { emoji: '👍' })
  assert.equal((await a.api(event + 'kind=all'))[0].emoji, '👍')
  assert.deepEqual(await a.api(event + 'kind=reactions&sender=agents'), [])
  const first = await a.api(path, { contentMd: '첫 답글', parentMessageId: row.id })
  await a.api(path, { contentMd: '두 번째', parentMessageId: row.id, replyToId: first.id })
  assert.equal((await b.api(event + 'kind=threads'))[0].firstUnreadReplyId, first.id)
  await b.api(room + '/read', { messageId: first.id })
  const remaining = await b.api(event + 'kind=threads&unread=true')
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].firstUnreadReplyId, remaining[0].id)
  await b.api(room + '/members/' + b.id, { notifyLevel: 'none' }, 'PUT')
  assert.equal((await b.api(channels))[0].notifyLevel, 'none')
  await a.api(room + '/members/' + b.id, undefined, 'DELETE')
  assert.deepEqual(await b.api(find), [])
  assert.deepEqual(await b.api(event + 'kind=all'), [])
  const dm = await create('둘', { kind: 'dm', memberIds: [b.id] })
  await a.api(dm + '/messages', { contentMd: '합류 금지', inviteIds: [c.id] }, 'POST', 403)
})

test('Buzz · Solo stays private and archive is enforced for all writers', async (t) => {
  const { a, b, create, channels } = await fixture(t)
  const solo = await create('개인', { isSolo: true, kind: 'private' })
  assert.equal((await a.api(channels))[0].isSolo, true)
  await a.api(solo + '/members/' + b.id, {}, 'PUT', 403)
  await b.api(solo, undefined, 'GET', 404)
  const path = solo + '/messages'
  const item = await a.api(path, { contentMd: '한 건' })
  await a.api(path + '/' + item.id, { isPinned: true }, 'PATCH', 400)
  await a.api(solo, { archived: true }, 'PATCH')
  assert.equal((await a.api(channels))[0].canWrite, false)
  await a.api(path, { contentMd: '차단' }, 'POST', 409)
  await a.api(path + '/' + item.id, { contentMd: '수정' }, 'PATCH', 409)
  await a.api(path + '/' + item.id + '/reactions', { emoji: '🔥' }, 'POST', 409)
  await a.api(path + '/' + item.id, undefined, 'DELETE', 409)
  await a.api(solo + '/attachments', undefined, 'POST', 409)
  assert.equal((await a.api(path))[0].contentMd, item.contentMd)
  await a.api(solo, { archived: false }, 'PATCH')
  await a.api(path, { contentMd: '재개' })
})

test('Buzz · Undo requires the original author, membership and a live parent', async (t) => {
  const { a, b, create } = await fixture(t)
  const channel = await create('개인 기록', { kind: 'private' })
  const path = channel + '/messages'
  const initial = await a.api(path, { contentMd: '초대 전 기록' })
  await a.api(channel + '/members/' + b.id, {}, 'PUT')
  assert.equal((await b.api(channel)).lastReadMessageId, initial.id)
  const row = await b.api(path, { contentMd: '현재 기록', parentMessageId: initial.id })
  const target = path + '/' + row.id
  await b.api(target, undefined, 'DELETE')
  await a.api(target + '/restore', {}, 'POST', 404)
  await b.api(target + '/restore', {})
  await b.api(target, undefined, 'DELETE')
  await a.api(channel + '/members/' + b.id, undefined, 'DELETE')
  await b.api(target + '/restore', {}, 'POST', 404)
  await a.api(channel + '/members/' + b.id, {}, 'PUT')
  await a.api(path + '/' + initial.id, undefined, 'DELETE')
  await b.api(target + '/restore', {}, 'POST', 404)
})

test('Buzz · archived owner can only undo a specific removal, retaining mute and read state', async (t) => {
  const { a, b, c, create } = await fixture(t)
  const path = await create('보관함', { kind: 'private', memberIds: [b.id] })
  const other = await create('다른 대화', { kind: 'private' })
  const member = '/members/' + b.id
  await b.api(path + member, { notifyLevel: 'none' }, 'PUT')
  const first = await a.api(path + '/messages', { contentMd: '확인한 기록' })
  await b.api(path + '/read', { messageId: first.id })
  await a.api(path + '/messages', { contentMd: '새 기록' })
  await a.api(path, { archived: true }, 'PATCH')
  const before = await b.api(path)
  const { undo } = await a.api(path + member, undefined, 'DELETE')
  assert(undo)
  await b.api(path, undefined, 'GET', 404)
  await a.api(path + member, {}, 'PUT', 409)
  await a.api(path + member, { undo: randomUUID() }, 'PUT', 409)
  await a.api(path + '/members/' + c.id, { undo }, 'PUT', 409)
  await a.api(other + member, { undo }, 'PUT', 409)
  await b.api(path + member, { undo }, 'PUT', 404)
  await a.api(path + member, { undo }, 'PUT')
  await a.api(path + member, { undo }, 'PUT', 409)
  const after = await b.api(path)
  assert.equal(after.notifyLevel, 'none')
  assert.equal(after.canWrite, false)
  assert.equal(after.lastReadMessageId, first.id)
  assert.equal(after.unreadCount, 1)
  assert.notEqual(after.joinedAt, before.joinedAt)
  await b.api(path + '/messages', { contentMd: '쓰기는 금지' }, 'POST', 409)
})

test('Buzz · guest cursor is personal and cannot bypass visibility or write checks', async (t) => {
  const { a, b, create, ws, account } = await fixture(t)
  const guest = await account('관찰자')
  await a.api(ws + '/invites', { userId: guest.id, role: 'guest' })
  const room = await create('게시')
  const privateRoom = await create('제한', { kind: 'private' })
  const row = await a.api(room + '/messages', { contentMd: '새 글' })
  const secret = await a.api(privateRoom + '/messages', { contentMd: '비공개' })
  assert.equal((await guest.api(room)).unreadCount, 1)
  await guest.api(room + '/read', { messageId: row.id, userId: b.id }, 'POST', 400)
  await guest.api(privateRoom + '/read', { messageId: secret.id }, 'POST', 404)
  await guest.api(room + '/read', { messageId: secret.id }, 'POST', 404)
  await guest.api(room + '/read', { messageId: row.id }, 'POST', 403, b.id)
  await guest.api(room + '/read', { messageId: row.id }, 'POST', 200, guest.id)
  assert.equal((await guest.api(room)).unreadCount, 0)
  assert.equal((await b.api(room)).unreadCount, 1)
  await guest.api(room + '/messages', { contentMd: '거부' }, 'POST', 403)
  await guest.api(room + '/attachments', undefined, 'POST', 403)
  await b.api(room + '/messages', { contentMd: '다른 세션' }, 'POST', 403, a.id)
  await b.api(room + '/attachments', undefined, 'POST', 403, a.id)
})

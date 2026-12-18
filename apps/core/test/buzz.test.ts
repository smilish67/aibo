import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'buzz-core-'))
  const db = await connect(process.env.WORK_TEST_DATABASE_URL ?? 'sqlite::memory:')
  const app = await createApp(db, [installSecurity, installWork], root)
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
      viewer?: string | Record<string, string>
    ) {
      const res = await app.inject({
        url,
        payload,
        method,
        headers: { cookie, ...(typeof viewer === 'string' ? { 'x-aibo-viewer': viewer } : viewer) }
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
  return { a, b, c, ws, create, channels, account, db, project }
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

test('Buzz B2 · source visibility, exact membership and destination are checked again on forward', async (t) => {
  const { a, b, c, create } = await fixture(t)
  const source = await create('원문', { kind: 'private', memberIds: [b.id] })
  const target = await create('대상')
  const path = target + '/messages'
  const root = await a.api(source + '/messages', { contentMd: '내용' })
  const before = await b.api(source)
  const targetInfo = await b.api(target)
  assert.equal(before.recoveryKey, (await b.api(source)).recoveryKey)
  assert.notEqual(before.recoveryKey, (await a.api(source)).recoveryKey)
  assert.notEqual(before.recoveryKey, targetInfo.recoveryKey)
  assert.notEqual(before.viewerSession, (await a.api(source)).viewerSession)
  const forwardFrom = { channelId: before.id, messageId: root.id, joinedAt: before.joinedAt }
  const payload = { contentMd: '덧붙임', forwardFrom, client_msg_id: randomUUID() }
  await c.api(path, payload, 'POST', 404)
  await b.api(
    path,
    { ...payload, forwardFrom: { ...forwardFrom, channelId: targetInfo.id } },
    'POST',
    404
  )
  await b.api(path, { ...payload, forwardFrom: { ...forwardFrom, joinedAt: null } }, 'POST', 403)
  const membership = source + '/members/' + b.id
  await a.api(membership, undefined, 'DELETE')
  await b.api(path, payload, 'POST', 404)
  await a.api(membership, {}, 'PUT')
  await b.api(path, payload, 'POST', 403)
  const after = await b.api(source)
  assert.notEqual(before.recoveryKey, after.recoveryKey)
  assert.equal((await a.api(path)).length, 0)
  const fresh = { ...payload, forwardFrom: { ...forwardFrom, joinedAt: after.joinedAt } }
  const sent = await b.api(path, fresh)
  assert.equal((await b.api(path, fresh)).id, sent.id)
  await b.api(path, { ...fresh, contentMd: '변경' }, 'POST', 409)
  assert.equal((await c.api(path)).length, 1)
})

test('Buzz B2 · mentions match standalone names in activity and history before paging', async (t) => {
  const { a, b, create, account, ws } = await fixture(t)
  const path = (await create('멘션')) + '/messages'
  const event = ws + '/channel-activity?kind=mentions'
  const valid = await a.api(path, { contentMd: '회의\n@가람, 의견 부탁드립니다.' })
  const another = await a.api(path, { contentMd: '@가람이 아닌 @가람。' })
  await a.api(path, { contentMd: '@가람이 확인' })
  await a.api(path, { contentMd: 'mail@가람.test' })
  assert.deepEqual(
    (await b.api(path + '?mentions=true&limit=1')).map((m: { id: string }) => m.id),
    [another.id]
  )
  assert.deepEqual(
    (await b.api(event)).map((m: { id: string }) => m.id),
    [another.id, valid.id]
  )
  const user = await account('한 [팀]*? (A+)')
  await a.api(ws + '/invites', { userId: user.id })
  const special = await a.api(path, { contentMd: '@한 [팀]*? (A+) 확인' })
  await a.api(path, { contentMd: '@한 팀 (A+) 확인' })
  assert.equal((await user.api(event))[0].id, special.id)
  assert.equal((await user.api(path + '?mentions=true'))[0].id, special.id)
})

test('Buzz links · history, trash, restoration, repeat promotion and private membership', async (t) => {
  const { a, b, c, db, ws, create, project } = await fixture(t)
  const room = await create('검토실', { kind: 'private', memberIds: [b.id] })
  const path = room + '/messages'
  const m = await a.api(path, { contentMd: '이 내용은 이슈에 노출되지 않아야 함' })
  const promote = path + '/' + m.id + '/promote'
  const [one, two] = await Promise.all([a.api(promote, {}), b.api(promote, {})])
  assert.equal(one.id, two.id)
  assert.equal(one.title, '비공개 대화 후속 작업')
  assert.equal(one.descriptionMd, '')
  const origin = ws + '/issues/' + one.id + '/source'
  assert.deepEqual(await b.api(origin), {
    source: { messageId: m.id, channelId: room.split('/').at(-1), name: '검토실', kind: 'private' }
  })
  assert.deepEqual(await c.api(origin), { source: null })
  assert.equal(one.linkedIssue.stateName, '백로그')
  assert.equal((await b.api(path))[0].linkedIssue.issueKey, one.issueKey)
  const links = room + '/issue-links?ids=' + m.id
  const single = ws + '/messages/' + m.id
  await c.api(links, undefined, 'GET', 404)
  await c.api(single, undefined, 'GET', 404)
  await c.api(promote, {}, 'POST', 404)
  await b.api(links, undefined, 'GET', 403, c.id)
  await b.api(promote, {}, 'POST', 403, c.id)
  const states = await a.api(ws + '/projects/' + project.id + '/states')
  const done = states.find((s: { stateGroup: string }) => s.stateGroup === 'completed')
  await a.api(ws + '/issues/' + one.id, { stateId: done.id }, 'PATCH')
  const summary = (await b.api(links))[0]
  assert.deepEqual(summary.linkedIssue, {
    status: 'active',
    issueKey: one.issueKey,
    projectId: project.id,
    stateName: done.name,
    stateColor: done.color
  })
  assert.deepEqual((await b.api(single)).linkedIssue, summary.linkedIssue)
  const trash = randomUUID()
  await db.rows(
    sql`INSERT INTO work_trash(id,project_id,kind,target_id,label,actor_id) VALUES(${trash},${project.id},'issues',${one.id},'검증',${a.id})`
  )
  await db.rows(sql`UPDATE issues SET trash_id=${trash} WHERE id=${one.id}`)
  await b.api(origin, undefined, 'GET', 404)
  assert.deepEqual((await b.api(path))[0].linkedIssue, {
    status: 'trashed',
    issueKey: one.issueKey,
    projectName: project.name
  })
  assert.equal((await b.api(links))[0].linkedIssue.status, 'trashed')
  assert.equal((await b.api(promote, {}, 'POST', 409)).code, 'linked_issue_trashed')
  assert.equal((await db.rows(sql`SELECT id FROM issues WHERE project_id=${project.id}`)).length, 1)
  await db.rows(sql`DELETE FROM work_trash WHERE id=${trash}`)
  assert.equal((await b.api(origin)).source.messageId, m.id)
  assert.equal((await b.api(promote, {})).id, one.id)
  assert.deepEqual((await b.api(single)).linkedIssue, summary.linkedIssue)
  await a.api(room + '/members/' + b.id, undefined, 'DELETE')
  await b.api(links, undefined, 'GET', 404)
  assert.deepEqual(await b.api(origin), { source: null })
  await a.api(path + '/' + m.id, undefined, 'DELETE')
  assert.deepEqual(await a.api(origin), { source: null })
  await b.api(single, undefined, 'GET', 404)
  await b.api(promote, {}, 'POST', 404)
})

test('Buzz links · a channel cannot reveal a foreign, mismatched or archived target through an existing FK', async (t) => {
  const { a, b, ws, create, db, project } = await fixture(t)
  const room = await create('기록')
  const unbound = await create('전체', { projectId: null })
  const msg = await a.api(room + '/messages', { contentMd: '범위' })
  const global = await a.api(unbound + '/messages', { contentMd: '공통' })
  const own = await a.api(ws + '/projects', { name: '별도', keyPrefix: 'OTHER' })
  const other = await a.api(ws + '/projects/' + own.id + '/issues', { title: '타 프로젝트' })
  const foreign =
    '/api/workspaces/' +
    (await b.api('/api/workspaces')).find((w: { id: string }) => !ws.endsWith(w.id)).id
  const elsewhere = await b.api(foreign + '/projects', { name: '외부', keyPrefix: 'X' })
  const secret = await b.api(foreign + '/projects/' + elsewhere.id + '/issues', {
    title: '공유하지 않음'
  })
  const promote = room + '/messages/' + msg.id + '/promote'
  for (const target of [secret, other]) {
    // Deliberately inject a malformed historical reference into the isolated test DB.
    await db.rows(sql`UPDATE messages SET linked_issue_id=${target.id} WHERE id=${msg.id}`)
    const [row] = await a.api(room + '/messages')
    assert.equal(row.linkedIssueId, null)
    assert.deepEqual(row.linkedIssue, { status: 'unavailable' })
    assert.equal((await a.api(ws + '/messages/' + msg.id)).linkedIssueId, null)
    assert.deepEqual(await a.api(room + '/issue-links?ids=' + msg.id), [])
    await a.api(promote, { projectId: project.id }, 'POST', 404)
  }
  const source = await a.api(unbound + '/messages/' + global.id + '/promote', { projectId: own.id })
  assert.equal((await a.api(unbound + '/messages'))[0].linkedIssue.projectId, own.id)
  await a.api(unbound + '/messages/' + global.id + '/promote', { projectId: project.id }, 'POST', 400)
  assert.deepEqual(await a.api(room + '/issue-links?ids=' + global.id), [])
  await db.rows(sql`UPDATE projects SET archived_at=${new Date().toISOString()} WHERE id=${own.id}`)
  const unavailable = await a.api(ws + '/messages/' + global.id)
  assert.equal(unavailable.linkedIssueId, null)
  assert.deepEqual(unavailable.linkedIssue, { status: 'unavailable' })
  await a.api(unbound + '/messages/' + global.id + '/promote', {}, 'POST', 404)
  assert.equal(
    (await db.rows(sql`SELECT id FROM messages WHERE id=${global.id} AND linked_issue_id=${source.id}`))
      .length,
    1
  )
})

test('Buzz · stale login and invitation assertions cannot mutate a message after rejoining', async (t) => {
  const { a, b, create } = await fixture(t)
  const room = await create('리서치', { kind: 'private', memberIds: [b.id] })
  const before = await b.api(room)
  const message = await b.api(room + '/messages', { contentMd: '검토 중' })
  const url = room + '/messages/' + message.id
  const headers = {
    'x-aibo-viewer': b.id,
    'x-aibo-login': before.viewerSession,
    'x-aibo-joined': before.joinedAt
  }
  await b.api(url, { contentMd: '편집' }, 'PATCH', 403, { ...headers, 'x-aibo-login': 'outdated' })
  await b.api(url, { isPinned: true }, 'PATCH', 403, a.id)
  await a.api(room + '/members/' + b.id, undefined, 'DELETE')
  await a.api(room + '/members/' + b.id, {}, 'PUT')
  const current = await b.api(room)
  assert.notEqual(current.joinedAt, before.joinedAt)
  await b.api(url, { contentMd: '편집' }, 'PATCH', 403, headers)
  await b.api(url, { isPinned: true }, 'PATCH', 403, headers)
  await b.api(url + '/reactions', { emoji: '👍' }, 'POST', 403, headers)
  await b.api(url, undefined, 'DELETE', 403, headers)
  await b.api(url + '/restore', {}, 'POST', 403, headers)
  await b.api(room + '/members/' + b.id, { notifyLevel: 'none' }, 'PUT', 403, headers)
  await b.api(room + '/members/' + b.id, undefined, 'DELETE', 403, headers)
  const kept = await b.api(room + '/messages')
  const original = kept.find((r: { id: string }) => r.id === message.id)
  assert.equal(original.contentMd, '검토 중')
  assert.equal(original.isPinned, false)
  const edited = await b.api(url, { contentMd: '확인' }, 'PATCH', 200, {
    ...headers,
    'x-aibo-joined': current.joinedAt
  })
  assert.equal(edited.contentMd, '확인')
})

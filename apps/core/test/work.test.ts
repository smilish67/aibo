import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { ServerEvent, Issue, Message, Channel, StateGroup, type Role } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { fail, type Module } from '../src/contract.ts'
import { installWork } from '../src/work/index.ts'
import { emptyDatabase } from './database.ts'

// Only a loopback test server gets this injectable security double. Each fixture
// owns its workspace and generates fresh identities, including on ephemeral PG.
async function fixture(t: TestContext, browser = false) {
  const db = await emptyDatabase()
  const root = await mkdtemp(join(tmpdir(), 'work-test-'))
  const [w, p, q, alice, bob, carol, guest] = Array.from({ length: 7 }, () => randomUUID())
  const users: string[] = [alice, bob, carol, guest]
  await db.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${w},'테스트',${w})`)
  for (const [index, id] of users.entries()) {
    await db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${id},${id + '@example.test'},${['가람', '나래', '다온', '라온'][index]},'!')`
    )
    await db.rows(
      sql`INSERT INTO workspace_members VALUES(${w},${id},${id === guest ? 'guest' : 'member'})`
    )
  }
  for (const id of [p, q])
    await db.rows(
      sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${id},${w},${id === p ? 'DR' : 'AI'},${id === p ? '디자인' : '개발'})`
    )
  const delegates: string[] = []
  const clients = new Map<WebSocket, string>()
  const security: Module = async (ctx) => {
    ctx.hooks.delegate = async (_a, _p, _prompt, id) => {
      delegates.push(id)
    }
    ctx.security.actor = async (req, workspaceId, write) => {
      const userId = String(req.headers['x-test-user'] ?? alice)
      const user = await db.one<{ name: string; role: Role }>(
        sql`SELECT u.name,m.role FROM users u JOIN workspace_members m ON u.id=m.user_id WHERE m.workspace_id=${workspaceId} AND u.id=${userId}`
      )
      if (!user || workspaceId !== w || (write && user.role === 'guest')) fail(403, 'forbidden')
      return {
        workspaceId,
        role: user.role,
        user: { id: userId, name: user.name, email: 'test@example.test' },
        deviceId: 'test'
      }
    }
    ctx.security.guard = async (_a, d) => {
      if (d.tier === 2 && d.approvalId !== 'approved') fail(409, 'approval_required')
    }
    ctx.security.publish = async (audience, event) => {
      const data = JSON.stringify(ServerEvent.parse(event))
      if (event.type.startsWith('channel:')) assert(audience.channelId)
      for (const [socket, id] of clients) {
        if (audience.workspaceId !== w || (audience.userId && audience.userId !== id)) continue
        if (
          audience.channelId &&
          !(await db.one(
            sql`SELECT 1 FROM channels c WHERE c.id=${audience.channelId} AND (kind='public' OR EXISTS(SELECT 1 FROM channel_members WHERE channel_id=c.id AND user_id=${id}))`
          ))
        )
          continue
        socket.send(data)
      }
    }
    ctx.app.get('/test-events', { websocket: true }, (socket, req) => {
      const id = String(req.headers['x-test-user'] ?? alice)
      if (!users.includes(id)) return socket.close()
      clients.set(socket, id)
      socket.on('close', () => clients.delete(socket))
    })
    if (browser) {
      ctx.app.get('/api/workspaces/:workspaceId/projects', async () => [
        { id: p, name: '디자인' },
        { id: q, name: '개발' }
      ])
      const { serveViews } = await import('../../../packages/work-ui/test/serve.ts')
      await serveViews(ctx.app, { workspaceId: w, userId: alice, currentProjectId: p })
    }
  }
  const app = await createApp(db, [security, installWork], root)
  t.after(async () => {
    for (const socket of clients.keys()) socket.terminate()
    await db.rows(sql`DELETE FROM workspaces WHERE id=${w}`)
    for (const id of users) await db.rows(sql`DELETE FROM users WHERE id=${id}`)
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  async function api(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
    user = alice,
    status = 200
  ) {
    const form = body instanceof FormData
    const response = await fetch(url + '/api/workspaces/' + w + path, {
      method,
      headers: {
        'x-test-user': user,
        ...(form || body === undefined ? {} : { 'content-type': 'application/json' })
      },
      body: form ? body : JSON.stringify(body)
    })
    assert.equal(response.status, status, method + ' ' + path.split('?')[0])
    return response.headers.get('content-type')?.includes('application/json')
      ? response.json()
      : response.arrayBuffer()
  }
  async function listen(user: string) {
    const socket = new WebSocket(url.replace('http:', 'ws:') + '/test-events', {
      headers: { 'x-test-user': user }
    })
    const events: ServerEvent[] = []
    socket.on('message', (data) => events.push(ServerEvent.parse(JSON.parse(data.toString()))))
    await once(socket, 'open')
    return events
  }
  return { api, db, p, q, alice, bob, carol, guest, listen, delegates, url }
}
test('issue sequence, the states of a project, scoped CRUD, filters and HTTP latency', async (t) => {
  const { api, p, q, bob, guest } = await fixture(t)
  const project = '/projects/' + p
  const times: Record<string, number> = {}
  async function timed(name: string, job: () => Promise<any>) {
    const start = performance.now(),
      value = await job()
    times[name] = Number((performance.now() - start).toFixed(2))
    return value
  }
  const [cycle, mod, label] = await Promise.all([
    api(project + '/cycles', { name: '1주차', startDate: '2026-12-01' }),
    api(project + '/modules', { name: '디자인', leadId: bob }),
    api(project + '/labels', { name: '확인', color: '#fefefe' })
  ])
  await api(project + '/cycles/' + cycle.id, { endDate: '2026-11-01' }, 'PATCH', bob, 400)
  await api(project + '/modules/' + mod.id, { description: '기획' }, 'PATCH')
  assert.equal((await api(project + '/modules/' + mod.id)).description, '기획')
  await api(
    '/projects/' + q + '/issues',
    { title: '다른 프로젝트', cycleId: cycle.id },
    'POST',
    bob,
    400
  )
  await api(project + '/issues', { title: '거부' }, 'POST', guest, 403)
  const row = Issue.parse(
    await timed('create', () =>
      api(project + '/issues', {
        title: '검색 겨울',
        cycleId: cycle.id,
        moduleId: mod.id,
        labelIds: [label.id],
        assigneeId: bob
      })
    )
  )
  assert.equal(row.issueKey, 'DR-1')
  const states = await api(project + '/states')
  assert.deepEqual(
    states.map((s: any) => s.stateGroup),
    // What Aibo has done waits there for somebody to look at it.
    StateGroup.options.flatMap((group) => (group === 'started' ? [group, group] : [group]))
  )
  const path = '/issues/' + row.id
  const next = await timed('state', () =>
    api(path, { stateId: states[2].id, priority: 'urgent' }, 'PATCH')
  )
  assert.equal(next.stateId, states[2].id)
  const filtered = await timed('filter', () =>
    api(
      '/issues?stateGroup=started&priority=urgent&assigneeId=' +
        bob +
        '&labelId=' +
        label.id +
        '&moduleId=' +
        mod.id +
        '&cycleId=' +
        cycle.id
    )
  )
  assert.deepEqual(filtered, [next])
  const comment = await timed('comment', () => api(path + '/comments', { bodyMd: '검토 완료' }))
  assert.deepEqual(await api(path + '/comments'), [comment])
  t.diagnostic(
    'Loopback HTTP ' +
      (process.env.TEST_DATABASE_URL ? 'Postgres' : 'SQLite') +
      ' ms ' +
      JSON.stringify(times)
  )
  assert(Object.values(times).every((ms) => ms < 100))
  assert.equal((await api('/search?q=겨울'))[0].id, row.id)
  assert.equal((await api('/issues?stateGroup=completed')).length, 0)
  const rows = await Promise.all(
    Array.from({ length: 20 }, (_, i) => api(project + '/issues', { title: '작업 ' + i }))
  )
  assert.deepEqual(
    rows.map((x) => x.sequenceId).sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, i) => i + 2)
  )
  for (const [kind, id] of [
    ['cycles', cycle.id],
    ['modules', mod.id],
    ['labels', label.id]
  ]) {
    const url = project + '/' + kind + '/' + id
    await api(url, undefined, 'DELETE', guest, 403)
    const removed = await api(url, undefined, 'DELETE', bob)
    assert.equal(removed.id, id)
    assert(removed.trashId)
    await api(url, undefined, 'GET', bob, 404)
  }
  assert.deepEqual((await api(path)).labelIds, [])
  assert.equal((await api(path)).cycleId, null)
  await api(path, undefined, 'DELETE', guest, 403)
  const removed = await api(path, undefined, 'DELETE')
  assert.equal(removed.id, row.id)
  await api(path, undefined, 'GET', bob, 404)
  assert.deepEqual(await api('/search?q=겨울'), [])
  const restore = project + '/trash/' + removed.trashId + '/restore'
  await api(restore, {}, 'POST', guest, 403)
  await api(restore, {})
  assert.equal((await api('/search?q=겨울'))[0].id, row.id)
  assert.deepEqual(await api(path + '/comments'), [comment])
  await api(restore, {}, 'POST', bob, 404)
})
test('real WS delivery, restricted thread, retry, delegate, cursors, files, promotion and search', async (t) => {
  const { api, p, bob, carol, guest, listen, delegates } = await fixture(t)
  const mine = await listen(bob),
    outside = await listen(carol)
  const c = Channel.parse(
    await api('/channels', { projectId: p, name: '비공개', kind: 'private', memberIds: [bob] })
  )
  const path = '/channels/' + c.id,
    messages = path + '/messages'
  const other = await api('/channels', { projectId: p, name: '공개' })
  const pub = '/channels/' + other.id + '/messages'
  const post = { client_msg_id: randomUUID(), contentMd: '@아마데우스 겨울 검토' }
  const [a, b] = await Promise.all([api(messages, post), api(messages, post)])
  const root = Message.parse(a)
  assert.equal(root.id, b.id)
  assert.equal(root.clientMsgId, post.client_msg_id)
  assert.deepEqual(delegates, [root.id])
  await api(messages, { ...post, contentMd: '충돌' }, 'POST', undefined, 409)
  await api(messages, { contentMd: '거부' }, 'POST', guest, 403)
  const form = new FormData()
  form.set('file', new Blob(['data'], { type: 'image/png' }), '테스트.png')
  const file = await api(path + '/attachments', form)
  assert.equal(file.mimeType, 'application/octet-stream')
  const reply = { parentMessageId: root.id, contentMd: '@나래 비밀', attachmentIds: [file.id] }
  await api(messages, reply, 'POST', bob, 400)
  await api(pub, reply, 'POST', undefined, 404)
  await api(pub, { contentMd: '시도', attachmentIds: [file.id] }, 'POST', undefined, 400)
  const child = await api(messages, reply)
  assert.equal(child.attachments[0].filename, '테스트.png')
  const download = path + '/attachments/' + file.id
  assert.equal(Buffer.from(await api(download, undefined, 'GET', bob)).toString(), 'data')
  await api(download, undefined, 'GET', carol, 404)
  await api('/messages/' + child.id, undefined, 'GET', carol, 404)
  await api(messages + '?parentMessageId=' + root.id, undefined, 'GET', carol, 404)
  assert.deepEqual(await api('/search?q=비밀', undefined, 'GET', carol), [])
  assert.equal((await api('/search?q=비밀'))[0].parentMessageId, root.id)
  assert.equal((await api(messages + '?mentions=true', undefined, 'GET', bob))[0].id, child.id)
  assert.equal((await api(messages + '?parentMessageId=' + root.id))[0].id, child.id)
  assert.equal((await api(messages + '/' + root.id + '/reactions', { emoji: '👍' })).reactions.length, 1)
  assert.equal((await api(messages + '/' + root.id + '/reactions', { emoji: '👍' })).reactions.length, 0)
  await api(messages + '/' + child.id, { isPinned: true }, 'PATCH')
  assert.equal((await api(messages + '?pinned=true'))[0].id, child.id)
  const last = await api(messages, { contentMd: '다음' })
  assert.equal((await api(messages + '?limit=1&before_message_id=' + last.id))[0].id, root.id)
  const read = (id: string) => api(path + '/read', { messageId: id }, 'POST', bob)
  assert.equal((await read(child.id)).unreadCount, 1)
  assert.equal((await read(root.id)).lastReadMessageId, child.id)
  assert.equal((await read(last.id)).unreadCount, 0)
  const promote = () => api(messages + '/' + child.id + '/promote', {})
  const [first, second] = await Promise.all([promote(), promote()])
  assert.equal(first.issueKey, 'DR-1')
  assert.equal(first.id, second.id)
  assert(!JSON.stringify(first).includes('비밀'))
  await api(path + '/members/' + bob, undefined, 'DELETE')
  await api(download, undefined, 'GET', bob, 404)
  const late = await api(messages, { contentMd: '권한 회수 후' })
  const signal = await api(pub, { contentMd: '전달 확인' })
  const promoted = await api(pub + '/' + signal.id + '/promote', {})
  assert.equal(promoted.title, signal.contentMd)
  await new Promise((resolve) => setTimeout(resolve, 30))
  const received = (events: ServerEvent[]) =>
    events.flatMap((e) => (e.type === 'channel:message' ? [e.message.id] : []))
  assert.equal(received(mine).filter((id) => id === root.id).length, 1)
  assert(!received(mine).includes(late.id))
  assert.deepEqual(received(outside), [signal.id])
  assert(!JSON.stringify(outside).includes('비밀'))
})
test('DM and group DM cannot be listed, searched or joined by outsiders', async (t) => {
  const { api, p, bob, carol, guest } = await fixture(t)
  for (const kind of ['dm', 'group_dm']) {
    const c = await api('/channels', {
      name: '대화',
      projectId: p,
      kind,
      memberIds: kind === 'dm' ? [bob] : [bob, guest]
    })
    const path = '/channels/' + c.id
    await api(path + '/messages', { contentMd: '가을' })
    await api(path + '/members/' + carol, {}, 'PUT', carol, 404)
    await api(path + '/members/' + carol, {}, 'PUT', undefined, 403)
    await api(path + '/messages', undefined, 'GET', carol, 404)
    assert.deepEqual(await api('/channels', undefined, 'GET', carol), [])
    assert.deepEqual(await api('/search?q=가을', undefined, 'GET', carol), [])
  }
})
test('history boundaries, concurrent read positions, author checks and FTS changes', async (t) => {
  const { api, p, q, bob } = await fixture(t)
  const room = await api('/channels', { name: '일정', topic: '출시', projectId: p })
  const path = '/channels/' + room.id
  const url = path + '/messages'
  assert.equal((await api(path, { name: '일정 관리' }, 'PATCH')).topic, '출시')
  assert.deepEqual(await api('/channels?projectId=' + q), [])
  const first = await api(url, { contentMd: '기록', clientMsgId: 'same' })
  const another = await api(url, { contentMd: '기록', clientMsgId: 'same' }, 'POST', bob)
  assert.notEqual(first.id, another.id)
  const newest = await api(url, { contentMd: '최신' })
  const latest = await api(url + '?limit=2')
  assert.deepEqual(
    latest.map((row: Message) => row.id),
    [another.id, newest.id]
  )
  assert.deepEqual(await api(url + '?before_message_id=' + another.id), [first])
  const reads = [newest.id, first.id].map((messageId) => api(path + '/read', { messageId }, 'POST', bob))
  await Promise.all(reads)
  const channel = (await api('/channels', undefined, 'GET', bob))[0]
  assert.equal(channel.unreadCount, 0)
  assert.equal(channel.lastReadMessageId, newest.id)
  await api(url + '/' + first.id, { contentMd: '변경' }, 'PATCH', bob, 403)
  await api(url + '/' + first.id, undefined, 'DELETE', bob, 403)
  await api(url + '/' + first.id, { contentMd: '변경' }, 'PATCH')
  assert.equal((await api('/search?q=변경'))[0].id, first.id)
  await api(url + '/' + first.id, undefined, 'DELETE')
  assert.deepEqual(await api('/search?q=변경'), [])
  assert.deepEqual(await api('/search?q=%22%20OR%20%2A'), [])
  assert.deepEqual(await api('/search?q=기록&projectId=' + q), [])
  const child = await api(url, { parentMessageId: newest.id, contentMd: '답장' })
  await api(url, { parentMessageId: child.id, contentMd: '중첩' }, 'POST', undefined, 400)
  await api(url + '?before_message_id=' + child.id, undefined, 'GET', undefined, 400)
  await api(url + '/' + newest.id, undefined, 'DELETE', undefined, 409)
})
if (process.env.WORK_BROWSER === '1')
  test('shared React views in headless Chromium', async (t) => {
    const { api, url, p } = await fixture(t, true)
    await api('/channels', { name: '팀 대화', projectId: p })
    const { exercise } = await import('../../../packages/work-ui/test/serve.ts')
    await exercise(url)
  })

test('the search finds a word with its endings, a word half typed and what lies on the board', async (t) => {
  const { api, db, p, alice, bob } = await fixture(t)
  const project = '/projects/' + p
  const issue = (title: string, descriptionMd = '') => api(project + '/issues', { title, descriptionMd })
  const named = await issue('합계에 쉼표가 있으면 금액을 잘못 읽는 문제')
  const card = (id: string, type: string, payload: object, by = alice, personal = 0) =>
    db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by,personal)
      VALUES(${id},${p},${type},${JSON.stringify(payload)},0,0,${by},${personal})`)
  await card('view', 'artifact', { artifactType: 'view', title: '월별 합계 화면 시안', view: 1 })
  await card('memo', 'material', { title: '메모', text: '은주는 달마다 합계를 보고 싶어 한다' })
  await card('hers', 'material', { title: '나만 보는 합계', text: '비밀' }, bob, 1)
  const told = await issue('넣은 영수증 고치기', '합계와 날짜를 손으로 고친다.')
  for (let i = 0; i < 9; i++) await issue('보증 알림 ' + i)
  const found = async (q: string) =>
    ((await api('/search?q=' + encodeURIComponent(q))) as { id: string }[]).map(({ id }) => id)

  const all = await found('합계')
  assert.deepEqual(all.slice(0, 2).sort(), [named.id, 'view'].sort(), 'what is called so comes first')
  assert.deepEqual(all.slice(2).sort(), [told.id, 'memo'].sort())
  assert.deepEqual(await found('합'), all, 'nobody has to finish the word')
  assert.deepEqual(await found('시안 합계'), ['view'])
  assert.deepEqual(await found('영수증,'), [told.id])
  assert.equal((await found('dr-1'))[0], named.id, 'a number is found before those that begin with it')
  assert.deepEqual(await found('"*'), [])
})

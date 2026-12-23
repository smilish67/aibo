import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Message } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../db/connect.ts'
import { postMessage } from '../src/assistant/post-message.ts'
import { digest, nonce } from '../src/security/identity.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

// Exercise the service directly and reopen its results through authenticated
// Buzz APIs. Only the test principal/session is seeded. No planner or provider.
async function setup(t: TestContext) {
  const f = await fixture(t, [installSecurity, installWork])
  const { app, db, actor, base, ctx, p, u } = f
  const session = nonce()
  await db.rows(sql`INSERT INTO auth_sessions(token_hash,user_id,device_id,expires_at)
    VALUES(${digest(session)},${u},${actor.deviceId},${new Date(Date.now() + 3600000).toISOString()})`)
  async function api(
    path: string,
    payload?: Record<string, unknown>,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = payload ? 'POST' : 'GET'
  ) {
    const res = await app.inject({
      method,
      url: base + path,
      headers: { cookie: 'aibo_session=' + session },
      payload
    })
    assert.equal(res.statusCode, 200)
    return res.json()
  }
  const create = async (name: string, extra: Record<string, unknown> = {}) => {
    const { id } = await api('/channels', { name, projectId: p, ...extra })
    return { id, path: '/channels/' + id + '/messages' }
  }
  return {
    ...f,
    api,
    create,
    post: (
      step: string,
      args: Parameters<typeof postMessage>[4],
      input: Parameters<typeof postMessage>[5] = {}
    ) => postMessage(ctx, actor, p, step, args, input)
  }
}

test('one native post across retries, a single channel event, searchable mentions without bot delegation', async (t) => {
  const { ctx, api, create, post, w } = await setup(t)
  const { id, path } = await create('Build')
  const other = await create('Team')
  let delegated = 0,
    notices = 0
  const published: string[] = []
  const publish = ctx.security.publish,
    guard = ctx.security.guard
  ctx.hooks.delegate = async () => {
    delegated++
  }
  ctx.security.guard = async (a, input) => {
    assert.equal(input.tier, 1)
    notices++
    return guard(a, input)
  }
  ctx.security.publish = async (audience, event) => {
    if (event.type === 'channel:message') {
      assert.deepEqual(audience, { workspaceId: w, channelId: id })
      published.push(Message.parse(event.message).id)
    }
    return publish(audience, event)
  }
  const text = '@Owner @aibo 검수본\n내용 확인'
  const send = () =>
    post(
      'once',
      { channel: 'build', text },
      { subject: { kind: 'channel', id: other.id, joinedAt: null } }
    )
  const [first, second] = await Promise.all([send(), send()])
  assert.deepEqual(first, second)
  assert.deepEqual(await send(), first)
  assert.ok(!JSON.stringify(first).includes(text.split('\n')[0]))
  const rows = (await api(path)) as unknown[]
  assert.equal(rows.length, 1)
  const saved = Message.parse(rows[0])
  assert.ok(saved.contentMd === text)
  assert.equal(saved.channelId, id)
  assert.equal(saved.parentMessageId, null)
  assert.equal(saved.authorId, 'aibo')
  assert.equal(saved.authorType, 'aibo')
  assert.equal(first.answer.target?.blockId, saved.id)
  assert.deepEqual(published, [saved.id])
  assert.equal(delegated, 0)
  assert.equal(notices, 1)
  assert.equal((await api('/channels/' + id)).unreadCount, 1)
  assert.equal((await api('/channel-activity?kind=mentions&sender=agents&unread=true'))[0].id, saved.id)
  assert.equal((await api('/search?q=검수본'))[0].id, saved.id)
  await assert.rejects(post('once', { channel: 'Build', text: 'changed' }), {
    code: 'idempotency_conflict'
  })
  await assert.rejects(post('once', { channel: 'Team', text }), { code: 'idempotency_conflict' })
  assert.deepEqual(await api(other.path), [])
})

test('a visible child and recent receipt point to the same thread root, never a broadcast or nested reply', async (t) => {
  const { api, create, post } = await setup(t)
  const { id, path } = await create('Design')
  const root = await api(path, { contentMd: '원문' })
  const child = await api(path, { contentMd: '답글', parentMessageId: root.id })
  const subject = { kind: 'thread' as const, id: child.id, joinedAt: null }
  const send = () => post('reply', { reply: true, channel: 'Design', text: '마감 일정' }, { subject })
  const result = await send()
  assert.deepEqual(await send(), result)
  const last = result.answer.links?.[0]
  assert.ok(last?.kind === 'thread')
  const next = await post('next', { reply: true, text: '후속 계획' }, { last })
  const replies = await api(path + '?parentMessageId=' + root.id)
  assert.equal(replies.length, 3)
  assert.equal(replies[1].id, last.id)
  assert.equal(replies[2].id, next.answer.target?.blockId)
  for (const reply of replies.slice(1)) {
    assert.equal(reply.parentMessageId, root.id)
    assert.equal(reply.channelId, id)
    assert.equal(reply.authorId, 'aibo')
    assert.equal(reply.sharedToChannel, false)
  }
  const main = await api(path)
  assert.equal(main.length, 1)
  assert.equal(main[0].replyCount, 3)
  assert.equal((await api('/search?q=마감'))[0].parentMessageId, root.id)
  await post('new', { text: '새 소식' }, { last: { kind: 'channel', id, label: 'ignored' } })
  assert.equal((await api(path)).length, 2)
})

test('ambiguous, forged, archived, missing and out-of-scope targets never fall back to another channel', async (t) => {
  const { create, post, api, db, w, actor, ctx } = await setup(t)
  const first = await create('Team')
  const second = await create('Ｔｅａｍ')
  const other = await create('Other')
  const common = await create('Common', { projectId: null })
  const q = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${q},${w},'QA','other')`
  )
  const outside = await create('Outside', { projectId: q })
  const subject = { kind: 'channel' as const, id: first.id, joinedAt: null }
  const text = '기록'
  for (const channel of ['Team', 'Tea', first.id, 'Common', 'Outside', 'Missing'])
    assert.equal((await post(randomUUID(), { text, channel }, { subject })).refused, true)
  for (const id of [outside.id, common.id, randomUUID()])
    assert.equal(
      (await post(randomUUID(), { text }, { last: { kind: 'channel', id, label: 'Team' } })).refused,
      true
    )
  assert.equal((await post('none', { text })).refused, true)
  assert.equal((await post('missing', { text, reply: true }, { subject })).refused, true)
  const root = await api(first.path, { contentMd: '첫 글' })
  const thread = { kind: 'thread' as const, id: root.id, joinedAt: null }
  assert.equal(
    (await post('wrong', { text, reply: true, channel: 'Other' }, { subject: thread })).refused,
    true
  )
  await api(first.path + '/' + root.id, undefined, 'DELETE')
  assert.equal((await post('gone', { text, reply: true }, { subject: thread })).refused, true)
  await api('/channels/' + other.id, { archived: true }, 'PATCH')
  assert.equal((await post('old', { text }, { subject: { ...subject, id: other.id } })).refused, true)
  for (const args of [
    { text, channelId: first.id },
    { text, parentMessageId: root.id },
    { text: ' ' },
    { text, channel: ' ' },
    { text, reply: 'false' }
  ])
    await assert.rejects(post('bad', args as never), z.ZodError)
  assert.equal((await post('secret', { text: 'otp: ' + '1'.repeat(6) }, { subject })).refused, true)
  for (const room of [first, second, other, common, outside]) assert.deepEqual(await api(room.path), [])
  assert.ok(!(await postMessage(ctx, actor, '', 'workspace', { channel: 'Common', text }, {})).refused)
  assert.equal((await api(common.path)).length, 1)
})

test('private posts bind the current grant, refuse changed grants on replay and recheck after guard', async (t) => {
  const { db, u, api, create, post, ctx } = await setup(t)
  const { id, path } = await create('Private', { kind: 'private' })
  const { joinedAt } = await api('/channels/' + id)
  const subject = { kind: 'channel' as const, id, joinedAt }
  const text = '채널에만 남길 내용'
  assert.equal(
    (await post('missing', { text }, { subject: { ...subject, joinedAt: null } })).refused,
    true
  )
  const send = () => post('private', { text }, { subject })
  const receipt = await send()
  assert.ok(!receipt.refused && !JSON.stringify(receipt).includes(text))
  assert.deepEqual(await send(), receipt)
  const guard = ctx.security.guard
  ctx.security.guard = async (a, i) => {
    await guard(a, i)
    await db.rows(
      sql`UPDATE channel_members SET joined_at='2030-01-01T00:00:00.000Z' WHERE user_id=${u} AND channel_id=${id}`
    )
  }
  await assert.rejects(post('race', { channel: 'Private', text }), { code: 'channel_changed' })
  ctx.security.guard = guard
  assert.equal((await send()).refused, true)
  assert.equal((await post('old-link', { text }, { last: receipt.answer.links?.[0] })).refused, true)
  assert.equal((await post('stale', { channel: 'Private', text }, { subject })).refused, true)
  await assert.rejects(post('private', { channel: 'Private', text }), { code: 'idempotency_conflict' })
  assert.equal((await api(path)).length, 1)
  await db.rows(sql`DELETE FROM channel_members WHERE user_id=${u} AND channel_id=${id}`)
  const denied = await post('revoked', { channel: 'Private', text })
  assert.equal(denied.refused, true)
  assert.ok(!JSON.stringify(denied).includes(id))
})

test('a replay cannot move to a replacement channel, and a DM is never a channel destination', async (t) => {
  const { db, w, api, create, post } = await setup(t)
  const old = await create('Notes')
  const send = () => post('notes', { channel: 'Notes', text: '하루 기록' })
  assert.ok(!(await send()).refused)
  await api('/channels/' + old.id, { archived: true }, 'PATCH')
  assert.equal((await send()).refused, true)
  const replacement = await create('Notes')
  await assert.rejects(send(), { code: 'idempotency_conflict' })
  assert.deepEqual(await api(replacement.path), [])
  assert.equal((await api(old.path)).length, 1)

  const peer = randomUUID()
  await db.rows(sql`INSERT INTO users(id,email,name,password_hash)
    VALUES(${peer},${peer + '@example.invalid'},'Peer','!')`)
  await db.rows(sql`INSERT INTO workspace_members VALUES(${w},${peer},'member')`)
  const dm = await create('Peer', { kind: 'dm', memberIds: [peer] })
  const { joinedAt } = await api('/channels/' + dm.id)
  const subject = { kind: 'channel' as const, id: dm.id, joinedAt }
  assert.equal((await post('dm', { text: '기록' }, { subject })).refused, true)
  assert.equal((await post('direct', { channel: 'Peer', text: '기록' })).refused, true)
  assert.deepEqual(await api(dm.path), [])
})

test('no delivery if the actor loses write access, session or project before commit', async (t) => {
  const { db, u, p, ctx, actor, create, post, api } = await setup(t)
  const { path } = await create('Gate')
  const send = () => post('gate', { channel: 'Gate', text: '소식' })
  const guard = ctx.security.guard
  ctx.security.guard = async (a, i) => {
    await guard(a, i)
    await db.rows(sql`UPDATE workspace_members SET role='guest' WHERE user_id=${u}`)
  }
  await assert.rejects(send(), { statusCode: 403 })
  ctx.security.guard = guard
  actor.role = 'guest'
  await assert.rejects(send(), { statusCode: 403 })
  actor.role = 'owner'
  await db.rows(sql`UPDATE workspace_members SET role='owner' WHERE user_id=${u}`)
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  await assert.rejects(send(), { statusCode: 404 })
  await db.rows(sql`UPDATE projects SET archived_at=NULL WHERE id=${p}`)
  assert.deepEqual(await api(path), [])
  assert.ok(!(await send()).refused)
  await db.rows(sql`DELETE FROM auth_sessions WHERE user_id=${u}`)
  await assert.rejects(send(), { statusCode: 403 })
})

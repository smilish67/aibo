import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Channel, ServerEvent, type Role } from '@aibo/protocol'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { type Actor, type Context, fail } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'
import { digest, nonce } from '../src/security/identity.ts'
import { installWork } from '../src/work/index.ts'
import {
  ensureAssistantChannel,
  findAssistantChannel,
  listAssistantChannels
} from '../src/work/channel-service.ts'

// Seed disposable sessions. HTTP, membership, tier notices and WS filtering use Core.
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-channels-'))
  const db = await connect(process.env.WORK_TEST_DATABASE_URL ?? 'sqlite::memory:')
  let ctx!: Context
  const app = await createApp(
    db,
    [
      installSecurity,
      installWork,
      async (c) => {
        ctx = c
      }
    ],
    root
  )
  const sockets: WebSocket[] = []
  t.after(async () => {
    for (const socket of sockets) socket.terminate()
    await app.close()
    await rm(root, { recursive: true, force: true })
  })
  const workspaceId = randomUUID(),
    p = randomUUID(),
    q = randomUUID()
  await db.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${workspaceId},'검수',${workspaceId})`)
  await db.rows(sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES
    (${p},${workspaceId},'AA','하나'),(${q},${workspaceId},'BB','둘')`)
  async function account(role: Role) {
    const id = randomUUID(),
      deviceId = randomUUID(),
      session = nonce()
    const user = { id, name: role, email: id + '@example.invalid' }
    await db.rows(
      sql`INSERT INTO users(id,name,email,password_hash) VALUES(${id},${role},${user.email},'!')`
    )
    await db.rows(sql`INSERT INTO workspace_members VALUES(${workspaceId},${id},${role})`)
    await db.rows(sql`INSERT INTO auth_sessions(token_hash,user_id,device_id,expires_at)
      VALUES(${digest(session)},${id},${deviceId},${new Date(Date.now() + 3600000).toISOString()})`)
    const actor: Actor = { workspaceId, user, deviceId, role }
    const cookie = 'aibo_session=' + session
    async function api(
      path = '',
      payload?: Record<string, unknown>,
      status = 200,
      method: 'POST' | 'PATCH' | 'DELETE' | 'GET' = payload ? 'POST' : 'GET'
    ) {
      const result = await app.inject({
        method,
        url: '/api/workspaces/' + workspaceId + '/channels' + path,
        headers: { cookie },
        payload
      })
      assert.equal(result.statusCode, status)
      return result.json()
    }
    return { actor, cookie, api, id }
  }
  const owner = await account('owner'),
    member = await account('member'),
    guest = await account('guest')
  return { ctx, db, app, workspaceId, p, q, owner, member, guest, sockets }
}

test('one private channel per turn, user-only notice and scoped WebSocket invalidation', async (t) => {
  const { app, ctx, db, p, owner, member, sockets, workspaceId } = await fixture(t)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  async function listen(cookie: string) {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/ws?workspaceId=' + workspaceId, {
      origin,
      headers: { cookie }
    })
    sockets.push(socket)
    const events: ServerEvent[] = []
    socket.on('message', (data) => events.push(ServerEvent.parse(JSON.parse(data.toString()))))
    await once(socket, 'message', { signal: AbortSignal.timeout(5000) })
    assert.equal(events.shift()?.type, 'ws:ready')
    return events
  }
  const mine = await listen(owner.cookie),
    peer = await listen(member.cookie)
  const create = () => ensureAssistantChannel(ctx, owner.actor, p, 'turn-123', {})
  const [first, retry] = await Promise.all([create(), create()])
  assert.deepEqual(retry, { channel: first.channel, created: false })
  const { id } = Channel.parse(first.channel)
  z.uuid().parse(id)
  assert(first.created)
  assert.equal(first.channel.kind, 'private')
  assert.equal(first.channel.name, '새 채널')
  assert.deepEqual(await create(), { channel: first.channel, created: false })
  const path = '/' + id
  assert.equal((await owner.api(path)).canWrite, true)
  assert.deepEqual(
    (await owner.api(path + '/members')).map((m: { userId: string }) => m.userId),
    [owner.id]
  )
  assert.deepEqual(await owner.api(path + '/messages'), [])
  assert.deepEqual(await member.api(), [])
  await member.api(path, undefined, 404)
  const shared = await ensureAssistantChannel(ctx, owner.actor, p, 'turn-124', { kind: 'public' })
  assert.equal(shared.channel.name, '새 채널 2')
  // Wait until both sockets have drained every change through the public create.
  for (const socket of sockets) socket.send(JSON.stringify({ type: 'ws:ping' }))
  await t.waitFor(() => {
    assert.equal(mine.at(-1)?.type, 'ws:pong')
    assert.equal(peer.at(-1)?.type, 'ws:pong')
  })
  assert.deepEqual(
    mine.map((e) => e.type),
    ['auth:notice', 'channel:changed', 'auth:notice', 'channel:changed', 'ws:pong']
  )
  assert.deepEqual(peer, [
    { type: 'channel:changed', channelId: shared.channel.id },
    { type: 'ws:pong' }
  ])
  assert.deepEqual(await listAssistantChannels(db, member.actor, p), [shared.channel])
})

test('POST keeps public defaults, participant checks and manual duplicates, ensure matches exact scope and privacy', async (t) => {
  const { ctx, db, p, q, owner, member, guest } = await fixture(t)
  const name = '테스트'
  const manual = await owner.api('', { name, projectId: p, topic: '유지' })
  assert.equal(manual.kind, 'public')
  assert.notEqual((await owner.api('', { name, projectId: p })).id, manual.id)
  await owner.api('', { name, kind: 'dm' }, 400)
  await owner.api('', { name, kind: 'group_dm', memberIds: [member.id] }, 400)
  await owner.api('', { name, isSolo: true, projectId: p }, 400)
  await owner.api('', { name, memberIds: [randomUUID()] }, 400)
  const existing = await ensureAssistantChannel(ctx, member.actor, p, 'read', {
    name: ' 테스트 ',
    kind: 'public',
    topic: '무시'
  })
  assert(!existing.created)
  assert.equal(existing.channel.kind, 'public')
  assert.notEqual(existing.channel.topic, '무시')
  const members = await member.api('/' + existing.channel.id + '/members')
  assert.deepEqual(
    members.map((m: { userId: string }) => m.userId),
    [owner.id]
  )
  const scoped = await Promise.all(
    [p, q, undefined].map((projectId) =>
      ensureAssistantChannel(ctx, member.actor, projectId, randomUUID(), { name, topic: '기록' })
    )
  )
  assert(scoped.every((r) => r.created && r.channel.kind === 'private' && r.channel.topic === '기록'))
  assert.deepEqual(
    scoped.map((r) => r.channel.projectId),
    [p, q, null]
  )
  for (const { channel } of scoped) {
    const projectId = channel.projectId ?? undefined
    assert.deepEqual(
      await ensureAssistantChannel(ctx, member.actor, projectId, randomUUID(), { name }),
      { channel, created: false }
    )
    assert.deepEqual(await findAssistantChannel(db, member.actor, projectId, name, 'private'), channel)
  }
  assert.deepEqual(await listAssistantChannels(db, member.actor), [scoped[2].channel])
  assert.equal((await member.api('?projectId=' + p)).length, 3)
  assert.equal((await guest.api('/' + manual.id)).canWrite, false)
  await guest.api('', { name }, 403)
  await assert.rejects(ensureAssistantChannel(ctx, guest.actor, p, 'guest', { name, kind: 'public' }), {
    statusCode: 403
  })
})

test('assistant excludes inaccessible names, DMs and archives even when choosing a suffix', async (t) => {
  const { ctx, db, p, owner, member, guest } = await fixture(t)
  const name = '새 채널',
    projectId = p
  const hidden = await owner.api('', { name, projectId, kind: 'private' })
  await owner.api('', { name, projectId, kind: 'dm', memberIds: [member.id] })
  await owner.api('', { name, projectId, kind: 'group_dm', memberIds: [member.id, guest.id] })
  const old = await owner.api('', { name, projectId })
  await owner.api('/' + old.id, { archived: true }, 200, 'PATCH')
  assert.equal((await member.api()).length, 3)
  await member.api('/' + hidden.id, undefined, 404)
  assert.deepEqual(await listAssistantChannels(db, member.actor, p), [])
  const created = await ensureAssistantChannel(ctx, member.actor, p, 'new', {})
  assert.equal(created.channel.name, name)
  assert.notEqual(created.channel.id, hidden.id)
  const publicRoom = await ensureAssistantChannel(ctx, member.actor, p, 'new-public', {
    name,
    kind: 'public'
  })
  assert(publicRoom.created)
  assert.notEqual(publicRoom.channel.id, old.id)
  await member.api('/' + created.channel.id, { archived: true }, 200, 'PATCH')
  await assert.rejects(ensureAssistantChannel(ctx, member.actor, p, 'new', {}), { statusCode: 409 })
  assert.deepEqual(await listAssistantChannels(db, member.actor, p), [publicRoom.channel])
  const replacement = await ensureAssistantChannel(ctx, member.actor, p, 'replacement', { name })
  assert(replacement.created)
  await assert.rejects(ensureAssistantChannel(ctx, member.actor, p, 'new', { name }), {
    statusCode: 409
  })
})

test('private name reuse follows a current grant and does not restore a revoked one', async (t) => {
  const { ctx, db, p, owner, member } = await fixture(t)
  const name = '기록'
  const shared = await owner.api('', { name, projectId: p, kind: 'private', memberIds: [member.id] })
  const match = await ensureAssistantChannel(ctx, member.actor, p, 'shared', { name })
  assert.deepEqual(match, { channel: shared, created: false })
  await owner.api('/' + shared.id + '/members/' + member.id, undefined, 200, 'DELETE')
  assert.equal(await findAssistantChannel(db, member.actor, p, name, 'private'), undefined)
  const fresh = await ensureAssistantChannel(ctx, member.actor, p, 'fresh', { name })
  assert(fresh.created)
  assert.notEqual(fresh.channel.id, shared.id)
  await member.api('/' + shared.id, undefined, 404)
  await owner.api('/' + fresh.channel.id, undefined, 404)
})

test('simultaneous retries and independent turns converge under the scope lock', async (t) => {
  const { ctx, db, p, owner, member } = await fixture(t)
  const repeated = await Promise.all(
    Array.from({ length: 6 }, () => ensureAssistantChannel(ctx, owner.actor, p, 'repeat', {}))
  )
  assert.equal(repeated.filter((r) => r.created).length, 1)
  assert.equal(new Set(repeated.map((r) => r.channel.id)).size, 1)
  const separate = await Promise.all(
    Array.from({ length: 4 }, () => ensureAssistantChannel(ctx, owner.actor, p, randomUUID(), {}))
  )
  assert.deepEqual(separate.map((r) => r.channel.name).sort(), [
    '새 채널 2',
    '새 채널 3',
    '새 채널 4',
    '새 채널 5'
  ])
  const named = await Promise.all(
    [owner, member, owner, member].map((u) =>
      ensureAssistantChannel(ctx, u.actor, undefined, randomUUID(), { name: '함께', kind: 'public' })
    )
  )
  assert.equal(named.filter((r) => r.created).length, 1)
  assert.equal(new Set(named.map((r) => r.channel.id)).size, 1)
  assert.equal((await listAssistantChannels(db, owner.actor)).length, 1)
})

test('guard failure, revoked membership and archived projects leave no write, retry succeeds', async (t) => {
  const { ctx, db, p, q, member, workspaceId } = await fixture(t)
  const run = () => ensureAssistantChannel(ctx, member.actor, p, 'retry', { name: '테스트' })
  const guard = ctx.security.guard
  ctx.security.guard = async (a, input) => {
    assert.equal(input.tier, 1)
    assert.equal(input.projectId, p)
    fail(403, 'forbidden')
  }
  await assert.rejects(run(), { statusCode: 403 })
  ctx.security.guard = async (a, input) => {
    await guard(a, input)
    await db.rows(
      sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${workspaceId} AND user_id=${member.id}`
    )
  }
  await assert.rejects(run(), { statusCode: 403 })
  ctx.security.guard = guard
  await assert.rejects(run(), { statusCode: 403 })
  await db.rows(
    sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${workspaceId} AND user_id=${member.id}`
  )
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${q}`)
  for (const project of [q, randomUUID()])
    await assert.rejects(ensureAssistantChannel(ctx, member.actor, project, 'retry', {}), {
      statusCode: 404
    })
  for (const opts of [{ name: ' ' }, { name: '잘못\0됨' }, { kind: 'dm' }, { memberIds: [member.id] }])
    await assert.rejects(
      ensureAssistantChannel(ctx, member.actor, p, 'retry', opts as never),
      z.ZodError
    )
  assert.deepEqual(await listAssistantChannels(db, member.actor, p), [])
  assert((await run()).created)
  await db.rows(
    sql`DELETE FROM workspace_members WHERE workspace_id=${workspaceId} AND user_id=${member.id}`
  )
  await assert.rejects(run(), { statusCode: 403 })
  assert.deepEqual(await listAssistantChannels(db, member.actor, p), [])
})

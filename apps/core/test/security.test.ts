import { calendarRange } from '../../../packages/adapters/src/google/index.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import type { Actor, Context } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { assistant } from '../src/assistant/index.ts'
import { Project, ServerEvent, Workspace } from '@aibo/protocol'

delete process.env.PUBLIC_ORIGIN
for (const key of Object.keys(process.env)) if (key.startsWith('GOOGLE_')) delete process.env[key]

async function fixture(t: TestContext, includeAssistant = false, includeDesk = false) {
  const db = await connect(process.env.TEST_DATABASE_URL ?? 'sqlite::memory:')
  let ctx!: Context
  const app = await createApp(db, [
    installSecurity,
    ...(includeDesk ? [installDesk] : []),
    ...(includeAssistant
      ? [
          assistant({}, async (_actor, request) => {
            assert.equal(
              request.history.length,
              0,
              'Google summaries must stay out of the model history'
            )
            return 'model response'
          })
        ]
      : []),
    async (c) => {
      ctx = c
    }
  ])
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  const sockets = new Set<WebSocket>()
  t.after(async () => {
    for (const ws of sockets) ws.terminate()
    await app.close()
  })
  function request(url: string, cookie = '', method = 'GET', data?: unknown, origin = base) {
    return fetch(base + '/api' + url, {
      method,
      headers: { cookie, origin, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect: 'manual'
    })
  }
  async function api(url: string, cookie = '', method = 'GET', data?: unknown, status = 200) {
    const response = await request(url, cookie, method, data)
    assert.equal(response.status, status, url.split('?')[0])
    return response.json()
  }
  async function account() {
    const login = { email: randomUUID() + '@example.org', password: randomBytes(15).toString('hex') }
    const response = await request('/auth/register', '', 'POST', { name: '테스트', ...login })
    assert.equal(response.status, 200)
    const principal = await response.json()
    const header = response.headers.get('set-cookie')!
    assert(header.includes('HttpOnly; SameSite=Lax'))
    const cookie = header.split(';')[0]
    const spaces = await api('/workspaces', cookie)
    assert.equal(spaces.length, 1)
    const space = Workspace.parse(spaces[0])
    assert.equal(space.role, 'owner')
    const actor: Actor = { ...principal, workspaceId: space.id, role: 'owner' }
    return { actor, cookie, login, path: '/workspaces/' + space.id }
  }
  async function login(credentials: object) {
    const response = await request('/auth/login', '', 'POST', credentials)
    assert.equal(response.status, 200)
    return {
      cookie: response.headers.get('set-cookie')!.split(';')[0],
      principal: await response.json()
    }
  }
  async function socket(cookie: string, workspaceId: string, origin = base) {
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/ws?workspaceId=' + workspaceId, {
      origin,
      headers: { cookie }
    })
    sockets.add(ws)
    const ready = await message(ws)
    assert.equal(ready.type, 'ws:ready')
    return ws
  }
  return { db, ctx, api, account, login, request, socket }
}
async function message(ws: WebSocket) {
  const [raw] = await once(ws, 'message', { signal: AbortSignal.timeout(3000) })
  return ServerEvent.parse(JSON.parse(raw.toString()))
}

test('registration, password validation, device login, origin, authenticated loopback reconnect and logout', async (t) => {
  const f = await fixture(t)
  const a = await f.account()
  const { workspaceId } = a.actor
  const stored = await f.db.one<{ password_hash: string }>(
    sql`SELECT password_hash FROM users WHERE id=${a.actor.user.id}`
  )
  assert(
    stored?.password_hash.startsWith('scrypt-v1$') && !stored.password_hash.includes(a.login.password)
  )
  await f.api('/auth/login', '', 'POST', { ...a.login, password: 'incorrect' }, 401)
  const session = await f.login(a.login)
  assert.notEqual(a.actor.deviceId, session.principal.deviceId)
  assert.deepEqual(await f.api('/auth/me', session.cookie), session.principal)
  assert.equal(
    (await f.request('/auth/logout', session.cookie, 'POST', undefined, 'https://invalid.example'))
      .status,
    403
  )
  await assert.rejects(f.socket('', workspaceId), /401/)
  await assert.rejects(f.socket(session.cookie, workspaceId, 'https://invalid.example'), /403/)
  const first = await f.socket(session.cookie, workspaceId)
  first.close()
  await once(first, 'close')
  const ws = await f.socket(session.cookie, workspaceId)
  ws.send('{"type":"ws:ping"}')
  assert.deepEqual(await message(ws), { type: 'ws:pong' })
  const closed = once(ws, 'close')
  await f.api('/auth/logout', session.cookie, 'POST')
  assert.equal((await closed)[0], 1008)
  await assert.rejects(f.socket(session.cookie, workspaceId), /401/)
  await f.api('/auth/me', a.cookie)
  const other = await f.socket(a.cookie, workspaceId)
  await f.db.rows(sql`UPDATE auth_sessions SET expires_at='2000' WHERE device_id=${a.actor.deviceId}`)
  other.send('{"type":"ws:ping"}')
  assert.equal((await once(other, 'close'))[0], 1008)
  await f.api('/auth/me', a.cookie, 'GET', undefined, 401)
})

test('changing a project prefix renames keys atomically while keeping issue and link IDs stable', async (t) => {
  const f = await fixture(t)
  const { path, cookie, actor } = await f.account()
  const listener = await f.socket(cookie, actor.workspaceId)
  const created = message(listener)
  const p = await f.api(path + '/projects', cookie, 'POST', { name: '제품', keyPrefix: 'AB' })
  assert.deepEqual(await created, { type: 'project:changed', projectId: p.id })
  listener.close()
  await f.api(path + '/projects', cookie, 'POST', { name: '연구', keyPrefix: 'LAB' })
  const issue = randomUUID(),
    state = randomUUID()
  await f.db.rows(sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position)
    VALUES(${state},${p.id},'대기','backlog','#aaa',0)`)
  await f.db.rows(sql`INSERT INTO issues(id,project_id,sequence_id,issue_key,title,state_id,reporter_id)
    VALUES(${issue},${p.id},42,'AB-42','제목',${state},${actor.user.id})`)
  const url = path + '/projects/' + p.id
  const current = () => f.db.one(sql`SELECT issue_key FROM issues WHERE id=${issue}`)
  await f.api(url, cookie, 'PATCH', { keyPrefix: 'LAB' }, 409)
  assert.equal((await current())?.issue_key, 'AB-42')
  const ws = await f.socket(cookie, actor.workspaceId)
  const change = message(ws)
  await f.api(url, cookie, 'PATCH', { keyPrefix: 'ABC' })
  assert.deepEqual(await change, { type: 'project:changed', projectId: p.id })
  assert.equal((await current())?.issue_key, 'ABC-42')
})

test('workspace isolation, guest and owner privileges, late canvas hook and private channel revalidation', async (t) => {
  const f = await fixture(t)
  const a = await f.account(),
    b = await f.account()
  const { workspaceId, user } = a.actor
  const workspace = Workspace.parse(
    await f.api('/workspaces', a.cookie, 'POST', { name: '협업', slug: randomUUID() })
  )
  assert.equal((await f.api('/workspaces/' + workspace.id, a.cookie)).name, '협업')
  await f.api(a.path, b.cookie, 'GET', undefined, 403)
  await assert.rejects(f.socket(b.cookie, workspaceId), /403/)
  await f.api(a.path, a.cookie, 'PATCH', { name: '업무' })
  const project = Project.parse(
    await f.api(a.path + '/projects', a.cookie, 'POST', {
      name: '작업',
      description: '예시',
      keyPrefix: 'DR'
    })
  )
  const detail = '/projects/' + project.id
  await f.api(b.path + detail, b.cookie, 'GET', undefined, 404)
  assert.deepEqual(await f.api(a.path + '/projects', a.cookie), [project])
  const patched = await f.api(a.path + detail, a.cookie, 'PATCH', { name: '수정' })
  assert.equal(patched.description, '예시')
  await f.api(a.path + '/invites', a.cookie, 'POST', { userId: b.actor.user.id, role: 'guest' })
  await f.api(a.path + detail, b.cookie)
  await f.api(a.path + detail, b.cookie, 'PATCH', { name: '실패' }, 403)
  await f.api(a.path, b.cookie, 'PATCH', { name: '실패' }, 403)
  const owner = await f.socket(a.cookie, workspaceId),
    guest = await f.socket(b.cookie, workspaceId)
  const calls: string[] = []
  f.ctx.hooks.canvas = async (actor) => {
    calls.push(actor.user.id)
  }
  const event = { type: 'canvas:ask_amadeus', projectId: project.id, blockIds: [] }
  guest.send(JSON.stringify(event))
  assert.equal((await message(guest)).type, 'ws:error')
  owner.send(JSON.stringify({ ...event, projectId: 'foreign' }))
  assert.equal((await message(owner)).type, 'ws:error')
  owner.send(JSON.stringify({ ...event, extra: true }))
  assert.equal((await message(owner)).type, 'ws:error')
  owner.send(JSON.stringify(event))
  owner.send('{"type":"ws:ping"}')
  assert.equal((await message(owner)).type, 'ws:pong')
  assert.deepEqual(calls, [user.id])
  const channelId = randomUUID()
  await f.db.rows(
    sql`INSERT INTO channels(id,workspace_id,name,kind,created_by) VALUES(${channelId},${workspaceId},'비공개','private',${user.id})`
  )
  await f.db.rows(sql`INSERT INTO channel_members(channel_id,user_id) VALUES (${channelId},${user.id})`)
  const received = message(owner)
  await f.ctx.security.publish({ workspaceId }, { type: 'channel:changed', channelId })
  assert.equal((await received).type, 'channel:changed')
  await f.db.rows(sql`DELETE FROM channel_members WHERE channel_id=${channelId}`)
  await f.ctx.security.publish(
    { workspaceId, channelId },
    { type: 'channel:message', channelId, message: {} }
  )
  for (const ws of [owner, guest]) {
    ws.send('{"type":"ws:ping"}')
    assert.equal((await message(ws)).type, 'ws:pong')
  }
  const closed = once(guest, 'close')
  await f.api(a.path + '/members/' + b.actor.user.id, a.cookie, 'DELETE')
  assert.equal((await closed)[0], 1008)
  await f.api(a.path, b.cookie, 'GET', undefined, 403)
})

test('Tier 0/1, exact pending, rejection, scope and atomic Tier 2 consumption, guarded permanent deletion', async (t) => {
  const f = await fixture(t)
  const a = await f.account(),
    b = await f.account()
  const { workspaceId } = a.actor
  const ws = await f.socket(a.cookie, workspaceId)
  const announcement = message(ws)
  const project = await f.api(a.path + '/projects', a.cookie, 'POST', { name: '작업', keyPrefix: 'DR' })
  assert.deepEqual(await announcement, { type: 'project:changed', projectId: project.id })
  const gate = f.ctx.security.guard
  const input = {
    action: 'fixture.action',
    label: '승인 요청',
    projectId: project.id,
    payload: { nested: { b: 2, a: 1 } },
    tier: 2 as const
  }
  await gate(a.actor, { ...input, tier: 0 })
  const notice = message(ws)
  await gate(a.actor, { ...input, tier: 1 })
  assert.deepEqual(await notice, { type: 'auth:notice', label: input.label })
  for (const [action, feedbackSurface] of [
    ['work.trash', 'issues'],
    ['work.restore', 'issues'],
    ['document.edit', 'document']
  ]) {
    const inline = message(ws)
    await gate(a.actor, { ...input, action, tier: 1 })
    assert.deepEqual(await inline, { type: 'auth:notice', label: input.label, feedbackSurface })
  }
  const queue = a.path + '/approvals'
  assert.deepEqual(await f.api(queue, a.cookie), [])
  const pending = message(ws)
  await assert.rejects(gate(a.actor, input), { statusCode: 409, code: 'approval_required' })
  const event = await pending
  assert(event.type === 'auth:approval_required')
  const { approvalId } = event
  const retry = { ...input, approvalId }
  await assert.rejects(gate(a.actor, retry), {
    statusCode: 409,
    code: 'approval_required',
    extra: { approvalId }
  })
  const list = await f.api(queue, a.cookie)
  assert.equal(list[0].id, approvalId)
  assert(!JSON.stringify(list).includes('nested'))
  const decision = queue + '/' + approvalId
  await f.api(a.path + '/invites', a.cookie, 'POST', { userId: b.actor.user.id })
  await f.api(decision, b.cookie, 'POST', { decision: 'approve' }, 409)
  assert.deepEqual(await f.api(queue, b.cookie), [])
  await f.api(decision, a.cookie, 'POST', { decision: 'approve' })
  await f.api(decision, a.cookie, 'POST', { decision: 'approve' }, 409)
  for (const change of [
    { action: 'other' },
    { label: '수정' },
    { payload: { nested: { a: 1, b: 3 } } },
    { projectId: undefined }
  ])
    await assert.rejects(gate(a.actor, { ...retry, ...change }), { code: 'invalid_approval' })
  await assert.rejects(gate({ ...b.actor, workspaceId }, retry), { code: 'invalid_approval' })
  const race = await Promise.allSettled(
    [1, 2].map(() => gate(a.actor, { ...retry, payload: { nested: { a: 1, b: 2 } } }))
  )
  assert.equal(race.filter((item) => item.status === 'fulfilled').length, 1)
  await assert.rejects(gate(a.actor, retry), { code: 'invalid_approval' })
  await assert.rejects(gate(a.actor, input), { statusCode: 409 })
  const [again] = await f.api(queue, a.cookie)
  await f.api(queue + '/' + again.id, a.cookie, 'POST', { decision: 'reject' })
  await assert.rejects(gate(a.actor, { ...input, approvalId: again.id }), { code: 'invalid_approval' })
  for (const url of [a.path + '/projects/' + project.id, a.path]) {
    await f.api(url, b.cookie, 'DELETE', undefined, 403)
    const { code, approvalId } = await f.api(url, a.cookie, 'DELETE', undefined, 409)
    assert.equal(code, 'approval_required')
    await f.api(queue + '/' + approvalId, a.cookie, 'POST', { decision: 'approve' })
    await f.api(url, a.cookie, 'DELETE', { approvalId })
    await f.api(url, a.cookie, 'GET', undefined, url === a.path ? 403 : 404)
  }
})

async function anchor(f: Awaited<ReturnType<typeof fixture>>, a: Awaited<ReturnType<typeof f.account>>) {
  const { id: projectId } = await f.api(a.path + '/projects', a.cookie, 'POST', {
    name: '테스트',
    keyPrefix: 'DR'
  })
  const anchorId = randomUUID()
  await f.db
    .rows(sql`INSERT INTO session_anchors(id,project_id,user_id,title,goal_prompt,color_accent,status)
    VALUES (${anchorId},${projectId},${a.actor.user.id},'작업','테스트','#abcdef','active')`)
  return { projectId, anchorId, deviceId: a.actor.deviceId, label: '인증 요청' }
}

test('2FA device-only inbox and approval, one-use callback and byte wipe, no persisted plaintext', async (t) => {
  const f = await fixture(t)
  const a = await f.account()
  const other = await f.login(a.login)
  const opts = await anchor(f, a)
  const ws = await f.socket(other.cookie, a.actor.workspaceId)
  const target = await f.socket(a.cookie, a.actor.workspaceId)
  const events: ServerEvent[] = []
  target.on('message', (raw) => events.push(ServerEvent.parse(JSON.parse(raw.toString()))))
  const body = { code: '012345' }
  let bytes: Uint8Array | undefined
  let calls = 0
  const id = await f.ctx.security.challenge(a.actor, {
    ...opts,
    inject: async (data) => {
      bytes = data
      calls++
      assert(Buffer.from(data).equals(Buffer.from(body.code)))
    }
  })
  ws.send('{"type":"ws:ping"}')
  assert.equal((await message(ws)).type, 'ws:pong')
  target.send('{"type":"ws:ping"}')
  while (events.at(-1)?.type !== 'ws:pong') await message(target)
  assert.deepEqual(
    events.map((e) => e.type),
    ['auth:approval_required', 'auth:2fa_required', 'ws:pong']
  )
  const submit = '/auth/2fa/' + id
  const [challenge] = await f.api(a.path + '/challenges', a.cookie)
  assert.equal(challenge.id, id)
  assert(Date.parse(challenge.expiresAt) - Date.now() <= 120_000)
  const approval = a.path + '/approvals/' + challenge.approvalId
  assert.deepEqual(await f.api(a.path + '/challenges', other.cookie), [])
  assert.deepEqual(await f.api(a.path + '/approvals', other.cookie), [])
  await f.api(approval, other.cookie, 'POST', { decision: 'approve' }, 409)
  await f.api(submit, a.cookie, 'POST', body, 409)
  assert.equal(calls, 0)
  await f.api(approval, a.cookie, 'POST', { decision: 'approve' })
  await f.api(submit, other.cookie, 'POST', body, 410)
  await f.api(submit, a.cookie, 'POST', { code: '123' }, 400)
  await f.api(submit, a.cookie, 'POST', { ...body, extra: true }, 400)
  const responses = await Promise.all([1, 2].map(() => f.request(submit, a.cookie, 'POST', body)))
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 410])
  assert.equal(calls, 1)
  assert(bytes?.every((n) => n === 0))
  assert.deepEqual(await f.api(a.path + '/challenges', a.cookie), [])
  const row = await f.db.one(
    sql`SELECT a.payload_json,a.status,c.label FROM auth_challenges c JOIN approvals a ON a.id=c.approval_id WHERE c.id=${id}`
  )
  assert.equal(row?.status, 'consumed')
  assert.deepEqual(Object.keys(JSON.parse(String(row?.payload_json))), ['digest'])
  assert(!JSON.stringify(events).includes('"code":'))
})

test('2FA callback timeout pauses anchor at 120 seconds, rejection and injector errors fail closed', async (t) => {
  const f = await fixture(t)
  const a = await f.account()
  const opts = await anchor(f, a)
  const status = async () =>
    (await f.db.one(sql`SELECT status FROM session_anchors WHERE id=${opts.anchorId}`))?.status
  let calls = 0
  const create = () =>
    f.ctx.security.challenge(a.actor, {
      ...opts,
      inject: async () => {
        calls++
        throw Error('fixture')
      }
    })
  const decision = async (decision: string) => {
    const [approval] = await f.api(a.path + '/approvals', a.cookie)
    await f.api(a.path + '/approvals/' + approval.id, a.cookie, 'POST', { decision })
  }
  const rejected = await create()
  await decision('reject')
  const body = { code: '000000' }
  await f.api('/auth/2fa/' + rejected, a.cookie, 'POST', body, 410)
  const broken = await create()
  await decision('approve')
  assert.deepEqual(await f.api('/auth/2fa/' + broken, a.cookie, 'POST', body, 409), {
    code: 'injection_failed'
  })
  await f.api('/auth/2fa/' + broken, a.cookie, 'POST', body, 410)
  await f.db.rows(sql`UPDATE session_anchors SET status='active' WHERE id=${opts.anchorId}`)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const timeout = await create()
  t.mock.timers.tick(119999)
  assert.equal(await status(), 'active')
  t.mock.timers.tick(1)
  await new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 20 && (await status()) === 'active'; i++)
    await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await status(), 'waiting_2fa')
  t.mock.timers.reset()
  await f.api('/auth/2fa/' + timeout, a.cookie, 'POST', body, 410)
  assert.equal(calls, 1)
})

test('missing Google configuration degrades only Google', async (t) => {
  const f = await fixture(t)
  const a = await f.account()
  assert.deepEqual(await f.api('/google/drive', a.cookie, 'GET', undefined, 503), {
    code: 'google_not_configured'
  })
  assert.deepEqual(await f.api('/google/agenda?period=today', a.cookie, 'GET', undefined, 503), {
    code: 'google_not_configured'
  })
  await f.api('/auth/me', a.cookie)
})

test('local day and Monday week boundaries include all-day events across DST', () => {
  const at = Date.parse('2026-03-08T16:00:00Z')
  assert.deepEqual(calendarRange('today', 'Asia/Seoul', at), {
    timeMin: '2026-03-08T15:00:00.000Z',
    timeMax: '2026-03-09T15:00:00.000Z'
  })
  assert.deepEqual(calendarRange('week', 'Asia/Seoul', at), {
    timeMin: '2026-03-08T15:00:00.000Z',
    timeMax: '2026-03-15T15:00:00.000Z'
  })
  assert.deepEqual(calendarRange('week', 'America/New_York', at), {
    timeMin: '2026-03-02T05:00:00.000Z',
    timeMax: '2026-03-09T04:00:00.000Z'
  })
})

test('Google fixtures verify PKCE, single use state, encrypted credentials, Calendar and Drive, refresh and reauth isolation', async (t) => {
  const fixed = Date.parse('2026-12-16T16:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now: fixed })
  process.env.GOOGLE_CLIENT_ID = 'test-client'
  process.env.GOOGLE_CLIENT_SECRET = randomBytes(32).toString('hex')
  process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1:4310/api/google/callback'
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(() => {
    for (const key of Object.keys(process.env)) if (key.startsWith('GOOGLE_')) delete process.env[key]
  })
  const f = await fixture(t, true)
  const a = await f.account()
  const other = await f.login(a.login)
  const original = globalThis.fetch
  const access = randomUUID(),
    refresh = randomUUID(),
    renewed = randomUUID()
  let pkce = '',
    scope = '',
    exchanges = 0,
    refreshes = 0
  let mode: 'normal' | 'offline' | 'revoked' = 'normal'
  let range: 'today' | 'week' = 'today'
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === '127.0.0.1') return original(input, init)
    assert.equal(init.redirect, 'error')
    if (url.href === 'https://oauth2.googleapis.com/token') {
      assert.equal(init.method, 'POST')
      const body = init.body as URLSearchParams
      if (body.get('grant_type') === 'authorization_code') {
        exchanges++
        assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), pkce)
        return Response.json({ access_token: access, refresh_token: refresh, expires_in: 10, scope })
      }
      assert(body.get('refresh_token') === refresh)
      refreshes++
      if (mode === 'revoked') return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: renewed, expires_in: 3600 })
    }
    assert.equal(url.origin, 'https://www.googleapis.com')
    assert(new Headers(init.headers).get('Authorization') === 'Bearer ' + renewed)
    if (mode === 'offline') return new Response(null, { status: 503 })
    if (mode === 'revoked') return new Response(null, { status: 401 })
    if (url.pathname === '/calendar/v3/calendars/primary/events') {
      const window = calendarRange(range, 'Asia/Seoul', fixed)
      assert.equal(url.searchParams.get('timeMin'), window.timeMin)
      assert.equal(url.searchParams.get('timeMax'), window.timeMax)
      assert.equal(url.searchParams.get('singleEvents'), 'true')
      return Response.json(
        url.searchParams.has('pageToken')
          ? { items: [{ id: 'day', start: { date: '2026-12-17' }, end: { date: '2026-12-18' } }] }
          : {
              items: [
                {
                  id: 'item',
                  summary: '일정',
                  start: { dateTime: '2026-12-17T10:00:00+09:00' },
                  end: { dateTime: '2026-12-17T11:00:00+09:00' },
                  htmlLink: 'https://calendar.google.com/event'
                }
              ],
              nextPageToken: 'page2'
            }
      )
    }
    assert.equal(url.pathname, '/drive/v3/files')
    assert.equal(url.searchParams.get('orderBy'), 'modifiedTime desc')
    return Response.json({
      files: [{ id: 'doc', name: '문서', webViewLink: 'https://docs.google.com/doc' }]
    })
  })
  const start = await f.request('/google/start', a.cookie)
  assert.equal(start.status, 302)
  const auth = new URL(start.headers.get('location')!)
  assert.equal(auth.origin, 'https://accounts.google.com')
  const params = auth.searchParams
  assert.equal(params.get('code_challenge_method'), 'S256')
  pkce = params.get('code_challenge')!
  scope = params.get('scope')!
  assert(scope.endsWith('drive.metadata.readonly') && scope.includes('calendar.events.readonly'))
  const state = params.get('state')!
  const callback = '/google/callback?code=fixture&state=' + state
  await f.api(callback, other.cookie, 'GET', undefined, 400)
  await f.api('/google/callback?code=fixture&state=' + 'x'.repeat(43), a.cookie, 'GET', undefined, 400)
  assert.equal(exchanges, 0)
  const response = await f.request(callback, a.cookie)
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), '/')
  await f.api(callback, a.cookie, 'GET', undefined, 400)
  assert.equal(exchanges, 1)
  for (range of ['today', 'week'] as const) {
    const events = await f.api('/google/calendar?range=' + range, a.cookie)
    assert.equal(events.length, 2)
    assert.equal(events[0].title, '일정')
    assert.equal(events[0].start, '2026-12-17T01:00:00.000Z')
    assert.equal(events[1].start, '2026-12-17')
  }
  assert.deepEqual(await f.api('/google/drive', a.cookie), [
    { id: 'doc', name: '문서', url: 'https://docs.google.com/doc' }
  ])
  const project = await f.api(a.path + '/projects', a.cookie, 'POST', { name: '검토', keyPrefix: 'DR' })
  const ask = async (prompt: string) =>
    (
      await f.api(a.path + '/projects/' + project.id + '/instructions', a.cookie, 'POST', {
        projectId: project.id,
        id: randomUUID(),
        prompt
      })
    ).text
  const personalLog: string[] = []
  f.ctx.hooks.transcript = async (_actor, _session, event) => {
    if (event.role === 'assistant') personalLog.push(String(event.text))
  }
  range = 'today'
  assert.match(await ask('오늘 회의 일정 알려 줘'), /오전 10:00 · 일정\n종일/)
  range = 'week'
  assert.match(await ask('이번 주 일정'), /이번 주 일정은 2건/)
  assert.match(await ask('다음 일정이 언제야?'), /오전 10:00/)
  assert.match(await ask('최근 Drive 문서 보여줘'), /1\. 문서/)
  assert.match(await ask('회의 일정 바꿔줘'), /읽기 전용/)
  assert.ok(personalLog.length >= 4)
  assert.doesNotMatch(personalLog.join(' '), /오전 10:00|종일|1\. 문서|docs\.google/)

  assert.equal(await ask('안녕'), 'model response')
  assert.equal(refreshes, 1)
  const row = await f.db.one<{ token_ciphertext: string }>(
    sql`SELECT token_ciphertext FROM google_connections WHERE user_id=${a.actor.user.id}`
  )
  assert(row && ![access, renewed, refresh].some((raw) => row.token_ciphertext.includes(raw)))
  mode = 'offline'
  await f.api('/google/drive', a.cookie, 'GET', undefined, 503)
  assert.match(await ask('최근 문서 보여 줘'), /연결할 수 없어요/)
  mode = 'revoked'
  const ws = await f.socket(a.cookie, a.actor.workspaceId)
  const notice = message(ws)
  assert.deepEqual(await f.api('/google/drive', a.cookie, 'GET', undefined, 409), {
    code: 'google_reauth'
  })
  assert.equal((await notice).type, 'google:reauth')
  assert.match(await ask('다음 회의 알려 줘'), /다시 연결/)
  await f.api(a.path, a.cookie)
  await f.db.rows(
    sql`UPDATE google_connections SET token_ciphertext='invalid' WHERE user_id=${a.actor.user.id}`
  )
  await f.api('/google/calendar', a.cookie, 'GET', undefined, 409)
})

test('configured HTTPS cookie and CSRF checks reject missing browser origins and foreign sites', async (t) => {
  const origin = 'https://aibo.example.org'
  process.env.PUBLIC_ORIGIN = origin
  t.after(() => {
    delete process.env.PUBLIC_ORIGIN
  })
  const app = await createApp(await connect('sqlite::memory:'), [installSecurity])
  t.after(() => app.close())
  const registration = await app.inject({
    url: '/api/auth/register',
    method: 'POST',
    headers: { origin },
    payload: { name: '사용자', email: 'user@example.org', password: randomUUID() }
  })
  assert.equal(registration.statusCode, 200)
  const cookie = String(registration.headers['set-cookie'])
  assert(cookie.includes('; Secure'))
  for (const headers of [
    { origin: 'null' },
    { origin, 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-mode': 'cors' },
    { referer: 'https://aibo.example.org.evil.test/' }
  ]) {
    const result = await app.inject({
      url: '/api/auth/logout',
      method: 'POST',
      headers: { ...headers, cookie: cookie.split(';')[0] }
    })
    assert.equal(result.statusCode, 403)
  }
  const valid = await app.inject({ url: '/api/auth/me', headers: { cookie: cookie.split(';')[0] } })
  assert.equal(valid.statusCode, 200)
})

test('workspace members share project notes but never receive another person’s anchor over HTTP or WS', async (t) => {
  const f = await fixture(t, true, true)
  const a = await f.account(),
    b = await f.account()
  const p = Project.parse(await f.api(a.path + '/projects', a.cookie, 'POST', { name: '자료 정리' }))
  await f.api(a.path + '/invites', a.cookie, 'POST', { userId: b.actor.user.id, role: 'member' })
  const root = a.path + '/projects/' + p.id
  const area = await f.api(root + '/areas', a.cookie, 'POST', { name: '외부 검토' })
  const owner = await f.socket(a.cookie, a.actor.workspaceId)
  const other = await f.socket(b.cookie, a.actor.workspaceId)
  const own: ServerEvent[] = [],
    peer: ServerEvent[] = []
  owner.on('message', (data) => own.push(ServerEvent.parse(JSON.parse(data.toString()))))
  other.on('message', (data) => peer.push(ServerEvent.parse(JSON.parse(data.toString()))))
  for (const areaId of ['main', area.id]) {
    const suffix = areaId === 'main' ? '' : '?area=' + areaId
    const result = await f.api(root + '/instructions' + suffix, a.cookie, 'POST', {
      id: randomUUID(),
      projectId: p.id,
      prompt: '개인 검토 작업을 시작해 줘'
    })
    assert.ok(result.anchorId)
    const card = (await f.api(root + '/board' + suffix, a.cookie)).find(
      (c: { id: string }) => c.id === result.anchorId
    )
    assert.equal(card.cardType, 'anchor')
    const target = root + '/board/' + card.id
    const moved = await f.api(target + suffix, a.cookie, 'PUT', { ...card, x: 107 })
    await f.api(target, b.cookie, 'PUT', { ...moved, x: 41 }, 404)
    if (suffix) {
      await f.api(target, a.cookie, 'PUT', { ...moved, x: 41 }, 404)
      await f.api(root + '/board' + suffix, b.cookie, 'GET', undefined, 404)
      await f.api(target + suffix, b.cookie, 'PUT', { ...moved, x: 41 }, 404)
    }
  }
  assert.deepEqual(await f.api(root + '/board', b.cookie), [])
  const note = await f.api(root + '/board', a.cookie, 'POST', {
    cardType: 'material',
    payload: { title: '함께 보기' }
  })
  for (const ws of [owner, other]) {
    await new Promise<void>((resolve, reject) => {
      const end = setTimeout(() => reject(Error('missing WS barrier')), 3000)
      ws.on('message', (data) => {
        if (JSON.parse(data.toString()).type === 'ws:pong') {
          clearTimeout(end)
          resolve()
        }
      })
      ws.send(JSON.stringify({ type: 'ws:ping' }))
    })
  }
  const inserted = own.filter((e) => e.type === 'aibo:insert_card' && e.cardType === 'anchor')
  assert.deepEqual(
    inserted.map((e) => ('areaId' in e ? e.areaId : null)),
    ['main', area.id]
  )
  assert.deepEqual(
    own.filter((e) => e.type === 'aibo:spotlight').map((e) => e.areaId),
    ['main', area.id]
  )
  // The member receives generic notices for their own attempted writes.
  const cards = peer.filter((e) => e.type !== 'ws:pong' && e.type !== 'auth:notice')
  assert.deepEqual(
    cards.map((e) => e.type),
    ['aibo:insert_card']
  )
  assert.equal(cards[0].type === 'aibo:insert_card' && cards[0].payload.blockId, note.id)
  for (const card of inserted) {
    assert(card.type === 'aibo:insert_card')
    assert(!JSON.stringify(peer).includes(String(card.payload.blockId)))
  }
  assert(!JSON.stringify(peer).includes('개인 검토'))
  assert.deepEqual(
    (await f.api(root + '/board', b.cookie)).map((c: { id: string }) => c.id),
    [note.id]
  )
})

test('Google browser handoff returns to the inbox without leaking or replaying the callback', async (t) => {
  const { f, a, google } = await agendaFixture(t, '2026-03-07T20:00:00Z', 'Asia/Seoul')
  const visit = (suffix: string, cookie = '') =>
    f.ctx.app.inject({ url: '/api/google/' + suffix, headers: { cookie, accept: 'text/html' } })
  for (const suffix of ['start?next=https://invalid.example', 'callback?code=private']) {
    const response = await visit(suffix)
    assert.equal(response.statusCode, 302)
    assert.equal(response.headers.location, '/#google-inbox')
    assert.equal(response.headers['referrer-policy'], 'no-referrer')
    assert.equal(response.headers['cache-control'], 'no-store')
  }
  await f.api('/google/start', '', 'GET', undefined, 401)
  const start = await visit('start', a.cookie)
  const state = new URL(start.headers.location as string).searchParams.get('state')!
  const callback = 'callback?code=private&state=' + state
  const other = await f.login(a.login)
  const mismatched = await visit(callback, other.cookie)
  assert.equal(mismatched.statusCode, 400)
  assert.match(mismatched.body, /href="\/api\/google\/start"/)
  assert.ok(!mismatched.body.includes(state) && !mismatched.body.includes('private'))
  const result = await visit(callback, a.cookie)
  assert.equal(result.statusCode, 302)
  assert.equal(result.headers.location, '/#google-inbox')
  assert.equal((await visit(callback, a.cookie)).statusCode, 400)
  const invalid = await visit('callback?state=private', a.cookie)
  assert.equal(invalid.statusCode, 400)
  assert.match(invalid.body, /다시 연결/)
  assert.equal(google.exchanges, 2)

  // The original entry surface is bound to the authorization attempt.
  // A callback parameter cannot send a user anywhere else.
  const mobile = 'start?from=mobile'
  const mobileReturn = '/mobile/#google-briefing'
  assert.equal((await visit(mobile)).headers.location, mobileReturn)
  for (const outcome of ['error=access_denied', 'code=private']) {
    const request = await visit(mobile, a.cookie)
    const key = new URL(request.headers.location as string).searchParams.get('state')!
    const response = await visit(
      'callback?' + outcome + '&state=' + key + '&from=desktop&next=https://invalid.example',
      a.cookie
    )
    if (outcome.startsWith('error')) {
      assert.equal(response.statusCode, 409)
      assert.match(response.body, /href="\/api\/google\/start\?from=mobile"/)
      assert.ok(response.body.includes(mobileReturn))
      assert.ok(!response.body.includes(key) && !response.body.includes('invalid.example'))
    } else assert.equal(response.headers.location, mobileReturn)
  }
  assert.equal(google.exchanges, 3)
})

async function agendaFixture(t: TestContext, at: string, timeZone: string) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(at) })
  const env = process.env
  process.env = {
    ...env,
    GOOGLE_CLIENT_ID: 'test-calendar',
    GOOGLE_CLIENT_SECRET: randomUUID(),
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4310/api/google/callback',
    AIBO_TIMEZONE: timeZone
  }
  t.after(() => {
    process.env = env
  })
  const f = await fixture(t, true)
  const a = await f.account()
  const p = await f.api(a.path + '/projects', a.cookie, 'POST', { name: '일정 확인', keyPrefix: 'AG' })
  const path = a.path + '/projects/' + p.id + '/instructions'
  const ask = (prompt: string, cookie = a.cookie, status = 200) =>
    f.api(path, cookie, 'POST', { projectId: p.id, id: randomUUID(), prompt }, status)
  const original = globalThis.fetch
  const calls: URLSearchParams[] = []
  const google = {
    exchanges: 0,
    events: (_params: URLSearchParams): Response | Promise<Response> => Response.json({ items: [] })
  }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (url.hostname === '127.0.0.1') return original(input, init)
    assert.equal(init.redirect, 'error')
    if (url.href === 'https://oauth2.googleapis.com/token') {
      google.exchanges++
      return Response.json({ access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600 })
    }
    assert.equal(
      url.origin + url.pathname,
      'https://www.googleapis.com/calendar/v3/calendars/primary/events'
    )
    assert.equal(init.method ?? 'GET', 'GET')
    assert.equal(url.searchParams.get('timeZone'), timeZone)
    assert.equal(url.searchParams.get('orderBy'), 'startTime')
    calls.push(url.searchParams)
    return google.events(url.searchParams)
  })
  assert.match((await ask('내일 일정')).text, /다시 연결/)
  const start = await f.request('/google/start', a.cookie)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')
  const callback = await f.request('/google/callback?code=fixture&state=' + state, a.cookie)
  assert.equal(callback.status, 302)
  return { ask, google, calls, f, a }
}

test('Hosted agenda uses local windows, completes pagination and isolates sessions and relinks', async (t) => {
  const { ask, google, calls, f, a } = await agendaFixture(t, '2026-03-07T20:00:00Z', 'America/New_York')
  const path = '/google/agenda?period='
  const tomorrow = path + 'tomorrow'
  await f.api(tomorrow, '', 'GET', undefined, 401)
  await f.api(path + 'month', a.cookie, 'GET', undefined, 400)
  await f.api(tomorrow + '&at=0', a.cookie, 'GET', undefined, 400)
  const peer = await f.account()
  await f.api(tomorrow, peer.cookie, 'GET', undefined, 409)
  for (const url of [tomorrow, '/google/drive', '/google/calendar?range=today']) {
    const stale = await f.ctx.app.inject({
      method: 'GET',
      url: '/api' + url,
      headers: { cookie: a.cookie, 'x-aibo-device': peer.actor.deviceId }
    })
    assert.equal(stale.statusCode, 401)
  }
  assert.equal(calls.length, 0)
  for (const [period, start, end] of [
    ['today', '2026-03-07', '2026-03-08'],
    ['tomorrow', '2026-03-08', '2026-03-09'],
    ['week', '2026-03-02', '2026-03-09'],
    ['nextWeek', '2026-03-09', '2026-03-16']
  ]) {
    assert.deepEqual(await f.api(path + period, a.cookie), {
      timeZone: 'America/New_York',
      from: start,
      until: end,
      items: []
    })
  }
  const holiday = {
    id: 'day',
    summary: '휴가',
    start: { date: '2026-03-07' },
    end: { date: '2026-03-09' },
    htmlLink: 'https://calendar.google.com.example.invalid/'
  }
  const meeting = {
    id: 'event',
    summary: '회의',
    htmlLink: 'https://calendar.google.com/event',
    start: { dateTime: '2026-03-08T01:45:00-05:00' },
    end: { dateTime: '2026-03-08T03:15:00-04:00' }
  }
  google.events = (q) =>
    q.has('pageToken')
      ? Response.json({ items: [meeting] })
      : Response.json({
          items: [
            holiday,
            { ...holiday, end: { date: '2026-03-08' } },
            { ...meeting, status: 'cancelled' },
            {
              ...meeting,
              start: { dateTime: '2026-03-09T04:00:00Z' },
              end: { dateTime: '2026-03-09T05:00:00Z' }
            }
          ],
          nextPageToken: 'more'
        })
  const result = await f.api(tomorrow, a.cookie)
  assert.deepEqual(result.items, [
    { id: 'day', title: '휴가', start: '2026-03-07', end: '2026-03-09' },
    {
      id: 'event',
      title: '회의',
      start: '2026-03-08T06:45:00.000Z',
      end: '2026-03-08T07:15:00.000Z',
      url: meeting.htmlLink
    }
  ])
  assert.equal(calls.at(-1)?.get('pageToken'), 'more')
  assert.equal(calls.at(-1)?.get('timeMin'), '2026-03-08T05:00:00.000Z')
  assert.equal(calls.at(-1)?.get('timeMax'), '2026-03-09T04:00:00.000Z')

  // A valid new OAuth grant can finish while the old calendar request is in flight.
  let begin!: () => void
  let release!: (response: Response) => void
  const started = new Promise<void>((resolve) => {
    begin = resolve
  })
  const paused = new Promise<Response>((resolve) => {
    release = resolve
  })
  let requests = 0
  google.events = () => {
    if (++requests === 2) begin()
    return paused.then((response) => response.clone())
  }
  const pending = f.request(tomorrow, a.cookie)
  const spoken = ask('내일 일정')
  await started
  const start = await f.request('/google/start', a.cookie)
  const state = new URL(start.headers.get('location')!).searchParams.get('state')
  const linked = await f.request('/google/callback?code=fixture&state=' + state, a.cookie)
  release(Response.json({ items: [holiday] }))
  assert.equal(linked.status, 302)
  const late = await pending
  assert.equal(late.status, 503)
  assert.deepEqual(await late.json(), { code: 'google_unavailable' })
  const staleAnswer = await spoken
  assert.doesNotMatch(staleAnswer.text, /휴가/)
  assert.match(staleAnswer.text, /잠시 뒤 다시/)
  google.events = () => Response.json({ items: [meeting] })
  assert.deepEqual((await f.api(tomorrow, a.cookie)).items, [result.items[1]])
})

test('Sunday night: tomorrow, next week and the next start cross a local year boundary', async (t) => {
  const { ask, google, calls, f, a } = await agendaFixture(t, '2023-12-31T14:59:00Z', 'Asia/Seoul')
  const monday = '2023-12-31T15:00:00.000Z'
  const holiday = {
    id: 'm',
    summary: '휴무',
    start: { date: '2024-01-01' },
    end: { date: '2024-01-02' }
  }
  const sunday = {
    id: 's',
    summary: '이미 시작',
    start: { date: '2023-12-31' },
    end: { date: '2024-01-01' }
  }
  google.events = (params) =>
    Response.json({
      items:
        params.get('timeMin') === monday
          ? [
              sunday,
              holiday,
              { ...holiday, id: 'late', start: { date: '2024-01-08' }, end: { date: '2024-01-09' } }
            ]
          : [
              sunday,
              {
                id: 'ongoing',
                summary: '진행 중',
                start: { dateTime: '2023-12-31T14:30:00Z' },
                end: { dateTime: '2023-12-31T15:30:00Z' }
              }
            ]
    })
  const tomorrow = await ask('내일 약속 있어?')
  assert.match(tomorrow.text, /내일 일정은 1건.*01\/01\(월\)\n종일 · 휴무/)
  assert.equal(tomorrow.links, undefined)
  assert.match((await ask('다음주 회의 일정')).text, /다음 주 일정은 1건.*01\/07\(일\)/)
  const next = await ask('다음 일정이 언제야?')
  assert.match(next.text, /01\/01\(월\) 종일 · 휴무/)
  assert.doesNotMatch(next.text, /이미 시작|진행 중/)
  assert.deepEqual(
    calls.map((q) => [q.get('timeMin'), q.get('timeMax')]),
    [
      [monday, '2024-01-01T15:00:00.000Z'],
      [monday, '2024-01-07T15:00:00.000Z'],
      ['2023-12-24T15:00:00.000Z', monday],
      [monday, '2024-01-07T15:00:00.000Z']
    ]
  )
  assert.match((await ask('오늘 다음 일정')).text, /오늘.*없어요/)
  assert.equal(calls.length, 5)
  const today = await ask('오늘 일정')
  assert.equal(today.links[0].section, 'inbox')
  assert.equal(today.links[0].kind, 'section')
  assert(!today.reveal)
  // A retry after local midnight must keep the original question's date.
  const before = calls.length
  google.events = () => {
    if (calls.length === before + 1) {
      t.mock.timers.setTime(Date.parse('2023-12-31T15:00:01Z'))
      return new Response(null, { status: 401 })
    }
    return Response.json({ items: [holiday] })
  }
  assert.match((await ask('calendar tomorrow')).text, /종일 · 휴무/)
  assert.deepEqual(
    calls.slice(before).map((q) => q.get('timeMin')),
    [monday, monday]
  )
  assert.equal(google.exchanges, 2)
  await f.api('/google/calendar?range=tomorrow', a.cookie, 'GET', undefined, 400)
  assert.equal((await ask('안녕')).text, 'model response')
})

test('Agenda details refetch every page, bound the reply and recover from denial without stale titles', async (t) => {
  const { ask, google, calls, f } = await agendaFixture(t, '2026-03-07T20:00:00Z', 'America/New_York')
  const entries = Array.from({ length: 11 }, (_, i) => ({
    id: String(i),
    summary: '검토 ' + (i + 1),
    start: { dateTime: new Date(Date.parse('2026-03-08T07:00:00Z') + i * 3600000).toISOString() },
    end: { dateTime: new Date(Date.parse('2026-03-08T07:30:00Z') + i * 3600000).toISOString() }
  }))
  const good = (params: URLSearchParams) =>
    Response.json(
      params.has('pageToken')
        ? { items: entries.slice(1) }
        : {
            items: [{ id: 'missing' }, { ...entries[0], status: 'cancelled' }, entries[0]],
            nextPageToken: 'more'
          }
    )
  google.events = good
  const brief = await ask('내일 일정')
  assert.match(brief.text, /11건.*03\/08\(일\).*오전 3:00 · 검토 1.*내일 일정 전체/s)
  assert.doesNotMatch(brief.text, /검토 3/)
  assert.equal(calls[0].get('timeMin'), '2026-03-08T05:00:00.000Z')
  assert.equal(calls[0].get('timeMax'), '2026-03-09T04:00:00.000Z')
  assert.equal(calls[1].get('pageToken'), 'more')
  const peer = await f.account()
  await ask('내일 일정 전체', peer.cookie, 403)
  assert.match((await ask('내일 일정 추가해 줘')).text, /읽기 전용/)
  assert.match((await ask('지난주 일정')).text, /오늘, 내일/)
  assert.equal(calls.length, 2)
  google.events = () => new Response(null, { status: 401 })
  assert.match((await ask('내일 일정 전체')).text, /다시 연결/)
  assert.equal(google.exchanges, 2)
  google.events = (p) => (p.has('pageToken') ? new Response(null, { status: 503 }) : good(p))
  const failed = await ask('내일 일정 전체')
  assert.match(failed.text, /잠시 뒤/)
  assert.doesNotMatch(failed.text, /검토/)
  entries[0].summary = '변경된 시간표'
  google.events = good
  const detail = await ask('내일 일정 전체')
  assert.match(detail.text, /오전 3:00 ~ 오전 3:30 · 변경된 시간표.*검토 10.*내일 일정 11번부터/s)
  assert.match((await ask('내일 일정 11번부터')).text, /11\. .*검토 11/)
  google.events = () => Response.json({})
  assert.match((await ask('다음 일정')).text, /다음 주 일요일까지.*없어요/)
  assert.equal((await ask('안녕')).text, 'model response')
})

test('Next week includes the 25-hour Sunday and distinguishes the repeated local hour', async (t) => {
  const { ask, calls, google } = await agendaFixture(t, '2026-10-25T20:00:00Z', 'America/New_York')
  google.events = () =>
    Response.json({
      items: [
        { id: 'span', start: { date: '2026-10-25' }, end: { date: '2026-10-27' } },
        {
          id: 'first',
          summary: '첫째',
          start: { dateTime: '2026-11-01T01:30:00-04:00' },
          end: { dateTime: '2026-11-01T01:45:00-04:00' }
        },
        {
          id: 'second',
          summary: '둘째',
          start: { dateTime: '2026-11-01T01:30:00-05:00' },
          end: { dateTime: '2026-11-01T01:45:00-05:00' }
        }
      ]
    })
  const answer = await ask('다음 주 일정 자세히')
  assert.match(answer.text, /10\/25\(일\) ~ 10\/26\(월\) 종일 · 제목 없음/)
  assert.equal(calls[0].get('timeMin'), '2026-10-26T04:00:00.000Z')
  assert.equal(calls[0].get('timeMax'), '2026-11-02T05:00:00.000Z')
  t.mock.timers.setTime(Date.parse('2026-11-01T05:50:00Z'))
  const next = await ask('다음 회의')
  assert.match(next.text, /11\/01\(일\) 오전 1:30 · 둘째/)
  assert.doesNotMatch(next.text, /첫째/)
})

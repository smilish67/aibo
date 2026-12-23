import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { BoardCard, ServerEvent } from '@aibo/protocol'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Planner } from '../src/assistant/brain-tools.ts'
import type { Decision } from '../src/assistant/toolkit.ts'
import { installDesk } from '../src/desk/index.ts'
import { installSecurity } from '../src/security/index.ts'

const ref = { refType: 'drive', refId: 'old_1-Ab' }
const legacy = {
  ...ref,
  title: 'legacy',
  status: 'yesterday',
  url: 'https://invalid.example/',
  text: 'secret'
}

async function fixture(t: TestContext) {
  const env = process.env
  process.env = {
    ...env,
    GOOGLE_CLIENT_ID: 'client',
    GOOGLE_CLIENT_SECRET: randomUUID(),
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4310/api/google/callback',
    AIBO_TIMEZONE: 'Asia/Seoul'
  }
  delete process.env.PUBLIC_ORIGIN
  t.after(() => {
    process.env = env
  })
  const db = await connect(process.env.TEST_DATABASE_URL ?? 'sqlite::memory:')
  let modelCalls = 0
  const script: Decision[] = []
  const decide: Planner = async (_actor, turn) => {
    assert.equal(turn.selected, 1)
    assert.equal(turn.history.length, 0)
    assert(!/private|old_1-Ab|legacy|secret/.test(JSON.stringify(turn)))
    const decision = script.shift()
    assert(decision, 'Unexpected planner call')
    return decision
  }
  const synth = async () => {
    modelCalls++
    return 'model'
  }
  const events: ServerEvent[] = []
  const app = await createApp(db, [
    installSecurity,
    installDesk,
    assistant({}, synth, decide),
    async ({ security }) => {
      const publish = security.publish
      security.publish = async (to, event) => {
        events.push(event)
        return publish(to, event)
      }
    }
  ])
  t.after(() => app.close())
  const calls: string[] = []
  const sessions = new Map<string, string>()
  let refreshes = 0
  let invalid = 0
  let active = 0,
    peak = 0
  const google = {
    file: async (user: string, id: string): Promise<Response> =>
      user === 'author'
        ? Response.json({
            id,
            name: 'private',
            modifiedTime: '2026-09-10T01:30:00Z',
            webViewLink: 'https://docs.google.com/document/d/' + id + '/edit'
          })
        : new Response(null, { status: 403 })
  }
  // app.inject needs no network. Intercept every outbound request, including the OAuth exchange.
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (init.redirect !== 'error') invalid++
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const params = init.body as URLSearchParams
      const renewing = params.has('refresh_token')
      if (renewing) refreshes++
      const user = renewing ? sessions.get(params.get('refresh_token')!) : params.get('code')
      if (!user || !['author', 'member'].includes(user)) throw Error('invalid grant')
      const access = randomUUID(),
        refresh = randomUUID()
      sessions.set('Bearer ' + access, user)
      sessions.set(refresh, user)
      return Response.json({ access_token: access, refresh_token: refresh, expires_in: 3600 })
    }
    const reader = sessions.get(new Headers(init.headers).get('Authorization') ?? '')
    if (!reader || url.origin !== 'https://www.googleapis.com' || (init.method ?? 'GET') !== 'GET') {
      invalid++
      throw Error('unexpected request')
    }
    if (url.pathname === '/drive/v3/files') {
      if (url.searchParams.get('pageSize') !== '20') invalid++
      return Response.json({
        files: Array.from({ length: 20 }, (_, i) => ({ id: 'new' + i, name: 'new' }))
      })
    }
    const match = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname)
    if (
      !match ||
      url.searchParams.get('fields') !== 'id,name,webViewLink,modifiedTime,trashed' ||
      url.searchParams.has('alt') ||
      !init.signal
    ) {
      invalid++
      throw Error('unexpected metadata request')
    }
    calls.push(reader + '/' + match[1])
    peak = Math.max(peak, ++active)
    try {
      return await google.file(reader, match[1])
    } finally {
      active--
    }
  })
  t.after(() => {
    assert.equal(invalid, 0)
  })
  async function account(name: string) {
    const start = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name,
        email: name + '-' + randomUUID() + '@example.invalid',
        password: randomUUID()
      }
    })
    assert.equal(start.statusCode, 200)
    const cookie = String(start.headers['set-cookie']).split(';')[0]
    async function api(
      url: string,
      data?: object,
      status = 200,
      method: 'GET' | 'PUT' | 'POST' | 'DELETE' = data ? 'POST' : 'GET'
    ) {
      const result = await app.inject({ method, url: '/api' + url, headers: { cookie }, payload: data })
      assert.equal(result.statusCode, status)
      return result.json()
    }
    async function link() {
      const res = await app.inject({ url: '/api/google/start', headers: { cookie } })
      assert.equal(res.statusCode, 302)
      const params = new URL(res.headers.location!).searchParams
      assert.deepEqual(params.get('scope')?.split(' '), [
        'https://www.googleapis.com/auth/calendar.events.readonly',
        'https://www.googleapis.com/auth/drive.metadata.readonly'
      ])
      const callback = await app.inject({
        url: '/api/google/callback?state=' + params.get('state') + '&code=' + name,
        headers: { cookie }
      })
      assert.equal(callback.statusCode, 302)
      assert.equal(callback.headers.location, '/')
    }
    return { id: start.json().user.id, api, link }
  }
  const author = await account('author')
  const ws = '/workspaces/' + (await author.api('/workspaces'))[0].id
  const { id } = await author.api(ws + '/projects', { name: 'project', keyPrefix: 'DOC' })
  const root = ws + '/projects/' + id,
    path = root + '/board'
  const pin = (payload: object, status = 200) =>
    author.api(path, { cardType: 'live_ref', payload }, status)
  await author.link()
  return {
    db,
    events,
    account,
    ws,
    root,
    path,
    id,
    pin,
    author,
    google,
    calls,
    script,
    stats: () => ({ modelCalls, peak, refreshes })
  }
}

test('Drive board protects stored, broadcast, selected, legacy and moved metadata across readers', async (t) => {
  const { db, events, account, ws, root, path, id, pin, author, google, calls, stats, script } =
    await fixture(t)
  const member = await account('member')
  const saved = await pin(legacy)
  assert.deepEqual(saved.payload, ref)
  assert.deepEqual(
    events.filter((e) => e.type === 'board:changed' || e.type === 'aibo:insert_card'),
    [{ type: 'board:changed', projectId: id, blockId: saved.id }]
  )
  const stored = async () =>
    JSON.parse(
      (await db.one<{ payload_json: string }>(
        sql`SELECT payload_json FROM board_cards WHERE id=${saved.id}`
      ))!.payload_json
    )
  assert.deepEqual(await stored(), ref)
  await db.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(legacy)} WHERE id=${saved.id}`)
  await member.api(path, undefined, 403)
  await author.api(ws + '/invites', { userId: member.id, role: 'member' })
  const unavailable = (card: BoardCard) => {
    assert.equal(card.payload.title, 'Google Drive 문서')
    assert(!('url' in card.payload || 'refId' in card.payload))
    assert.doesNotMatch(
      JSON.stringify(card.payload),
      /legacy|secret|private|yesterday|2026|invalid.example|old_1-Ab/
    )
  }
  const [unlinked] = await member.api(path)
  unavailable(unlinked)
  assert.match(unlinked.payload.status, /다시 연결/)
  assert.deepEqual(calls, [])
  await member.link()
  const [denied] = await member.api(path)
  unavailable(denied)
  assert.deepEqual(calls, ['member/' + ref.refId])
  const recent = await author.api('/google/drive')
  assert.equal(recent.length, 20)
  assert(!recent.some((f: { id: string }) => f.id === ref.refId))
  const [visible] = await author.api(path)
  assert.equal(visible.payload.title, 'private')
  assert.match(visible.payload.status, /26.*9.*10/)
  assert.equal(visible.payload.url, 'https://docs.google.com/document/d/old_1-Ab/edit')
  const moved = await member.api(
    path + '/' + saved.id,
    { ...visible, x: 313, payload: { ...visible.payload, refType: 'issue', refId: 'other' } },
    200,
    'PUT'
  )
  unavailable(moved)
  assert.equal(moved.x, 313)
  assert.deepEqual(await stored(), ref)
  script.push({ name: 'review', args: { source: 'selection' } })
  const reply = await author.api(root + '/instructions', {
    id: randomUUID(),
    projectId: id,
    prompt: '선택한 자료',
    blockIds: [saved.id]
  })
  assert.equal(script.length, 0)
  assert.equal(reply.links[0].id, saved.id)
  assert.match(reply.text, /Google Drive 문서/)
  assert.doesNotMatch(reply.text, /private|old_1-Ab|legacy|secret/)
  assert.equal(stats().modelCalls, 0)
  assert.deepEqual(calls, ['member/' + ref.refId, 'author/' + ref.refId])
  google.file = async (name, id) =>
    Response.json({
      id,
      name,
      modifiedTime: '2026-11-12T01:02:03Z',
      webViewLink: 'https://docs.google.com@invalid.example/' + id
    })
  const [updated] = await author.api(path)
  assert.equal(updated.payload.title, 'author')
  assert.notEqual(updated.payload.status, visible.payload.status)
  assert.equal(updated.payload.url, 'https://drive.google.com/open?id=' + ref.refId)
  assert.equal((await member.api(path))[0].payload.title, 'member')
  google.file = async () => new Response(null, { status: 404 })
  unavailable((await author.api(path))[0])
  assert.deepEqual(await stored(), ref)
})

test('Drive reloads coalesce per user, limit parallelism and isolate malformed and unavailable files', async (t) => {
  const { author, path, pin, google, calls, stats } = await fixture(t)
  for (const refId of [
    '../files',
    '.',
    'a?alt=media',
    'a%2Fb',
    'user:id',
    'root',
    'generateIds',
    'x'.repeat(257),
    {},
    123
  ])
    await pin({ refType: 'drive', refId }, 400)
  const ids = Array.from({ length: 24 }, (_, i) => 'doc_' + i)
  for (const refId of [...ids, ids[0]]) await pin({ refType: 'drive', refId })
  google.file = async (_, id) => {
    await delay(15)
    if (id === 'doc_0') return Response.json({ id: 'different', name: 'wrong' })
    if (id === 'doc_1') return Response.json({ id, name: 'trash', trashed: true })
    if (id === 'doc_2') throw Error('offline')
    if (id === 'doc_3') return new Response(null, { status: 503 })
    return Response.json({ id, name: id, modifiedTime: 'invalid', webViewLink: 'javascript:alert(1)' })
  }
  const boards = await Promise.all([author.api(path), author.api(path), author.api(path)])
  assert.equal(calls.length, 24)
  assert(stats().peak > 1 && stats().peak <= 6)
  for (const board of boards) {
    assert.equal(board.length, 25)
    assert.equal(board.filter((c: BoardCard) => c.payload.url).length, 20)
    assert.doesNotMatch(JSON.stringify(board), /wrong|trash|javascript|Invalid Date|offline/)
  }
  google.file = async () => new Response(null, { status: 401 })
  const expired = await author.api(path)
  assert.equal(stats().refreshes, 1)
  assert(expired.every((c: BoardCard) => c.payload.status === 'Google 다시 연결' && !c.payload.url))
  await author.api(path, { cardType: 'material', payload: { title: 'local' } })
  google.file = async () => new Response(null, { status: 503 })
  assert.equal((await author.api(path)).length, 26)
})

test('revocation while resolving a Drive card also protects the rest of the board', async (t) => {
  const { author, pin, path, google, account, ws } = await fixture(t)
  await pin(ref)
  await author.api(path, { cardType: 'material', payload: { title: 'local' } })
  const other = await account('member')
  await author.api(ws + '/invites', { userId: other.id, role: 'member' })
  await other.link()
  let revoked = false
  google.file = async (_name, id) => {
    await author.api(ws + '/members/' + other.id, undefined, 200, 'DELETE')
    revoked = true
    return Response.json({ id, name: 'drive-title' })
  }
  const denied = await other.api(path, undefined, 403)
  assert.equal(revoked, true)
  assert.equal(denied.code, 'forbidden')
  assert.doesNotMatch(JSON.stringify(denied), /local|drive-title/)
})

test('A stalled Google request cannot block the board or poison the next read', async (t) => {
  const { author, pin, path, google } = await fixture(t)
  await pin(ref)
  await author.api(path, { cardType: 'material', payload: { title: 'local' } })
  const original = google.file
  // Deliberately ignore AbortSignal to exercise the board's outer deadline.
  let resume!: () => void
  const stalled = new Promise<Response>((resolve) => {
    resume = () => resolve(new Response(null, { status: 503 }))
  })
  google.file = () => stalled
  const started = performance.now()
  try {
    const board: BoardCard[] = await author.api(path)
    assert(performance.now() - started < 4000)
    assert(board.some((c) => c.payload.title === 'local'))
    assert(board.some((c) => c.payload.title === 'Google Drive 문서' && !c.payload.url))
    google.file = original
    const next: BoardCard[] = await author.api(path)
    assert(next.some((c) => c.payload.title === 'private'))
  } finally {
    resume()
  }
})

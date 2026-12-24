import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { connect, sql } from '../db/connect.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { createApp } from '../src/app.ts'
import type { Actor, Context } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'

test('memory: read, correct, forget, answer the morning question and take a night back', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-nights-'))
  const before = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  const db = await connect('sqlite:' + join(root, 'test.sqlite'))
  let ctx!: Context
  const app = await createApp(db, [installSecurity, async (c) => void (ctx = c), installArcadia], root)
  t.after(async () => {
    await app.close()
    if (before === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = before
    await rm(root, { recursive: true, force: true })
  })
  const enter = async (email: string) => {
    const made = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: '검수', email, password: 'a-long-test-password' }
    })
    const headers = { cookie: String(made.headers['set-cookie']).split(';')[0] }
    const [workspace] = (await app.inject({ url: '/api/workspaces', headers })).json()
    return { headers, workspace: workspace.id as string, user: made.json().user }
  }
  const me = await enter('owner@test.invalid')
  const other = await enter('second@test.invalid')
  const api = async (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, who = me) => {
    const res = await app.inject({
      method,
      url: '/api/workspaces/' + who.workspace + '/arcadia/vault' + path,
      headers: who.headers,
      ...(payload && { payload })
    })
    return { status: res.statusCode, body: res.json() }
  }
  assert.equal((await api('GET', '', undefined, other)).status, 404)

  const actor = { user: me.user, workspaceId: me.workspace, role: 'owner' } as unknown as Actor
  const memory = memoryOf(ctx, actor)
  await memory.save({ title: '배포', kind: 'decision', body: '금요일에 낸다.', everywhere: true })
  assert.equal((await api('PUT', '/note', { title: '배포', body: '목요일에 낸다.' })).status, 200)
  assert.equal((await api('PUT', '/note', { title: '없음', body: 'x' })).status, 404)
  const [note] = (await api('GET', '')).body.memories
  assert.deepEqual([note.body, note.confirmed], ['목요일에 낸다.', true])
  const { path } = (await api('GET', '/where')).body
  assert.match(await readFile(join(path, '기억', '배포.md'), 'utf8'), /목요일/)

  const gone = await api('POST', '/archive', { title: '배포' })
  assert.equal((await api('GET', '')).body.memories.length, 0)
  assert.equal((await api('POST', '/restore', { name: '../배포.md' })).status, 404)
  assert.equal((await api('POST', '/restore', gone.body)).status, 200)
  assert.equal((await api('GET', '')).body.memories[0].body, '목요일에 낸다.')

  await memory.save({ title: '새로 안 것', kind: 'fact', body: '새 내용', everywhere: true })
  await memory.saveDream({
    date: '2026-12-21',
    digest: '정리했어요.',
    changes: [
      { op: 'save', title: '새로 안 것', because: '기록', after: '새 내용' },
      { op: 'save', title: '배포', because: '기록', before: '금요일에 낸다.', after: '월요일에 낸다.' }
    ],
    question: {
      text: '늘 짧게 답할까요?',
      note: { title: '짧은 답', kind: 'preference', body: '짧게 답한다.', everywhere: true },
      status: 'pending'
    }
  })
  assert.equal((await api('GET', '/question')).body.text, '늘 짧게 답할까요?')
  const reply = { date: '2026-12-21', decision: 'accept' }
  // Their other devices drop the question as well.
  const publish = t.mock.method(ctx.security, 'publish')
  assert.equal((await api('POST', '/question', reply)).status, 200)
  assert.equal((await api('POST', '/question', reply)).status, 409)
  assert.deepEqual(
    publish.mock.calls.map((call) => call.arguments),
    [
      [
        { workspaceId: me.workspace, userId: me.user.id },
        { type: 'arcadia:question', questionId: 'dream-2026-12-21' }
      ]
    ]
  )
  assert.deepEqual((await api('GET', '/question')).body, {})
  // They look again as well when one of them forgets something or brings it back.
  const { body: put } = await api('POST', '/archive', { title: '짧은 답' })
  await api('POST', '/restore', put)
  assert.equal(publish.mock.callCount(), 3)
  // Undoing the night removes what it added, and leaves what changed since then.
  assert.equal((await api('POST', '/undo', { date: '2026-12-21' })).status, 200)
  const left = (await api('GET', '')).body.memories
  assert.deepEqual(left.map((m: { title: string; body: string }) => [m.title, m.body]).sort(), [
    ['배포', '목요일에 낸다.'],
    ['짧은 답', '짧게 답한다.']
  ])
  assert.equal(await db.one(sql`SELECT 1 FROM arcadia_notes`), undefined)
})

import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { localDay } from '../src/apps/clock.ts'
import { deeds } from '../src/arcadia/deeds.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor, Context } from '../src/contract.ts'
import { createDocument } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { compose } from '../src/desk/markdown.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { scripted, standIn, type Asked } from './stand-in-endpoint.ts'

// Aibo on a server remembers in the same way as Aibo on a PC, only that several people work there.

const today = localDay(new Date())
const words = '지도는 맵리브레로 가자'
/** What the model says at night: it keeps the one decision, and the second look agrees. */
async function atNight(asked: Asked) {
  const prompt = asked.messages.at(-1)!.content!
  if (prompt.startsWith('You look after the memory')) {
    const number = Number(/\[(\d+)\] [^[]*맵리브레/.exec(prompt)?.[1])
    const note = {
      title: '지도',
      kind: 'decision',
      body: '지도는 맵리브레.',
      seen: [number],
      quote: words
    }
    return { text: JSON.stringify({ digest: '지도를 정했어요.', save: number ? [note] : [] }) }
  }
  if (prompt.startsWith('An assistant works with one person'))
    return { text: JSON.stringify({ verdicts: [{ note: 1, verdict: 'keep' }] }) }
  return scripted(asked)
}
const until = async (ready: () => Promise<boolean>) => {
  for (let i = 0; !(await ready()); i++) {
    assert.ok(i < 200, 'it takes too long')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function server(t: TestContext) {
  const { asked } = await standIn(t, { answer: atNight })
  const app = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installAssistant,
    installArcadia
  ])
  const { origin, db, w, p, base, project, ctx } = app
  async function call(cookie: string, path: string, body?: object, method = body ? 'POST' : 'GET') {
    const response = await fetch(origin + path, {
      method,
      headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  }
  const person = (cookie: string, user: Actor['user'], role: Actor['role']) => {
    const vault = base + '/arcadia/vault'
    return {
      user,
      memory: memoryOf(ctx, { workspaceId: w, user } as Actor),
      actor: { user, workspaceId: w, role, deviceId: 'pc' } as Actor,
      get: (path = '') => call(cookie, vault + path),
      post: (path: string, body: object) => call(cookie, vault + path, body),
      say: (prompt: string | [string, unknown][]) =>
        call(cookie, project + '/instructions', {
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: typeof prompt === 'string' ? prompt : JSON.stringify(prompt)
        })
    }
  }
  async function join(role: 'member' | 'guest') {
    const made = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: randomUUID() + '@example.invalid',
        password: randomBytes(18).toString('hex'),
        name: '지은'
      })
    })
    const { user } = await made.json()
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},${role})`
    )
    return person(made.headers.get('set-cookie')!.split(';')[0], user, role)
  }
  const { user } = (await call(app.owner.cookie, '/api/auth/me')).body
  return { ...app, asked, join, me: person(app.owner.cookie, user, 'owner') }
}

test('M1: on a server everybody has a memory of their own that they see, correct and forget', async (t) => {
  const { me, join } = await server(t)
  const [other, guest] = [await join('member'), await join('guest')]
  const note = { title: '짧은 답', kind: 'preference', body: '답은 짧게.', quote: '답은 짧게 해 줘' }
  await me.say([
    ['remember', note],
    ['say', '답은 짧게 해 줘']
  ])
  const [kept] = (await me.get()).body.memories
  assert.deepEqual([kept.title, kept.body, kept.times], ['짧은 답', '답은 짧게.', 1])
  assert.deepEqual((await other.get()).body.memories, [])
  assert.equal((await guest.get()).status, 403)
  // Where the files are is nobody's business but that of whoever runs the server.
  assert.equal((await me.get('/where')).status, 404)
  assert.equal((await other.post('/archive', { title: '짧은 답' })).status, 404)
  assert.equal((await me.post('/archive', { title: '짧은 답' })).status, 200)
  assert.deepEqual((await me.get()).body.memories, [])
})

test('a night on a server goes through the day of the one it belongs to', async (t) => {
  const { me, join, asked } = await server(t)
  const other = await join('member')
  await me.say(words)
  await me.post('/dream', {})
  await until(async () => (await me.get()).body.dreams.length > 0)
  const { memories, dreams, dreaming } = (await me.get()).body
  assert.deepEqual([memories[0].title, memories[0].seen.length, dreaming], ['지도', 1, false])
  assert.equal(dreams[0].digest, '지도를 정했어요.')
  assert.ok(!('was' in dreams[0].changes[0]))
  assert.equal((await other.get()).body.dreams.length, 0)
  // The next conversation begins with it.
  await me.say([['told', null]])
  assert.match(asked.at(-1)!.messages.at(-1)!.content!, /\[decision\] 지도/)
})

test('one night is done once, even where two Cores share the database and the files', async (t) => {
  const { asked } = await standIn(t, {
    async answer(one) {
      await new Promise((resolve) => setTimeout(resolve, 60))
      return atNight(one)
    }
  })
  const data = await mkdtemp(join(tmpdir(), 'aibo-cores-'))
  const contexts: Context[] = []
  const core = async () =>
    createApp(
      await connect('sqlite:' + join(data, 'shared.sqlite')),
      [installSecurity, async (c) => void contexts.push(c), installArcadia],
      data
    )
  // One after the other: within one process they would wait for each other for ever.
  const cores = [await core(), await core()]
  t.after(async () => {
    for (const core of cores) await core.close()
    await rm(data, { recursive: true, force: true })
  })
  const made = await cores[0].inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: '검수', email: 'cores@example.invalid', password: 'a-long-test-password' }
  })
  const headers = { cookie: String(made.headers['set-cookie']).split(';')[0] }
  const [{ id: workspaceId }] = (await cores[0].inject({ url: '/api/workspaces', headers })).json()
  const memory = memoryOf(contexts[0], { workspaceId, user: made.json().user } as Actor)
  await memory.journal(today, `## 09:00 드래곤\n- 부탁: ${words}`)
  const url = '/api/workspaces/' + workspaceId + '/arcadia/vault'
  await Promise.all(
    cores.map((core) => core.inject({ method: 'POST', url: url + '/dream', headers, payload: {} }))
  )
  // Whichever of them does it, both say so while it goes on.
  const states = await Promise.all(cores.map((core) => core.inject({ url, headers })))
  assert.deepEqual(
    states.map((state) => state.json().dreaming),
    [true, true]
  )
  await until(async () => (await memory.dreams()).length > 0)
  await until(async () => !(await cores[1].inject({ url, headers })).json().dreaming)
  assert.equal(asked.length, 2)
  assert.deepEqual(
    (await memory.list()).map((m) => m.title),
    ['지도']
  )
})

test('what somebody else changed teaches nothing about a person', async (t) => {
  const { me, join, ctx, p, project, owner } = await server(t)
  const change = async (id: string, markdown: string) => {
    const page = project + '/documents/' + id
    const { revision, title } = await owner.api(page)
    const { snapshot, plainText } = compose(markdown, title)
    await owner.api(page, 'PUT', { revision, snapshot, plainText })
  }
  const mine = deeds(ctx, me.actor)
  await createDocument(ctx, me.actor, p, { title: '요금', markdown: '길게 쓴 글' }, 'price')
  await mine.leave('price')
  await change('price', '짧은 글')
  await mine.collect()
  assert.match(await me.memory.day(today), /‘요금’ 문서를 고침/)

  await createDocument(ctx, me.actor, p, { title: '일정', markdown: '길게 쓴 글' }, 'plan')
  await mine.leave('plan')
  await join('member')
  await change('plan', '짧은 글')
  await mine.collect()
  assert.doesNotMatch(await me.memory.day(today), /일정/)
})

test('a rule of an earlier version moves in once, for the project it was made in', async (t) => {
  const { me, db, w, p } = await server(t)
  const rule = async (body: string, status: string, shown: string) => {
    const source = randomUUID()
    await db.rows(sql`INSERT INTO arcadia_notes(id,workspace_id,user_id,project_id,source_transcript_id,content_md)
      VALUES(${randomUUID()},${w},${me.user.id},${p},${source},${body})`)
    await db.rows(sql`INSERT INTO arcadia_morning_questions(id,workspace_id,user_id,pattern_summary,proposed_rule_md,evidence_transcript_ids_json,status,shown_date)
      VALUES(${randomUUID()},${w},${me.user.id},'세 번',${body},${JSON.stringify([source])},${status},${shown})`)
  }
  await rule('표부터 보여 줘', 'accepted', '2032-02-28')
  await rule('항상 영어로', 'dismissed', '2032-02-29')
  await me.memory.save({ title: '이미 있는 것', kind: 'fact', body: '먼저 있던 기억.' })
  const all = async () => (await me.get()).body.memories
  const kept = (await all()).find((m: { title: string }) => m.title === '표부터 보여 줘')
  assert.deepEqual([kept.confirmed, kept.project], [true, '드래곤'])
  assert.equal((await all()).length, 2)
  await me.post('/archive', { title: '표부터 보여 줘' })
  assert.equal((await all()).length, 1)
})

test('the question of a morning is answered once', async (t) => {
  const { me } = await server(t)
  await me.memory.saveDream({
    date: today,
    digest: '',
    changes: [],
    question: {
      text: '앞으로 늘 이렇게 할까요?',
      note: { title: '짧은 답', kind: 'preference', body: '답은 짧게.', everywhere: true },
      status: 'pending'
    }
  })
  const asked = (await me.get('/question')).body
  assert.deepEqual([asked.date, asked.body, asked.seen], [today, '답은 짧게.', []])
  const yes = { date: today, decision: 'accept' }
  const both = await Promise.all([me.post('/question', yes), me.post('/question', yes)])
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409])
  assert.deepEqual((await me.get('/question')).body, {})
  assert.equal((await me.get()).body.memories[0].confirmed, true)
})

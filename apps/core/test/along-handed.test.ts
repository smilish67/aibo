import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { goesAlong } from '../src/arcadia/along.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { installAssistant } from '../src/assistant/index.ts'
import type { ResearchMap } from '../src/assistant/research.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import type { WorkSession } from '../src/desktop/work-sessions.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'
import { watching } from './watching.ts'

// Tastes go along when work is handed on, and stay with whose they are (docs/policy.md, M8, R7).

// Which agents there are is looked up once, so they stay for the whole file.
let restore: () => void
let root: string
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-handed-'))
  restore = await fakeAgent(root, 'agy', 'codex')
})
after(async () => {
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})
type Message = { op: string; ask: number; target?: object; text?: string }
const taste = { title: '커밋 말', kind: 'preference' as const, body: '커밋 메시지는 영어로 쓴다.' }
const line = /\[m1\] 커밋 말: 커밋 메시지는 영어로 쓴다\./
async function until<T>(look: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const found = await look()
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw Error('it never happened')
}

/** Somebody else who works in the same workspace of a server. */
async function member(origin: string) {
  const response = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      email: randomUUID() + '@example.invalid',
      password: randomUUID(),
      name: '지은'
    })
  })
  return response.headers.get('set-cookie')!.split(';')[0]
}
async function pc(t: TestContext) {
  const asked: Message[] = []
  const window = {
    receive: undefined as unknown as (message: object) => Promise<void>,
    send(message: Message) {
      asked.push(message)
      if (message.op === 'start')
        void window.receive({
          change: { target: message.target, alive: true, used: false, worked: false }
        })
      if (message.ask)
        queueMicrotask(
          () => void window.receive({ reply: message.ask, value: message.op === 'start' && 'waiting' })
        )
    }
  }
  const app = await live(t, [
    async (c) => void c.app.decorate('pcTerminals', window),
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installAssistant,
    installArcadia
  ])
  const { owner, base, p, w, ctx } = app
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
  const { memory } = (await memoryOf(ctx, actor).save(taste, { id: p, name: '드래곤' }))!
  const tasks = () => asked.filter((m) => m.op === 'start').map((m) => m.text!)
  const sessions = () => owner.api(base + '/sessions') as Promise<WorkSession[]>
  const vault = base + '/arcadia/vault'
  return { ...app, actor, memory, tasks, sessions, vault, ask: asking(app) }
}
const start = ['start_session', { title: '버그', task: '버그를 고쳐 줘.', agent: 'codex' }] as [
  string,
  unknown
]

test('M8: work that is handed to another agent takes the tastes with it, and says so', async (t) => {
  const { ask, tasks, sessions, owner, vault, memory } = await pc(t)
  await ask([start])
  const [task] = tasks()
  assert.match(task, line)
  assert.match(task, /^버그를 고쳐 줘\.\n\nThis is how the user wants[^]*\n\nIf something has to/)
  assert.doesNotMatch(task, /<by>/)
  const [{ id }] = await sessions()
  const went = await until(() => owner.api(vault + '/along/' + id).catch(() => undefined))
  assert.equal(went.handed, true)
  assert.deepEqual(
    went.memories.map((m: { id: string }) => m.id),
    [memory.id]
  )
})

const research: [string, unknown][] = [
  ['research', { question: '무엇', directions: [{ title: '들은 것', look_for: '커밋' }] }],
  ['gather', 0]
]
/** What the researcher was told, which it gives back as what it found. */
const told = (app: Awaited<ReturnType<typeof pc>>) =>
  until(async () => {
    const [card] = (await app.owner.api(app.project + '/board')) as { payload: { map?: ResearchMap } }[]
    return card?.payload.map?.branches[0].found
  })

test('M8: a researcher gets them with its task', async (t) => {
  const app = await pc(t)
  await app.ask([
    ['quiet', ['make', { title: '비교', kind: 'research' }]],
    ['desk', { 비교: research }],
    ['say', '…']
  ])
  const heard = await told(app)
  assert.match(heard, line)
  assert.doesNotMatch(heard, /<by>/)
})

test('R7: where others read along, nothing goes along', async (t) => {
  const app = await pc(t)
  const { actor, ctx, p, w, db, owner, base } = app
  const along = (a: Actor & { among?: string }) =>
    goesAlong(ctx, a, p, {
      kind: 'code',
      words: ['커밋'],
      skills: [],
      told: { memories: [], corrected: [] }
    })
  assert.match((await along(actor))!, line)
  assert.equal(await along({ ...actor, among: randomUUID() }), undefined)

  const other = randomUUID()
  await db.rows(sql`INSERT INTO users(id,email,name,password_hash,created_at)
    VALUES(${other},${other + '@example.invalid'},'지은','x',${new Date().toISOString()})`)
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${other},'member')`
  )
  const room = await owner.api(base + '/channels', 'POST', { name: '개발', projectId: p })
  await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
    clientMsgId: randomUUID(),
    contentMd: '@아이보 ' + JSON.stringify(research)
  })
  const heard = await told(app)
  assert.match(heard, /Your direction/)
  assert.doesNotMatch(heard, /커밋 말/)
})

test('M7, M8: on a server nobody else gets anything of what went along', async (t) => {
  await standIn(t)
  const server = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installAssistant,
    installArcadia
  ])
  const { ctx, db, p, w, base, project, origin, owner } = server
  const sent: { userId?: string; type: string }[] = []
  const { publish } = ctx.security
  ctx.security.publish = async (to, event) => {
    sent.push({ userId: to.userId, type: event.type })
    return publish(to, event)
  }
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner' } as Actor
  await memoryOf(ctx, actor).save(taste, { id: p, name: '드래곤' })
  const cookie = await member(origin)
  const { user: mate } = await (await fetch(origin + '/api/auth/me', { headers: { cookie } })).json()
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${mate.id},'member')`
  )
  const mine = await watching(t, server)
  const theirs = await watching(t, { origin, project, owner: { ...owner, cookie } })
  await asking(server)([
    ['quiet', ['make', { title: '모임', kind: 'document' }]],
    ['desk', { 모임: [['say', '<document title="모임">\n글\n</document> <by>m1</by>']] }],
    ['say', '…']
  ])
  const { card } = await mine.making('모임', ({ state }) => state === 'done')
  const vault = base + '/arcadia/vault'
  assert.deepEqual(await owner.api(vault + '/along'), { [card!]: 1 })
  const theirOwn = async (path: string) => (await fetch(origin + path, { headers: { cookie } })).json()
  assert.deepEqual(await theirOwn(vault + '/along'), {})
  assert.equal((await theirOwn(vault + '/along/' + card)).code, 'not_found')
  assert.doesNotMatch(JSON.stringify(theirs.frames), /커밋|<by>/)
  const told = sent.filter(({ type }) => type === 'arcadia:question')
  assert.ok(told.length)
  assert.ok(told.every(({ userId }) => userId === owner.userId))
})

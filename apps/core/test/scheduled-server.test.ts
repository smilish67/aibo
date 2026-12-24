import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { begin, schedule, scheduledById, settle } from '../src/apps/scheduled.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { serverLive, type Step } from './server-live.ts'

// The same on a server, where many people have something set and only some of them are signed in.

type Task = {
  id: string
  name: string
  running: boolean
  news: boolean
  on: boolean
  last?: { at: string; text: string; failed?: true }
}
const at = (day: string, time: string) => +new Date(`${day}T${time}:59.500+09:00`)

async function server(t: TestContext, now: number) {
  const zone = process.env.AIBO_TIMEZONE
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(() => {
    if (zone === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = zone
  })
  t.mock.timers.enable({ apis: ['Date'], now })
  const place = await serverLive(t)
  const { ask, owner, base, project, origin } = place
  const path = base + '/scheduled'
  const tasks = () => owner.api(path) as Promise<Task[]>
  async function set(steps: Step[], more: object = {}) {
    const args = { name: '아침 정리', cron: '0 9 * * *', task: JSON.stringify(steps), ...more }
    const { result } = await ask([['schedule_task', args]])
    assert.equal(JSON.parse(result!.text).status, 'result', result!.text)
    return (await tasks()).find(({ name }) => name === args.name)!.id
  }
  async function over(id: string, before?: Task) {
    for (let i = 0; i < 400; i++) {
      const one = (await tasks()).find((x) => x.id === id)
      if (one && !one.running && one.last && one.last.at !== before?.last?.at) return one
      await delay(25)
    }
    return assert.fail('waited in vain for the end of ' + id)
  }
  async function news() {
    const res = await fetch(origin + project + '/companion', {
      method: 'POST',
      headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'news', id: randomUUID() })
    })
    return { status: res.status, ...(await res.json()) } as { status: number; text?: string }
  }
  const clock = (day: string, time: string) => t.mock.timers.setTime(at(day, time))
  return { ...place, path, tasks, set, over, news, clock, pass: () => delay(1300) }
}

test('[T2] it has the rights its owner has at that moment, and rests while they are signed out', async (t) => {
  const { set, tasks, over, clock, pass, db, owner, p, w, path, member, origin } = await server(t, at('2026-12-24', '09:39')) // prettier-ignore
  const id = await set([['say', '다 봤어요.']])
  // Nobody else sees it or can do anything with it.
  const other = await member()
  assert.deepEqual(await other.get(path), [])
  for (const [method, end, body] of [
    ['PATCH', '', { on: false }],
    ['DELETE', ''],
    ['POST', '/run', {}],
    ['POST', '/restore', {}]
  ] as const) {
    const res = await fetch(origin + path + '/' + id + end, {
      method,
      headers: { origin, cookie: other.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {})
    })
    assert.equal(res.status, method === 'POST' && end === '/restore' ? 410 : 404, method + end)
  }
  assert.equal((await tasks())[0].on, true)

  const kept = () =>
    db.one<{ at: string | null }>(sql`SELECT last_run_at AS at FROM global_apps WHERE id=${id}`)
  const rests = async (why: string) => {
    await pass()
    assert.equal((await kept())!.at, null, why)
  }
  const sessions = await db.rows<Record<string, string>>(
    sql`SELECT * FROM auth_sessions WHERE user_id=${owner.userId}`
  )
  assert.equal(sessions.length, 1)
  const expires = sessions[0].expires_at
  const until = (when: string) =>
    db.rows(sql`UPDATE auth_sessions SET expires_at=${when} WHERE user_id=${owner.userId}`)
  await until('2026-12-24T12:00:00.000Z')
  clock('2026-12-25', '09:00')
  await rests('signed out')
  await until(expires)
  await db.rows(
    sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${owner.userId}`
  )
  await rests('a guest')
  await db.rows(
    sql`UPDATE workspace_members SET role='owner' WHERE workspace_id=${w} AND user_id=${owner.userId}`
  )
  await db.rows(sql`UPDATE projects SET archived_at=${new Date().toISOString()} WHERE id=${p}`)
  await rests('the project was put away')
  assert.deepEqual(await tasks(), [])
  await db.rows(sql`UPDATE projects SET archived_at=NULL WHERE id=${p}`)
  // Now it can, and does what it missed.
  assert.equal((await over(id)).last!.text, '다 봤어요.')
})

test('[T3] what is private is read only where that is always allowed, and kept nowhere', async (t) => {
  const { set, over, news, policy, room, path, owner, db, asked, project, clock, data } = await server(t, at('2026-12-24', '09:39')) // prettier-ignore
  const secret = await room('인사', 'private')
  await secret.send('지은 님 연봉은 1억이에요.')
  const id = await set([['read', { things: ['인사'] }]])
  await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
  const closed = await over(id)
  assert.doesNotMatch(closed.last!.text, /1억/)
  assert.match(closed.last!.text, /needs a yes from the user, who is not there: .*인사/)
  await news()

  await policy('channel', 'allow')
  clock('2026-12-25', '09:00')
  const open = await over(id, closed)
  assert.equal(open.last!.text, '비공개 내용이 있어서 여기에는 남기지 않았어요.')
  assert.equal(open.news, true)
  const before = asked.length
  assert.equal((await news()).status, 200)
  // Whoever set it hears it in full, and after that it is nowhere.
  assert.match(JSON.stringify(asked.slice(before)), /1억/)
  const rows = await db.rows<{ v: string }>(sql`SELECT value_json AS v FROM global_app_kv`)
  assert.doesNotMatch(JSON.stringify(rows), /1억/)
  const [last] = (await owner.api(project + '/conversation')).slice(-1)
  assert.equal(last.restricted, true)
  const files = await readdir(data, { recursive: true, withFileTypes: true })
  const written = files.filter((file) => file.isFile() && file.name.endsWith('.md'))
  assert.ok(written.length)
  for (const { parentPath, name } of written)
    assert.doesNotMatch(await readFile(join(parentPath, name), 'utf8'), /1억/, name)
})

test('[T3] what it tells out of a private room others get to see only after a yes', async (t) => {
  const { set, over, news, policy, room, member, path, owner, ask } = await server(t, at('2026-12-24', '09:39')) // prettier-ignore
  await (await room('인사', 'private')).send('지은 님 연봉은 1억이에요.')
  await room('모두', 'public')
  await member()
  await policy('channel', 'allow')
  const id = await set([['read', { things: ['인사'] }]])
  await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
  await over(id)
  await news()
  const send: Step = ['send_message', { channel: '모두', text: '지은 님 연봉은 1억' }]
  const { asks } = await ask([send], { said: '올려 줘', reply: 'no' })
  assert.deepEqual(
    asks.map((one) => one.detail),
    ['지은 님 연봉은 1억']
  )
})

test('[T4] each turn is taken by one Core only', async (t) => {
  const { ctx, db, set, owner, w } = await server(t, at('2026-12-24', '09:39'))
  const id = await set([['say', '네.']])
  const a = {
    user: { id: owner.userId, name: '아이보', email: 'a@example.invalid' },
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  } as Actor
  const one = (await scheduledById(ctx, a, id))!
  const now = new Date()
  const taken = await Promise.all([1, 2, 3].map(() => begin(ctx, one, now, '끊겼어요.', true)))
  assert.deepEqual(taken.filter(Boolean), [true])
  // For the others it is at work, until that is too long ago to be true.
  const see = async () =>
    ((await owner.api('/api/workspaces/' + w + '/scheduled')) as Task[]).map(({ running, news }) => [running, news]) // prettier-ignore
  assert.deepEqual(await see(), [[true, false]])
  t.mock.timers.setTime(+now + 2 * 3600e3)
  assert.deepEqual(await see(), [[false, true]])
  await settle(ctx, one, { at: now.toISOString(), text: '다 했어요.' })
  assert.equal((await scheduledById(ctx, a, id))!.last!.text, '다 했어요.')
  // What was removed meanwhile does not come back through its last word.
  await db.rows(sql`DELETE FROM global_apps WHERE id=${id}`)
  await settle(ctx, one, { at: now.toISOString(), text: '다 했어요.' })
  assert.equal(await scheduledById(ctx, a, id), undefined)
})

test('[T5] what came of it is said as it stands when no model is there to say it', async (t) => {
  const { ctx, owner, w, p, project } = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installAssistant
  ])
  const a = {
    user: { id: owner.userId, name: '아이보', email: 'a@example.invalid' },
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  } as Actor
  const wish = { name: '배포 확인', cron: '0 9 * * *', once: false }
  const reminder = await schedule(ctx, a, p, {
    ...wish,
    task: '배포를 확인할 시간이에요.',
    remind: true
  })
  const path = '/api/workspaces/' + w + '/scheduled'
  await owner.api(path + '/' + reminder.id + '/run', 'POST', {}, 202)
  const tasks = () => owner.api(path) as Promise<Task[]>
  for (let i = 0; i < 100 && !(await tasks())[0].news; i++) await delay(20)
  const told = await owner.api(project + '/companion', 'POST', { action: 'news', id: randomUUID() })
  assert.equal(told.text, '배포를 확인할 시간이에요.')
  assert.equal((await tasks())[0].news, false)
  // It also reaches somebody who has no project open.
  await owner.api(path + '/' + reminder.id + '/run', 'POST', {}, 202)
  for (let i = 0; i < 100 && !(await tasks())[0].news; i++) await delay(20)
  const home = await owner.api('/api/workspaces/' + w + '/companion', 'POST', { action: 'news', id: randomUUID() }) // prettier-ignore
  assert.equal(home.text, '배포를 확인할 시간이에요.')
})

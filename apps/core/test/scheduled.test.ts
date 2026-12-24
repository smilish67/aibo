import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { AssistantLink } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { nextTurn, timesOf, turnNow, type Scheduled } from '../src/apps/scheduled.ts'
import { installApps } from '../src/apps/index.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { binaries, machines } from '../src/desktop/host.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { wentAlong } from '../src/arcadia/along.ts'
import { deeds } from '../src/arcadia/deeds.ts'
import { memoryOf, vault } from '../src/arcadia/vault.ts'
import type { Actor } from '../src/contract.ts'
import { compose } from '../src/desk/markdown.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

// What Aibo does by itself at set times. The rules with a number stand in docs/policy.md.

const unix = { skip: process.platform === 'win32', timeout: 60000 }
type Step = [string, unknown]
type Task = {
  id: string
  name: string
  task: string
  cron: string
  once: boolean
  on: boolean
  next: string | null
  running: boolean
  news: boolean
  made: AssistantLink[]
  last?: { at: string; text: string; links?: AssistantLink[]; quiet?: true; failed?: true }
}

/** A moment in Seoul, half a second before the clock of the app looks again. */
const at = (day: string, time: string) => +new Date(`${day}T${time}:59.500+09:00`)

/** The PC of somebody in Seoul, whose clock only moves when it is told to. */
async function desk(t: TestContext, now: number, agent: 'agy' | 'codex' = 'agy') {
  t.mock.timers.enable({ apis: ['Date'], now })
  const root = await mkdtemp(join(tmpdir(), 'aibo-times-'))
  const restore = await fakeAgent(root, agent)
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await machines(true)
  assert.equal((await binaries('local')).get(agent), join(root, 'bin', agent))
  const place = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installApps,
    installAssistant
  ])
  const { owner, base, project, origin } = place
  const path = base + '/scheduled'
  const tasks = () => owner.api(path) as Promise<Task[]>
  /** Waits for something that comes about by itself, in real time. */
  async function until<T>(look: () => Promise<T | undefined | false>, what: string) {
    for (let i = 0; i < 400; i++) {
      const found = await look()
      if (found) return found
      await delay(25)
    }
    return assert.fail('waited in vain for: ' + what)
  }
  /** How it went, once it is over. `before` is how it went the time before. */
  const over = (id: string, before?: Task) =>
    until(async () => {
      const one = (await tasks()).find((x) => x.id === id)
      return one && !one.running && one.last && one.last.at !== before?.last!.at && one
    }, 'the end of ' + id)
  async function news(id = randomUUID()) {
    const res = await fetch(origin + project + '/companion', {
      method: 'POST',
      headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'news', id })
    })
    return { status: res.status, ...(await res.json()) } as {
      status: number
      text?: string
      code?: string
      links?: AssistantLink[]
    }
  }
  const ask = asking(place)
  return {
    ...place,
    path,
    ask,
    tasks,
    until,
    over,
    news,
    /** Moves the clock. The app looks at it twice a second then. */
    clock: (day: string, time: string) => t.mock.timers.setTime(at(day, time)),
    /** Lets the app look at the clock some times. */
    pass: () => delay(1300),
    async set(steps: Step[] | string, more: object = {}) {
      const task = typeof steps === 'string' ? steps : JSON.stringify(steps)
      const { said } = await ask([
        ['schedule_task', { name: '아침 정리', cron: '0 9 * * 1-5', task, ...more }]
      ])
      assert.equal(said[0].status, 'result', JSON.stringify(said[0]))
      return said[0].data.id as string
    }
  }
}

test('[T1, T4] when its turn comes, and which turns are made up for', () => {
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  for (const [text, fields] of [
    ['0 9 * * 1-5', '0 9 * * 1-5'],
    [' 30  9-18 * *  1,3 ', '30 9-18 * * 1,3'],
    ['0 9 L * *', '0 9 L * *'],
    ['0 9 * * 5#2', '0 9 * * 5#2'],
    ['*/5 * * * *', undefined],
    ['0,30 9 * * *', undefined],
    ['* * * * *', undefined],
    ['61 9 * * *', undefined],
    ['0 25 * * *', undefined],
    ['0 9 31 2 *', undefined],
    ['0 9 * *', undefined],
    ['0 0 9 * * 1', undefined],
    ['@daily', undefined],
    ['tomorrow at nine', undefined]
  ] as const)
    assert.equal(timesOf(text), fields, text)

  const moment = (text: string) => new Date(text + '+09:00')
  const task = (cron: string, more: Partial<Scheduled> = {}) =>
    ({ cron, on: true, once: false, ranAt: null, since: moment('2026-12-24T12:00').toISOString(), ...more }) as Scheduled // prettier-ignore
  const turn = (one: Scheduled, now: string) => turnNow(one, moment(now))?.toISOString()
  const iso = (text: string) => moment(text).toISOString()

  // Christmas is a Friday, the 28th a Monday.
  const weekdays = task('0 9 * * 1-5')
  assert.equal(nextTurn(weekdays, moment('2026-12-24T12:00'))?.toISOString(), iso('2026-12-25T09:00'))
  assert.equal(nextTurn(weekdays, moment('2026-12-25T09:00'))?.toISOString(), iso('2026-12-28T09:00'))
  assert.equal(turn(weekdays, '2026-12-24T23:00'), undefined)
  assert.equal(turn(weekdays, '2026-12-25T08:59:59'), undefined)
  assert.equal(turn(weekdays, '2026-12-25T09:00'), iso('2026-12-25T09:00'))
  // Late, but on the same day. On Saturday evening Friday is over.
  assert.equal(turn(weekdays, '2026-12-25T21:30'), iso('2026-12-25T09:00'))
  assert.equal(turn(weekdays, '2026-12-26T21:30'), undefined)
  // However many were missed, only the latest one is made up for, and only once.
  assert.equal(turn(weekdays, '2026-12-30T10:00'), iso('2026-12-30T09:00'))
  const done = { ...weekdays, ranAt: iso('2026-12-30T10:00') }
  assert.equal(turn(done, '2026-12-30T18:00'), undefined)
  assert.equal(turn(done, '2026-12-31T09:00'), iso('2026-12-31T09:00'))
  assert.equal(turn({ ...weekdays, on: false }, '2026-12-25T09:00'), undefined)
  // A turn before it was set or changed is none.
  const changed = { ...done, since: iso('2026-12-31T09:00:20') }
  assert.equal(turn(changed, '2026-12-31T09:01'), undefined)

  // What was meant for one time does not go away because the PC was off for two weeks.
  const once = task('0 15 25 12 *', { once: true })
  assert.equal(nextTurn(once, moment('2027-01-08T10:00'))?.toISOString(), iso('2026-12-25T15:00'))
  assert.equal(turn(once, '2027-01-08T10:00'), iso('2026-12-25T15:00'))
  const over = { ...once, ranAt: iso('2027-01-08T10:00') }
  assert.equal(turn(over, '2027-12-25T15:00'), undefined)
  assert.equal(nextTurn(over), undefined)
})

test('[T1] what comes round often says what it costs the person', unix, async (t) => {
  const { ask } = await desk(t, at('2026-12-24', '09:39'))
  const said = async (args: object) =>
    (await ask([['schedule_task', { task: '봐 줘', ...args }]])).said[0].message
  assert.match(await said({ name: '빌드', cron: '0 * * * *' }), /24 times a day, and each time uses up/)
  assert.match(await said({ name: '문의', cron: '30 9-18 * * 1-5' }), /10 times a day/)
  assert.doesNotMatch(await said({ name: '회고', cron: '0 9,18 * * *' }), /times a day/)
  // To say something the app needs no model.
  assert.doesNotMatch(await said({ name: '물', cron: '0 9-18 * * *', remind: true }), /times a day/)
})

test('it is set by asking, changed, switched off and taken back', unix, async (t) => {
  const { ask, tasks, owner, path, base, set } = await desk(t, at('2026-12-24', '09:39'))
  const said = async (args: object) => (await ask([['schedule_task', args]])).said[0]

  assert.match((await said({})).message, /Nothing is set/)
  // Whatever is missing or makes no sense is said, and nothing is set.
  assert.match((await said({ name: '아침 정리' })).message, /needs a name, a task and cron/)
  const often = await said({ name: '살펴보기', task: '봐 줘', cron: '*/10 * * * *' })
  assert.match(often.message, /once an hour is the most often/)
  const key = await said({ name: '배포', task: '키는 ghp_¦abcdefghijklmnopqrstuvwxyz0123456789', cron: '0 9 * * *' }) // prettier-ignore
  assert.match(key.message, /holds a secret/)
  const past = await said({ name: '지난 일', task: '알려 줘', cron: '0 9 24 12 *', once: true })
  assert.match(past.message, /That moment is over\. .* 2027-12-24 09:00/)
  assert.deepEqual(await tasks(), [])

  const { frames, text } = await ask([
    ['schedule_task', { name: '아침 정리', task: '오늘 할 일을 정리한다', cron: '0 9 * * 1-5' }]
  ])
  const answer = JSON.parse(text)
  assert.equal(answer.data.next, 'Friday 2026-12-25 09:00')
  assert.match(answer.message, /while this app is open/)
  assert.doesNotMatch(answer.message, /allowance/)
  assert.deepEqual(
    (frames.at(-1)!.result as { links?: AssistantLink[] }).links?.map((link) => link.label),
    ['예약한 일']
  )
  const [one] = await tasks()
  assert.deepEqual(
    [one.name, one.task, one.cron, one.once, one.on, one.next, one.running, one.news, one.last],
    ['아침 정리', '오늘 할 일을 정리한다', '0 9 * * 1-5', false, true, '2026-12-25T00:00:00.000Z', false, false, undefined] // prettier-ignore
  )
  // From the next request on Aibo has it in front of it.
  const { text: told } = await ask([['told', 0]])
  assert.match(told, new RegExp(`Set for a time, by cron: “아침 정리” .${one.id}, 0 9 . . 1-5.`))
  // The same thing twice would only confuse.
  const twice = await said({ name: '아침 정리', task: '또', cron: '0 8 * * *' })
  assert.match(twice.message, /set already/)
  assert.equal(twice.data.id, one.id)
  t.mock.timers.setTime(at('2026-12-24', '09:41'))
  const moved = await said({ id: one.id, cron: '30 8 * * *' })
  assert.equal(moved.data.next, 'Friday 2026-12-25 08:30')
  assert.equal(moved.data.task, '오늘 할 일을 정리한다')
  const off = await said({ id: one.id, state: 'off' })
  assert.equal(off.message, 'It is off.')
  // The page still says when it would be.
  const [rests] = await tasks()
  assert.deepEqual([rests.on, rests.next], [false, '2026-12-24T23:30:00.000Z'])

  // Everything goes back, step by step.
  const back = async () => (await ask([['take_back', {}]])).said[0].status
  assert.equal(await back(), 'result')
  assert.deepEqual((await tasks()).map(({ on, cron }) => [on, cron]), [[true, '30 8 * * *']]) // prettier-ignore
  assert.equal(await back(), 'result')
  assert.equal((await tasks())[0].cron, '0 9 * * 1-5')
  const gone = await said({ id: one.id, state: 'removed' })
  assert.match(gone.message, /no longer set/)
  assert.deepEqual(await tasks(), [])
  assert.equal(await back(), 'result')
  assert.equal((await tasks())[0].name, '아침 정리')
  assert.equal(await back(), 'result')
  assert.deepEqual(await tasks(), [])

  // The person does the same in the app.
  const id = await set('살펴본다')
  await owner.api(path + '/' + id, 'PATCH', { on: false })
  assert.equal((await tasks())[0].on, false)
  await owner.api(path + '/' + id, 'PATCH', { on: true })
  await owner.api(path + '/' + id, 'DELETE', undefined, 204)
  assert.deepEqual(await tasks(), [])
  await owner.api(path + '/' + id + '/restore', 'POST', {}, 204)
  assert.equal((await tasks())[0].id, id)
  await owner.api(path + '/' + id + '/restore', 'POST', {}, 410)
  await owner.api(path + '/task-nothing', 'PATCH', { on: true }, 404)
  // The older apps know nothing of it, and nothing of theirs trips over it.
  assert.deepEqual(await owner.api(base + '/apps'), [])
})

test('[T1] at most ten at a time, and it never sets one by itself', unix, async (t) => {
  const { ask, set, tasks, owner, path, over, news } = await desk(t, at('2026-12-24', '09:39'))
  for (let i = 1; i < 10; i++) await set('본다', { name: '살피기 ' + i })
  const last = await set([['schedule_task', { name: '또 하나', task: '본다', cron: '0 10 * * *' }]])
  const more = await ask([['schedule_task', { name: '열하나', task: '본다', cron: '0 10 * * *' }]])
  assert.match(more.said[0].message, /10 are set/)
  assert.equal(more.said[0].data.length, 10)
  await owner.api(path + '/' + (await tasks())[0].id, 'PATCH', { on: false })
  // There is room for one now, but not for one that it gives itself.
  await owner.api(path + '/' + last + '/run', 'POST', {}, 202)
  const refused = JSON.parse((await over(last)).last!.text)
  assert.match(refused.message, /Only the user sets a time/)
  assert.equal((await tasks()).length, 10)
  assert.equal((await news()).status, 200)
  // Switching it on again counts as well.
  await set('본다', { name: '열하나' })
  const again = await owner.api(path + '/' + (await tasks())[0].id, 'PATCH', { on: true }, 409)
  assert.equal(again.code, 'too_many')
})

for (const agent of ['agy', 'codex'] as const)
  test(`[T3, T4, T5] at its time it works alone and tells what came out (${agent})`, unix, async (t) => {
    const place = await desk(t, at('2026-12-24', '09:39'), agent)
    const { set, tasks, clock, pass, over, news, owner, project, ask, base } = place
    const id = await set([
      ['say', '먼저 볼게요. '],
      ['quiet', ['write_document', { title: '아침 정리', text: '# 오늘\n\n할 일이 셋 있어요.' }]],
      ['say', '오늘은 할 일이 셋이고, 로그인 오류가 가장 급해요.']
    ])
    clock('2026-12-25', '08:58')
    await pass()
    assert.equal((await tasks())[0].last, undefined)
    clock('2026-12-25', '09:00')
    const done = await over(id)
    // Only the end of it is for the person, with what was made.
    assert.equal(done.last!.text, '오늘은 할 일이 셋이고, 로그인 오류가 가장 급해요.')
    assert.deepEqual([done.last!.failed, done.last!.quiet, done.news], [undefined, undefined, true])
    assert.deepEqual(done.last!.links?.map(({ label }) => label), ['아침 정리']) // prettier-ignore
    assert.deepEqual(done.made.map(({ label }) => label), ['아침 정리']) // prettier-ignore
    assert.equal(done.next, '2026-12-28T00:00:00.000Z')
    // It is no part of the conversation until it is told.
    const talk = () => owner.api(project + '/conversation') as Promise<{ text: string }[]>
    const before = (await talk()).length
    const told = await news()
    assert.deepEqual([told.status, told.text], [200, '소식을 들었어요.'])
    const after = await talk()
    assert.deepEqual([after.length, after.at(-1)!.text], [before + 1, '소식을 들었어요.'])
    assert.deepEqual(told.links?.map(({ label }) => label), ['아침 정리']) // prettier-ignore
    assert.equal((await tasks())[0].news, false)
    assert.deepEqual([(await news()).status, (await news()).code], [404, 'no_news'])
    const { said } = await ask([['heard', 0]])
    const heard = said[0].text as string
    assert.match(heard, /2026-12-25 09:0\d/)
    assert.match(heard, /what_came_out.*로그인 오류가 가장 급해요/)
    // The same turn does not come twice, and what it made is taken back like anything else.
    await pass()
    assert.equal((await tasks())[0].last!.at, done.last!.at)
    const documents = async () =>
      ((await owner.api(project + '/documents')) as { title: string }[]).map(({ title }) => title)
    assert.deepEqual(await documents(), ['아침 정리'])
    assert.equal((await ask([['take_back', {}]])).said[0].status, 'result')
    assert.deepEqual(await documents(), [])

    // On Monday it hears what it said the last time, and where that is kept.
    const { task } = (await tasks())[0]
    assert.match(task, /^\[\["say"/)
    await ask([['schedule_task', { id, task: JSON.stringify([['heard', 0]]) }]])
    clock('2026-12-28', '09:00')
    const monday = await over(id, done)
    const { text } = JSON.parse(monday.last!.text) as { text: string }
    assert.match(text, /What you told them the last time, at 2026-12-25 09:0\d: 오늘은 할 일이 셋/)
    assert.match(text, /What you keep for it: “아침 정리” \(turn-/)
    assert.doesNotMatch(text, /It was due at/)
    assert.equal((await owner.api(base + '/apps')).length, 0)
  })

test('[M8] at its time it knows the tastes, and what was put right by hand before', unix, async (t) => {
  // The database looks at a clock of its own when Aibo makes something.
  const { set, owner, path, project, over, ask, ctx, w, p } = await desk(t, Date.now())
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner' } as Actor
  const { memory } = (await memoryOf(ctx, actor).save(
    { title: '돌아보는 글', kind: 'preference', body: '끝낸 것부터 적는다.' },
    { id: p, name: '드래곤' }
  ))!
  const text = '# 끝낸 것\n\n로그인 화면\n\n길게 풀어 쓴 머리말'
  const steps: Step[] = [
    ['quiet', ['write_document', { title: '이번 주', text }]],
    ['whole', 0]
  ]
  const id = await set(steps, { cron: '0 9 31 12 *' })
  const run = async (before?: Task) => {
    await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
    const done = await over(id, before)
    return { done, heard: JSON.parse(done.last!.text).whole as string }
  }
  const first = await run()
  assert.match(first.heard, /\[m1\] 돌아보는 글: 끝낸 것부터 적는다\./)
  assert.doesNotMatch(first.heard, /<by>|\[c1\]/)
  const [link] = first.done.last!.links as { id: string }[]
  assert.deepEqual(await wentAlong(ctx, actor).of(link.id), {
    handed: true,
    memories: [(await memoryOf(ctx, actor).list()).find((m) => m.id === memory.id)],
    corrected: []
  })

  await deeds(ctx, actor).look(link.id)
  t.mock.timers.setTime(Date.now() + 60 * 60_000)
  const page = project + '/documents/' + link.id
  const { revision, title } = await owner.api(page)
  const { snapshot, plainText } = compose('# 끝낸 것\n\n로그인 화면', title)
  await owner.api(page, 'PUT', { revision, snapshot, plainText })
  await ask([['schedule_task', { id, task: JSON.stringify([['whole', 0]]) }]])
  const { heard } = await run(first.done)
  assert.match(heard, /\[c1\] document ‘이번 주’: removed “길게 풀어 쓴 머리말”/)
})

test('[T3] what needs a yes is left, and named', unix, async (t) => {
  const { set, owner, path, over, ask, tasks } = await desk(t, at('2026-12-24', '09:39'))
  const run = async (steps: Step[]) => {
    const { id } = (await tasks())[0]
    await ask([['schedule_task', { id, task: JSON.stringify(steps) }]])
    await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
    return (await over(id)).last!
  }
  await set('본다')
  // The agent itself has to stop when a command is not allowed.
  const pushed = await run([['blocked', 'git push origin main']])
  assert.equal(pushed.text, '이건 허락이 필요해서 거기서 멈췄어요: git push origin main')
  // Nobody sits in front of the screen, so there is nothing to ask and nothing to show.
  for (const step of [
    ['ask', { question: '어느 쪽으로 할까요?', choices: ['가', '나'] }],
    ['open', { place: 'issues' }]
  ] as Step[]) {
    const answer = JSON.parse((await run([step])).text)
    assert.equal(answer.status, 'refused')
    assert.match(answer.message, /The user is not there/)
  }
})

test('[T5] it speaks up only when there is something to say', unix, async (t) => {
  const place = await desk(t, at('2026-12-24', '09:39'))
  const { set, owner, path, over, news, ask, tasks, clock, pass, db } = place
  const run = async (steps: Step[] | string) => {
    const { id } = (await tasks())[0]
    const task = typeof steps === 'string' ? steps : JSON.stringify(steps)
    await ask([['schedule_task', { id, task }]])
    await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
    return over(id)
  }
  const id = await set('본다', { cron: '0 * * * *' })
  for (const word of ['NOTHING', 'NOTHING.', '살펴봤는데 그대로예요.\n\nNOTHING']) {
    const quiet = await run([['say', word]])
    assert.deepEqual([quiet.last!.quiet, quiet.last!.text, quiet.news], [true, '', false])
  }
  assert.equal((await news()).status, 404)

  // What they have not heard yet does not go away because nothing new came of it.
  await run([['say', '마감이 오늘인 이슈가 있어요.']])
  const still = await run([['say', 'NOTHING']])
  assert.deepEqual([still.last!.text, still.news], ['마감이 오늘인 이슈가 있어요.', true])
  const heard = JSON.parse((await run([['heard', 0]])).last!.text).text as string
  assert.match(heard, /They have not heard yet what you had for them at .*: 마감이 오늘인/)
  await news()

  // That it does not work is said the first time.
  const spent = await run([['spent', 3000]])
  assert.deepEqual([spent.last!.failed, spent.news], [true, true])
  assert.match(spent.last!.text, /사용 한도/)
  assert.equal((await run([['spent', 3000]])).news, true)
  assert.equal((await news()).status, 200)
  const again = await run([['spent', 3000]])
  assert.deepEqual([again.last!.failed, again.news], [true, false])
  // Nobody said anything, so nobody is asked to say it again.
  const lost = await run('연결이 끊기는 말')
  assert.deepEqual([lost.last!.failed, lost.last!.text], [true, '연결이 끊겨서 여기서 멈췄어요.'])
  const better = await run([['say', '다시 됐어요.']])
  assert.deepEqual(
    [better.last!.failed, better.last!.text, better.news],
    [undefined, '다시 됐어요.', true]
  )

  // A used-up allowance at its time is no turn that was taken: it is made up for.
  await news()
  await ask([['schedule_task', { id, task: JSON.stringify([['spent', 1200]]) }]])
  clock('2026-12-24', '10:00')
  const held = await over(id, better)
  assert.equal(held.last!.failed, true)
  await db.rows(sql`UPDATE global_app_kv
    SET value_json=REPLACE(value_json,${JSON.stringify('["spent",1200]').slice(1, -1)},${JSON.stringify('["say","이제 됐어요."]').slice(1, -1)})
    WHERE app_id=${id} AND key='scheduled'`)
  clock('2026-12-24', '10:19')
  await pass()
  assert.equal((await tasks())[0].last!.failed, true)
  clock('2026-12-24', '10:21')
  const caught = await over(id, held)
  assert.deepEqual([caught.last!.failed, caught.last!.text], [undefined, '이제 됐어요.'])
  assert.equal(caught.next, '2026-12-24T02:00:00.000Z')
})

test('[K1] what it writes at length keeps one page, however often it runs', unix, async (t) => {
  const { set, ask, owner, path, project, over } = await desk(t, at('2026-12-24', '09:39'))
  const id = await set('본다', { cron: '0 * * * *' })
  const run = async (steps: Step[]) => {
    await ask([['schedule_task', { id, task: JSON.stringify(steps) }]])
    await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
    return over(id)
  }
  const news = (day: string) =>
    '# 아침 소식\n\n' + (day + '에는 새로 나온 것과 고쳐진 것을 하나씩 살펴봤어요. ').repeat(30)
  const pages = async () => {
    const all: { title: string }[] = await owner.api(project + '/documents')
    return all.filter(({ title }) => title === '아침 소식').length
  }

  const first = await run([['say', news('목요일')]])
  assert.deepEqual([first.made.map(({ label }) => label), await pages()], [['아침 소식'], 1])
  const told = JSON.parse((await run([['heard', 0]])).last!.text).text as string
  assert.match(told, /What you keep for it: “아침 소식” \(turn-.*Bring that up to date/)
  // It wrote at length all the same. That is told as it is, and no second page comes of it.
  const second = await run([['say', news('금요일')]])
  assert.match(second.last!.text, /금요일에는/)
  assert.deepEqual([second.made.length, await pages()], [1, 1])
})

test('a reminder needs no model, and is over after it was told', unix, async (t) => {
  const { set, tasks, clock, over, news, pass, ask, owner, path } = await desk(t, at('2026-12-24', '14:50')) // prettier-ignore
  // It does not wait until something longer is done.
  const long = await set([['wait', 60000]], { name: '오래 걸리는 일' })
  await owner.api(path + '/' + long + '/run', 'POST', {}, 202)
  const id = await set('배포가 잘 됐는지 확인할 시간이에요.', {
    name: '배포 확인',
    cron: '0 15 24 12 *',
    once: true,
    remind: true
  })
  const mine = async () => (await tasks()).find((one) => one.id === id)
  assert.equal((await mine())!.next, '2026-12-24T06:00:00.000Z')
  clock('2026-12-24', '15:00')
  const due = await over(id)
  assert.deepEqual([due.last!.text, due.news, due.on, due.next], ['배포가 잘 됐는지 확인할 시간이에요.', true, false, null]) // prettier-ignore
  assert.equal((await news()).text, '소식을 들었어요.')
  const { said } = await ask([['heard', 0]])
  assert.match(said[0].text, /remind_them.*배포가 잘 됐는지/)
  assert.equal((await mine())!.news, false)
  // A day later nobody needs it any more.
  clock('2026-12-25', '15:01')
  await pass()
  assert.equal(await mine(), undefined)
})

test('[P1] news in another language than the voice is to be read, not said aloud', unix, async (t) => {
  const { set, clock, over, owner, base, project, origin } = await desk(t, at('2026-12-24', '14:50'))
  const remind = (words: string, cron: string) =>
    set(words, { name: words, cron, once: true, remind: true })
  const first = await remind('배포를 확인할 시간이에요.', '0 15 24 12 *')
  const second = await remind('회의할 시간이에요.', '0 16 24 12 *')
  const { settings, character } = await owner.api(base + '/desktop')
  await owner.api(base + '/desktop', 'PUT', {
    settings: { ...settings, brain: { agent: 'off', host: 'local' } },
    character
  })
  async function told() {
    const res = await fetch(origin + project + '/companion', {
      method: 'POST',
      headers: {
        origin,
        cookie: owner.cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ action: 'news', id: randomUUID() })
    })
    const frames = (await res.text()).split('\n').filter(Boolean)
    return frames.map((line) => JSON.parse(line)).find((frame) => frame.type === 'speak')
  }
  clock('2026-12-24', '15:00')
  await over(first)
  const same = await told()
  assert.deepEqual([same.text, same.quiet], ['배포를 확인할 시간이에요.', undefined])
  await owner.api(base + '/assistant/speaking', 'PUT', { language: 'ja', subtitles: 'both' })
  clock('2026-12-24', '16:00')
  await over(second)
  const other = await told()
  assert.deepEqual([other.text, other.quiet], ['회의할 시간이에요.', true])
})

test('[T4] what was missed is made up for once, and it knows that it is late', unix, async (t) => {
  const { set, tasks, clock, over, pass } = await desk(t, at('2026-12-24', '09:39'))
  const id = await set([['heard', 0]])
  // The PC was off on Friday, on the weekend and on Monday morning.
  clock('2026-12-28', '13:20')
  const late = await over(id)
  const { text } = JSON.parse(late.last!.text) as { text: string }
  assert.match(text, /It was due at 2026-12-28 09:00 and is only done now, at 2026-12-28 13:20/)
  await pass()
  assert.equal((await tasks())[0].last!.at, late.last!.at)
  assert.equal(late.next, '2026-12-29T00:00:00.000Z')
})

test('[T4] cut off in the middle, it says so and does not start over', unix, async (t) => {
  const { set, tasks, clock, news, until, db, over, owner, path } = await desk(t, at('2026-12-24', '09:39')) // prettier-ignore
  const id = await set([['wait', 60000]])
  clock('2026-12-25', '09:00')
  const kept = async () => {
    const row = await db.one<{ v: string }>(
      sql`SELECT value_json AS v FROM global_app_kv WHERE app_id=${id} AND key='last'`
    )
    return row && JSON.parse(row.v)
  }
  // Until it is over it counts as cut off, but nobody hears that while it is still at it.
  const last = await until(kept, 'it to begin')
  assert.equal(last.text, '앱이 꺼지면서 중간에 끊겼어요.')
  assert.deepEqual([last.failed, last.told], [true, undefined])
  assert.deepEqual((await tasks()).map(({ running, news }) => [running, news]), [[true, false]]) // prettier-ignore
  assert.equal((await news()).status, 404)
  await owner.api(path + '/' + id + '/run', 'POST', {}, 409)
  // Whoever stops it by hand knows that already.
  await owner.api(path + '/' + id + '/run', 'DELETE', undefined, 204)
  const stopped = await over(id)
  assert.deepEqual([stopped.last!.text, stopped.last!.failed, stopped.news], ['멈췄어요.', true, false])
})

test(
  '[T1] what is switched off or changed while it waits its turn is not done as it was',
  unix,
  async (t) => {
    const { set, clock, until, tasks, owner, path, over, ask } = await desk(t, at('2026-12-24', '08:00'))
    const step = (words: string): Step => ['remember', { title: words, kind: 'fact', body: words }]
    const first = await set([['wait', 4000]], { name: '가장 먼저', cron: '0 9 * * *' })
    const off = await set([step('꺼진 일')], { name: '끌 일', cron: '0 9 * * *' })
    const changed = await set([step('옛 내용')], { name: '바꿀 일', cron: '0 9 * * *' })
    clock('2026-12-24', '09:00')
    await until(async () => (await tasks()).filter((x) => x.running).length === 3, 'all three in line')
    await owner.api(path + '/' + off, 'PATCH', { on: false })
    await owner.api(path + '/' + changed, 'PATCH', { on: false })
    await owner.api(path + '/' + changed, 'PATCH', { on: true })
    await over(first)
    await until(async () => (await tasks()).every((x) => !x.running), 'all over')
    assert.deepEqual(
      (await tasks()).filter((x) => x.id !== first).map((x) => x.last),
      [undefined, undefined]
    )
    const { said } = await ask([['recall', { query: '꺼진 옛 내용' }]])
    assert.doesNotMatch(JSON.stringify(said), /## (꺼진 일|옛 내용)/)
  }
)

test(
  '[M5, T1] while nobody is there nothing is forgotten, and no words are put into their mouth',
  unix,
  async (t) => {
    const { data, w, owner, set, path, over } = await desk(t, at('2026-12-24', '09:39'))
    const memory = vault(data, { workspaceId: w, userId: owner.userId })
    const rule = { title: '배포', kind: 'decision' as const, body: '금요일에는 배포하지 않는다.' }
    await memory.save(rule, undefined, { confirmed: true })
    const id = await set([
      ['forget', { title: rule.title }],
      ['remember', { title: '빌드', kind: 'fact', body: '빌드는 금요일에 돈다.' }]
    ])
    await owner.api(path + '/' + id + '/run', 'POST', {}, 202)
    await over(id)
    const kept = await memory.list()
    assert.deepEqual(kept.map((m) => m.title).sort(), ['배포', '빌드'])
    assert.doesNotMatch(kept.find((m) => m.title === '빌드')!.seen.join(), /“|It is time/)
  }
)

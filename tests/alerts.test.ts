import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/main/store'
import { Planner } from '../src/main/planner'
import { Tasks } from '../src/main/tasks'
import { blankEvent, dayTime } from '../src/shared/schedule'
import { workspaceSchema } from '../src/shared/guide'
import type { Alert, AppEvent } from '../src/shared/domain'

const timezone = 'Asia/Seoul'
const ms = (hm: string, day = '2027-01-04') => dayTime(day, hm, timezone)
function setRules(store: Store, fields: object) {
  store.set('settings', {
    ...store.settings,
    timezone,
    workspace: workspaceSchema.parse({ interruptions: fields })
  })
}
test('midnight quiet hours keep only current reminders, even after restarting', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  const owner = store.active
  const alerts: Alert[] = []
  const emit = (e: AppEvent) => {
    if (e.kind === 'alert') alerts.push(e.alert)
  }
  const planner = new Planner(store, emit)
  setRules(store, { calm: true, from: '22:00', until: '08:00' })
  const reminder = (key: string) => ({
    owner,
    key,
    title: key,
    body: '체크',
    target: { view: 'focus' as const }
  })
  planner.send(reminder('before'), ms('21:59'))
  planner.send(reminder('after'), ms('22:00'))
  planner.send(reminder('read'), ms('23:30'))
  planner.alerts('alert:seen', { id: store.list('alerts').find((a) => a.key === 'read')!.id })
  const draft = { ...blankEvent(owner, timezone, '2027-01-04', '23:55'), title: '마감 점검' }
  const saved = planner.save({ draft }).event!
  planner.tick(ms('23:54'))
  planner.change('calendar:delete', { id: saved.id, rev: saved.rev, day: saved.day })
  assert.deepEqual(
    alerts.map((a) => a.title),
    ['before']
  )
  const reopened = new Planner(store, emit)
  reopened.tick(ms('07:59', '2027-01-05'))
  assert.equal(alerts.length, 1)
  reopened.tick(ms('08:00', '2027-01-05'))
  reopened.tick(ms('08:01', '2027-01-05'))
  assert.deepEqual(
    alerts.map((a) => a.title),
    ['before', 'after']
  )
  new Planner(store, emit).tick(ms('09:00', '2027-01-05'))
  assert.equal(alerts.length, 2)
  assert.equal(store.list('alerts').find((a) => a.title === '마감 점검')?.seen, true)
})
test('optional ticket reminder counts only open deadlines and respects focus, time and tool permissions', async (t) => {
  const store = new Store(':memory:')
  const tasks = new Tasks(':memory:')
  t.after(() => {
    tasks.close()
    store.close()
  })
  const owner = store.active
  const alerts: Alert[] = []
  const emit = (e: AppEvent) => {
    if (e.kind === 'alert') alerts.push(e.alert)
  }
  let counts = 0
  const inspect = (day: string) => {
    counts++
    return tasks.deadlines(day)
  }
  const planner = new Planner(store, emit, inspect)
  for (const due of ['2027-01-04', '2027-01-03', '2027-01-05', undefined]) {
    await tasks.invoke('tasks:createBrief', { title: '마감 확인용', due, approved: true })
  }
  const finished = await tasks.invoke('tasks:createBrief', {
    title: '완료할 일',
    due: '2027-01-04',
    approved: true
  })
  await tasks.invoke('tasks:finishBrief', {
    id: finished.id,
    title: finished.title,
    approved: true
  })
  planner.tick(ms('08:59'))
  setRules(store, { deadlines: true, at: '10:00', calm: true, from: '10:00', until: '10:30' })
  planner.tick(ms('09:59'))
  planner.tick(ms('10:02'))
  planner.call = true
  planner.tick(ms('10:30'))
  planner.call = false
  const p = store.profile(owner)
  store.saveProfile({ ...p, tools: p.tools.filter((tool) => tool !== 'tasks') })
  planner.tick(ms('10:31'))
  assert.equal(counts, 0)
  store.saveProfile({ ...store.profile(owner), tools: p.tools })
  planner.tick(ms('10:32'))
  planner.tick(ms('10:33'))
  new Planner(store, emit, inspect).tick(ms('10:50'))
  assert.equal(counts, 1)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0].target.view, 'today')
  assert.equal(alerts[0].body, '오늘 마감 1개 · 기한이 지난 일 1개')
  assert.doesNotMatch(JSON.stringify(alerts), /마감 확인용/)
  planner.tick(ms('11:00', '2027-01-05'))
  assert.equal(alerts[1].body, '오늘 마감 1개 · 기한이 지난 일 2개')
})
test('quiet hour input rejects invalid time or a zero-length interval', () => {
  for (const [from, until] of [
    ['00:00', '00:00'],
    ['25:30', '00:01'],
    ['10:00', '00:60']
  ]) {
    assert.throws(() => workspaceSchema.parse({ interruptions: { calm: true, from, until } }))
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { blankEvent, occurrence } from '../src/shared/schedule'
import { newTaskColumns } from '../src/shared/tasks'
import type { SekaiPreview } from '../src/shared/sekai'
import { fixture, mockTicket } from './sekai-fixture'

const pick = (p: SekaiPreview, i = 0, schedule = true) => ({ key: p.rows[i].key, schedule })
test('preview and selected personal copies preserve original bytes, omit notes and keep Korean due dates in western time zones', async (t) => {
  const source = [
    mockTicket('진행 중인 전시', { state: 'doing' }),
    mockTicket('선택 안 함'),
    mockTicket('지난 정리', { state: 'done', start: '', end: '' }),
    mockTicket('마감만', { day: '', start: '', end: '', state: 'paused' })
  ]
  const f = fixture(t, source)
  const original = readFileSync(f.file)
  const zone = 'America/Los_Angeles'
  f.store.set('settings', { ...f.store.settings, timezone: zone })
  const p = await f.preview()
  assert.equal(p.rows[0].slot?.local, '2027-03-02 15:30–16:45')
  assert.equal(p.rows[0].slot?.original, '2027-03-03 08:30–09:45')
  assert.equal(p.rows[2].slot?.allDay, true)
  assert.equal(p.rows[3].slot, undefined)
  assert.equal(p.rows[3].column, '할 일')
  assert.equal((await f.list()).tasks.length, 0)
  assert.doesNotMatch(JSON.stringify(p), /personal\.json|private|notes/)
  const result = await f.apply(p, [pick(p), pick(p, 2), pick(p, 3, false)])
  assert.deepEqual(result, { tasks: 3, events: 2, resumed: 0, remaining: 0, partial: false })
  const space = await f.list()
  assert.equal(space.tasks.length, 3)
  const columns = space.boards.find((b) => b.id === space.board)!.columns
  const doing = space.tasks.find((task) => task.title === source[0].title)!
  assert.equal(doing.column, columns[1].id)
  assert.equal(doing.assignee, f.store.active)
  assert.equal(doing.notes, '')
  assert.equal(doing.due, '2027-03-07')
  const [done, event] = f.store.list('events')
  assert.equal(done.taskId, space.tasks.find((task) => task.column === columns.at(-1)!.id)!.id)
  assert.equal(done.allDay, true)
  assert.deepEqual(done.done, ['2027-03-03'])
  assert.equal(event.taskId, doing.id)
  assert.equal(event.duration, 75)
  assert.equal(event.reminder, -1)
  assert.equal(event.owner, f.store.active)
  assert.equal(event.zone, 'Asia/Seoul')
  assert.equal(occurrence(event, event.day, zone).time, '15:30')
  assert.deepEqual(readFileSync(f.file), original)
  await assert.rejects(f.apply(p))
  const g = f.restart()
  const listed = await g.preview()
  assert.deepEqual(
    listed.rows.map((row) => row.status),
    ['saved', 'new', 'saved', 'saved']
  )
  await assert.rejects(g.apply(listed, [pick(listed, 0, false)]))
  assert.equal((await g.list()).tasks.length, 3)
})

test('changing the source, active character, task board or timezone invalidates the complete preview before any writes', async (t) => {
  const first = mockTicket('하나'),
    second = mockTicket('둘', { start: '12:00', end: '13:00' })
  const f = fixture(t, [first, second])
  const p = await f.preview()
  f.write([first, { ...second, revision: 2 }])
  await assert.rejects(f.apply(p), /바뀌었거나/)
  const p2 = await f.preview()
  f.write([first, { ...second, project: 'moved' }])
  await assert.rejects(f.apply(p2), /바뀌었거나/)
  const p3 = await f.preview()
  f.store.activate(f.store.list('characters').find((c) => c.id !== f.store.active)!.id)
  await assert.rejects(f.apply(p3), /바뀌었거나/)
  const p4 = await f.preview()
  f.store.set('settings', { ...f.store.settings, timezone: 'Pacific/Honolulu' })
  await assert.rejects(f.apply(p4), /바뀌었거나/)
  const p5 = await f.preview()
  await f.tasks.invoke('tasks:boardSave', {
    name: '새 프로젝트',
    columns: newTaskColumns(),
    color: 1
  })
  await assert.rejects(f.apply(p5), /바뀌었거나/)
  assert.equal((await f.list()).tasks.length, 0)
  assert.equal(f.store.list('events').length, 0)
})

test('fresh overlap blocks calendar writes and cannot be bypassed, user can add only the task instead', async (t) => {
  const f = fixture(t, [mockTicket('일정 충돌')])
  const p = await f.preview()
  f.desk.planner.save({
    draft: {
      ...blankEvent(f.store.active, 'Asia/Seoul', '2027-02-24', '09:30'),
      title: '기존 반복 약속',
      duration: 30,
      repeat: 'weekly'
    }
  })
  await assert.rejects(f.apply(p), /바뀌었거나/)
  assert.equal((await f.list()).tasks.length, 0)
  const next = await f.preview()
  assert.match(next.rows[0].slot?.blocked ?? '', /반복/)
  await assert.rejects(f.apply(next, [pick(next)]))
  const tasksOnly = await f.preview()
  assert.equal((await f.apply(tasksOnly, [pick(tasksOnly, 0, false)])).tasks, 1)
  assert.equal(f.store.list('events').length, 1)
})

test('duplicate choices, repeated names and selected overlaps do not leak partial writes', async (t) => {
  const f = fixture(t, [
    mockTicket('점심'),
    mockTicket('티타임', { start: '09:44', end: '10:10' }),
    mockTicket('점심')
  ])
  const p = await f.preview()
  await assert.rejects(f.apply(p, [pick(p), pick(p)]))
  const p2 = await f.preview()
  await assert.rejects(f.apply(p2, [pick(p2), pick(p2, 1)]), /겹치는/)
  const p3 = await f.preview()
  await assert.rejects(f.apply(p3, [pick(p3), pick(p3, 2, false)]), /마감일/)
  assert.equal((await f.list()).tasks.length, 0)
  const p4 = await f.preview()
  assert.equal((await f.apply(p4, [pick(p4)])).events, 1)
  const p5 = await f.preview()
  assert.equal(p5.rows[2].status, 'duplicate')
  assert.match(p5.rows[1].slot?.blocked ?? '', /겹쳐요/)
})

test('calendar transaction failure leaves a resumable task, recovers once after restart, and never resurrects removed copies', async (t) => {
  const f = fixture(t, [
    mockTicket('한 번만'),
    mockTicket('이후', { start: '11:00', end: '12:00' })
  ])
  const p = await f.preview()
  f.store.db.exec(
    "CREATE TRIGGER blocked BEFORE INSERT ON records WHEN NEW.kind='events' BEGIN SELECT RAISE(ABORT,'test-only'); END;"
  )
  assert.deepEqual(await f.apply(p), {
    tasks: 1,
    events: 0,
    resumed: 0,
    remaining: 2,
    partial: true
  })
  assert.equal((await f.list()).tasks.length, 1)
  assert.equal(f.store.list('events').length, 0)
  f.store.db.exec('DROP TRIGGER blocked')
  const g = f.restart()
  const pending = await g.preview()
  assert.deepEqual(
    pending.rows.map((r) => r.status),
    ['resume', 'new']
  )
  assert.deepEqual(await g.apply(pending), {
    tasks: 1,
    events: 2,
    resumed: 1,
    remaining: 0,
    partial: false
  })
  const space = await g.list()
  assert.equal(space.tasks.length, 2)
  const first = space.tasks[0]
  await g.tasks.invoke('tasks:archive', { id: first.id, rev: first.rev, archived: true })
  await g.tasks.invoke('tasks:delete', { id: first.id, rev: first.rev + 1, approved: true })
  assert.deepEqual(
    (await g.preview()).rows.map((r) => r.status),
    ['saved', 'saved']
  )
  assert.equal((await g.list()).tasks.length, 1)
})
test('moving a partial task or revising its source prevents stale retries', async (t) => {
  const ticket = mockTicket('편집을 지켜요')
  const f = fixture(t, [ticket])
  f.desk.planner.save = () => {
    throw Error('mock I/O')
  }
  assert.equal((await f.apply(await f.preview())).partial, true)
  f.write([{ ...ticket, start: '08:20' }])
  assert.equal((await f.preview()).rows[0].status, 'changed')
  f.write([ticket])
  const pending = await f.preview()
  const [item] = (await f.list()).tasks
  await f.tasks.invoke('tasks:archive', { id: item.id, rev: item.rev, archived: true })
  await assert.rejects(f.apply(pending))
  assert.equal((await f.preview()).rows[0].status, 'changed')
  assert.equal((await f.list()).tasks.length, 1)
  assert.equal(f.store.list('events').length, 0)
})
test('permission checks, strict request shape, superseded previews, TTL and concurrent duplicate apply', async (t) => {
  const f = fixture(t, [mockTicket('안전한 선택')])
  const old = await f.preview()
  const current = await f.preview()
  await assert.rejects(f.apply(old))
  await assert.rejects(
    f.sekai.invoke('sekai:apply', {
      approved: true,
      token: current.token,
      rows: [{ ...pick(current), title: 'edited' }]
    })
  )
  await assert.rejects(
    f.sekai.invoke('sekai:apply', { approved: false, token: current.token, rows: [pick(current)] })
  )
  const clock = t.mock.method(Date, 'now', () => current.expires + 1)
  await assert.rejects(f.apply(current))
  clock.mock.restore()
  const who = f.store.profile(f.store.active)
  f.store.saveProfile({ ...who, tools: who.tools.filter((tool) => tool !== 'schedule') })
  const blocked = await f.preview()
  assert.match(blocked.rows[0].slot?.blocked ?? '', /도구/)
  await assert.rejects(f.apply(blocked, [pick(blocked)]))
  const ok = await f.preview()
  const outcomes = await Promise.allSettled([f.apply(ok), f.apply(ok)])
  assert.deepEqual(outcomes.map((o) => o.status).sort(), ['fulfilled', 'rejected'])
  assert.equal((await f.list()).tasks.length, 1)
  assert.equal(f.store.list('events').length, 0)
  f.store.saveProfile({ ...who, tools: [] })
  await assert.rejects(f.preview(), /할 일 도구/)
  await assert.rejects(f.sekai.invoke('sekai:unexpected', { id: randomUUID() }))
})

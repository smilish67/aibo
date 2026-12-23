import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { IssueState } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

async function setup(t: TestContext) {
  await standIn(t)
  const app = await live(t, [installWork, installCharacters, installDesk, installAssistant])
  const { owner, project, p, w, db } = app
  async function find(wanted: object) {
    const answer = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      blockIds: [],
      prompt: JSON.stringify([['find', wanted]])
    })
    return JSON.parse(answer.text.split('\n')[0]) as { status: string }
  }
  const page = async (wanted: object) => {
    const answer = await find(wanted)
    return 'page' in answer ? String(answer.page) : ''
  }
  const titles = async (wanted: object) =>
    [...(await page(wanted)).matchAll(/^DR-\d+ (.*?) · /gm)].map((match) => match[1]).sort()
  const add = (title: string, body: object = {}) =>
    owner.api(project + '/issues', 'POST', { title, ...body })
  async function join(name: string) {
    const id = randomUUID()
    await db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${id},${id + '@example.invalid'},${name},'!')`
    )
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${id},'member')`
    )
    return id
  }
  return { ...app, find, page, titles, add, join }
}

test('days follow the configured time zone, weeks begin on Monday and what is put away stays away', async (t) => {
  const { titles, find, add, join, owner, project, base, db } = await setup(t)
  const states: IssueState[] = await owner.api(project + '/states')
  const state = (group: string) => states.find((s) => s.stateGroup === group)!.id
  const mate = await join('지은')
  await add('지난주', { dueDate: '2026-12-27' })
  const shared = await add('공동', {
    dueDate: '2026-12-28',
    assigneeIds: [mate, owner.userId],
    priority: 'high'
  })
  const single = await add('단독', {
    dueDate: '2026-12-29',
    assigneeIds: [owner.userId],
    priority: 'urgent'
  })
  await add('일요일', { dueDate: '2027-01-03' })
  await add('다음 월요일', { dueDate: '2027-01-04' })
  await add('다음 일요일', { dueDate: '2027-01-10', assigneeIds: [mate] })
  await add('다다음 주', { dueDate: '2027-01-11', assigneeIds: [mate] })
  await add('미정')
  await add('끝남', {
    dueDate: '2026-12-27',
    assigneeIds: [owner.userId],
    stateId: state('completed')
  })
  const archived = await add('보관', { dueDate: '2026-12-28' })
  await owner.api(base + '/issues/' + archived.id, 'PATCH', { archived: true })
  const binned = await add('휴지통', { dueDate: '2026-12-28' })
  await owner.api(base + '/issues/' + binned.id, 'DELETE')

  const previous = process.env.AIBO_TIMEZONE
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = previous
  })
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:30:00Z') })
  assert.deepEqual(await titles({ due: 'today' }), ['공동'])
  assert.deepEqual(await titles({ due: 'tomorrow' }), ['단독'])
  assert.deepEqual(await titles({ due: 'this_week' }), ['공동', '단독', '일요일'])
  assert.deepEqual(await titles({ due: 'next_week' }), ['다음 월요일', '다음 일요일'])
  assert.deepEqual(await titles({ due: 'overdue' }), ['지난주'])
  assert.deepEqual(await titles({ due: 'none' }), ['미정'])
  assert.deepEqual(await titles({ assignee: 'nobody' }), ['다음 월요일', '미정', '일요일', '지난주'])
  assert.deepEqual(await titles({ priority: ['urgent', 'high'] }), ['공동', '단독'])
  assert.deepEqual(await titles({ state: 'completed' }), ['끝남'])
  // Assignments from earlier versions name only one of the two places.
  await db.rows(sql`DELETE FROM issue_assignees WHERE issue_id=${single.id}`)
  await db.rows(sql`UPDATE issues SET assignee_id=NULL WHERE id=${shared.id}`)
  assert.deepEqual(await titles({ assignee: 'me' }), ['공동', '단독'])
  process.env.AIBO_TIMEZONE = 'America/Los_Angeles'
  assert.deepEqual(await titles({ due: 'today' }), ['지난주'])

  for (const wrong of [{ due: 'nonsense' }, { due: '2029-02-29' }, { projectId: 'elsewhere' }])
    assert.equal((await find(wrong)).status, 'refused')
})

test('R1: somebody who is no longer a member is named nowhere', async (t) => {
  const { page, add, join, owner, base } = await setup(t)
  const mate = await join('다은')
  await add('원고', { assigneeIds: [owner.userId, mate] })
  assert.match(await page({ words: '원고' }), /다은/)
  await owner.api(base + '/members/' + mate, 'DELETE')
  const line = await page({ words: '원고' })
  assert.doesNotMatch(line, /다은/)
  // It stays visible that the issue still belongs to somebody.
  assert.match(line, /somebody who left/)
})

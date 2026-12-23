import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { parseCall, type Arguments } from '../src/assistant/toolkit.ts'
import { issueFields } from '../src/assistant/issue-fields.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

const read = (fields?: Arguments<'inspect'>['fields'], target = 'visible') => ({
  name: 'inspect' as const,
  args: { target, fields }
})
function edit(values: Omit<Arguments<'update'>, 'target'>, target = 'visible') {
  return { name: 'update' as const, args: { target, ...values } }
}
async function setup(t: TestContext) {
  const f = await fixture(t, [installWork], undefined, process.env.TEST_DATABASE_URL)
  const { app, actor, base, p, ctx } = f
  async function api(
    path: string,
    body?: Record<string, unknown>,
    method: 'POST' | 'PATCH' | 'DELETE' | 'GET' = body ? 'POST' : 'GET'
  ) {
    const res = await app.inject({ method, url: base + path, payload: body })
    assert.equal(res.statusCode, 200)
    return res.json()
  }
  const create = (data = {}) => api('/projects/' + p + '/issues', { title: '비공개 원문', ...data })
  const ask = (call: Parameters<typeof issueFields>[3], id?: string) =>
    issueFields(ctx, actor, p, call, { visible: id })
  return { ...f, api, create, ask }
}

test('Only requested fields come from the selected issue and current workspace members', async (t) => {
  const { ask, create, db, u, w, api } = await setup(t)
  const member = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES (${member},${member + '@example.invalid'},${'다은 test@example.invalid ' + member},'!')`
  )
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (${w},${member},'member')`
  )
  const a = await create({
    assigneeIds: [u, member],
    dueDate: '2028-02-29',
    priority: 'urgent',
    descriptionMd: '숨긴 설명'
  })
  await api('/issues/' + a.id + '/comments', { bodyMd: '마지막 댓글' })
  const who = await ask(read(['assignee']), a.id)
  assert.match(who!.text, /Owner/)
  assert.match(who!.text, /다은/)
  assert.deepEqual(await ask(read(['assignee']), a.id), who)
  assert.doesNotMatch(JSON.stringify(who), /비공개|숨긴|댓글|@|우선순위|마감일/)
  for (const id of [member, u, a.id]) assert.ok(!who!.text.includes(id))
  const b = await create()
  const pair = await ask(read(['dueDate', 'priority']), a.id)
  assert.match(pair!.text, /2028-02-29/)
  assert.match(pair!.text, /긴급/)
  assert.doesNotMatch(pair!.text, /담당자/)
  const all = await ask(read(undefined, a.issueKey.toLowerCase()), b.id)
  assert.match(all!.text, /백로그.*Owner.*다은.*2028-02-29.*긴급/s)
  assert.deepEqual(all!.links, [{ kind: 'issue', id: a.id, label: a.issueKey }])
  assert.match((await ask(read(['assignee', 'dueDate', 'priority']), b.id))!.text, /미지정.*미정.*없음/s)
  await db.rows(sql`DELETE FROM workspace_members WHERE workspace_id=${w} AND user_id=${member}`)
  assert.doesNotMatch((await ask(read(['assignee']), a.id))!.text, /다은/)
})

test('Direct edits go through Tier 1 and the ordinary issue transaction once per change', async (t) => {
  const { ask, create, api, u, events, ctx, p } = await setup(t)
  const a = await create({ assigneeId: u })
  const b = await create()
  const path = '/issues/' + a.id
  events.length = 0
  const guard = t.mock.method(ctx.security, 'guard')
  const first = await ask(edit({ priority: 'high' }, a.issueKey), b.id)
  assert.deepEqual(first?.links, [{ kind: 'issue', id: a.id, label: a.issueKey }])
  assert.match(first!.text, /높음/)
  assert.match((await ask(edit({ priority: 'high' }), a.id))!.text, /이미/)
  assert.equal((await api('/issues/' + b.id)).priority, 'none')
  await ask(edit({ dueDate: '2028-02-29' }), a.id)
  const saved = await api(path)
  assert.deepEqual(saved.assigneeIds, [u])
  assert.equal(saved.priority, 'high')
  assert.equal(saved.dueDate, '2028-02-29')
  await ask(edit({ dueDate: null }), a.id)
  await ask(edit({ priority: 'none' }, a.issueKey))
  assert.equal((await api(path)).dueDate, null)
  assert.equal((await api(path)).priority, 'none')
  const history = await api(path + '/activity')
  assert.equal(history.length, 5)
  for (const changes of [
    { priority: ['none', 'high'] },
    { dueDate: [null, '2028-02-29'] },
    { dueDate: ['2028-02-29', null] },
    { priority: ['high', 'none'] }
  ])
    assert.ok(
      history.some(
        (entry: (typeof history)[number]) =>
          entry.actorId === u && JSON.stringify(entry.changes) === JSON.stringify(changes)
      )
    )
  assert.equal(guard.mock.callCount(), 4)
  for (const {
    arguments: [, input]
  } of guard.mock.calls) {
    assert.equal(input.tier, 1)
    assert.equal(input.projectId, p)
  }
  assert.deepEqual(events, Array(4).fill({ type: 'issue:changed', issueId: a.id, projectId: p }))
})

test('Civil dates follow the configured time zone and Monday-based weeks across years', async (t) => {
  const { ask, create, api } = await setup(t)
  const a = await create()
  const previous = process.env.AIBO_TIMEZONE
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = previous
  })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:01:00Z') })
  for (const [when, date] of [
    ['today', '2026-12-28'],
    ['tomorrow', '2026-12-29'],
    ['2027-01-01', '2027-01-01'],
    ['2027-01-04', '2027-01-04']
  ]) {
    const answer = await ask(edit({ dueDate: when }), a.id)
    assert.ok(answer?.text.includes(date))
    assert.equal((await api('/issues/' + a.id)).dueDate, date)
  }
})

test('Out of scope, conflicting and ungrounded argument sets are rejected before editing', () => {
  for (const args of [
    {},
    { priority: 'wrong' },
    { dueDate: '2020-13-33' },
    { dueDate: 'today', priority: 'low' },
    { dueDate: null, actor: 'other' },
    { state: 'completed', target: 'AA-0' },
    { priority: 'high', evidence: 'elsewhere' }
  ])
    assert.equal(parseCall('update', { target: 'visible', ...args }), undefined)
})
test('Explain invalid values, archive and conflicting edits without overwriting a human change', async (t) => {
  const { ask, create, api, ctx, events } = await setup(t)
  const a = await create({ startDate: '2029-01-01' })
  const path = '/issues/' + a.id
  events.length = 0
  for (const date of ['2029-02-29', '2030-13-01', '2029-1-5'])
    assert.equal(parseCall('update', edit({ dueDate: date }).args), undefined)
  assert.match((await ask(edit({ dueDate: '2028-12-31' }), a.id))!.text, /시작일/)
  assert.equal(parseCall('update', { priority: 'bad', target: 'visible' }), undefined)
  assert.deepEqual(events, [])
  const prompt = edit({ priority: 'urgent' })
  ctx.security.guard = async () => {
    await api(path, { priority: 'low' }, 'PATCH')
  }
  assert.match((await ask(prompt, a.id))!.text, /저장하지/)
  assert.equal((await api(path)).priority, 'low')
  assert.equal(events.length, 1)
  await api(path, { archived: true }, 'PATCH')
  assert.match((await ask(prompt, a.id))!.text, /보관/)
  assert.equal((await api(path)).priority, 'low')
})

test('Recheck membership at read and under the write lock, scope targets and ignore trash', async (t) => {
  const { ask, create, api, ctx, db, u, w, actor } = await setup(t)
  const a = await create({ priority: 'high' })
  const other = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${other},${w},'AA','다른 프로젝트')`
  )
  const query = read(['priority'])
  assert.equal((await issueFields(ctx, actor, other, query, { visible: a.id }))?.links, undefined)
  const trashed = await create()
  await api('/issues/' + trashed.id, undefined, 'DELETE')
  assert.equal((await ask(read(['assignee'], trashed.issueKey), a.id))?.links, undefined)
  ctx.security.guard = async () => {
    await db.rows(
      sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`
    )
  }
  await assert.rejects(ask(edit({ priority: 'low' }), a.id), { statusCode: 403 })
  assert.equal((await api('/issues/' + a.id)).priority, 'high')
  await db.rows(sql`DELETE FROM workspace_members WHERE workspace_id=${w} AND user_id=${u}`)
  await assert.rejects(ask(query, a.id), { statusCode: 403 })
})

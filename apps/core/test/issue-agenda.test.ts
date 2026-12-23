import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { IssueState } from '@aibo/protocol'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { parseCall, type Arguments } from '../src/assistant/toolkit.ts'
import { issueAgenda } from '../src/assistant/issue-agenda.ts'
import type { Context } from '../src/contract.ts'
import { membership } from '../src/security/identity.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'aibo-agenda-'))
  const db = await connect(process.env.TEST_DATABASE_URL ?? 'sqlite::memory:')
  let ctx!: Context
  const app = await createApp(
    db,
    [
      installSecurity,
      installWork,
      async (c) => {
        ctx = c
      }
    ],
    dir
  )
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  async function account(name: string) {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, email: randomUUID() + '@example.invalid', password: randomUUID() }
    })
    assert.equal(reg.statusCode, 200)
    const cookie = reg.cookies[0]
    async function api(
      url: string,
      payload?: object,
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = payload ? 'POST' : 'GET'
    ) {
      const res = await app.inject({ method, url, payload, cookies: { [cookie.name]: cookie.value } })
      assert.equal(res.statusCode, 200, method + ' ' + url)
      return res.json()
    }
    const principal = await api('/api/auth/me')
    const w: string = (await api('/api/workspaces'))[0].id
    return { api, w, principal, id: principal.user.id as string }
  }
  const owner = await account('관리자')
  const me = await account('담당자')
  const { api, w } = owner
  const base = '/api/workspaces/' + w
  await api(base + '/invites', { userId: me.id })
  const project = async (name: string) => (await api(base + '/projects', { name })).id as string
  const p = await project('기획')
  const root = base + '/projects/' + p
  const actor = await membership(db, me.principal, w, false, p)
  const list = (q: Arguments<'briefing'>, start?: number) => issueAgenda(ctx, actor, p, q, start)
  const add = (title: string, data: object = {}) => api(root + '/issues', { title, ...data })
  return { api, ctx, actor, base, root, project, owner, me, add, list }
}

test('Calendar days and Monday–Sunday ranges combine with assignment, status and priority', async (t) => {
  const { api, root, owner, me, add, list, base, ctx } = await setup(t)
  const states: IssueState[] = await api(root + '/states')
  const state = (group: string) => states.find((s) => s.stateGroup === group)!.id
  assert.equal((await list({})).total, 0)
  await add('지난주', { dueDate: '2026-12-27' })
  const shared = await add('공동', {
    dueDate: '2026-12-28',
    assigneeIds: [owner.id, me.id],
    stateId: state('started'),
    priority: 'high',
    descriptionMd: '본문은 제외'
  })
  const single = await add('단독', { dueDate: '2026-12-29', assigneeId: me.id, priority: 'urgent' })
  await add('일요일', { dueDate: '2027-01-03' })
  await add('다음 월요일', { dueDate: '2027-01-04' })
  await add('다음 일요일', { dueDate: '2027-01-10', assigneeId: owner.id })
  await add('다다음 주', { dueDate: '2027-01-11', assigneeId: owner.id })
  await add('미정', { priority: 'low' })
  for (const group of ['completed', 'cancelled'])
    await add(group, {
      stateId: state(group),
      dueDate: '2026-12-28',
      assigneeId: me.id,
      priority: 'urgent'
    })
  const archived = await add('보관')
  await api(base + '/issues/' + archived.id, { archived: true }, 'PATCH')
  const trashed = await add('휴지통')
  await api(base + '/issues/' + trashed.id, undefined, 'DELETE')

  const prev = process.env.AIBO_TIMEZONE
  t.after(() => {
    if (prev === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = prev
  })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:30:00Z') })
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  const titles = async (query: Arguments<'briefing'>) => (await list(query)).rows.map((r) => r.title)
  const today = await list({ assignee: 'mine', due: 'today' })
  assert.match(today.label, /2026-12-28/)
  assert.deepEqual(today.rows, [
    {
      id: shared.id,
      key: shared.issueKey,
      title: '공동',
      state: '진행 중',
      dueDate: '2026-12-28',
      priority: 'high'
    }
  ])
  assert.deepEqual(await titles({ due: 'tomorrow' }), ['단독'])
  assert.deepEqual(await titles({ due: 'week', assignee: 'mine' }), ['공동', '단독'])
  assert.deepEqual(await titles({ due: 'week' }), ['공동', '단독', '일요일'])
  assert.deepEqual(await titles({ due: 'nextWeek' }), ['다음 월요일', '다음 일요일'])
  assert.match((await list({ due: 'nextWeek' })).label, /2027-01-04.*2027-01-10/)
  assert.deepEqual(await titles({ due: 'overdue' }), ['지난주'])
  assert.deepEqual(await titles({ assignee: 'unassigned' }), ['지난주', '일요일', '다음 월요일', '미정'])
  assert.deepEqual(await titles({ due: 'undated' }), ['미정'])
  assert.deepEqual(await titles({ state: 'completed' }), ['completed'])
  assert.deepEqual(await titles({ state: 'cancelled' }), ['cancelled'])
  assert.deepEqual(await titles({ state: 'started' }), ['공동'])
  assert.deepEqual(await titles({ priority: 'highOrUrgent' }), ['공동', '단독'])
  assert.deepEqual(await titles({ due: 'week', assignee: 'unassigned' }), ['일요일'])
  assert.deepEqual(await titles({ due: 'today', state: 'started', assignee: 'mine' }), ['공동'])
  assert.deepEqual(await titles({ due: '2026-12-28', assignee: 'mine' }), ['공동'])
  assert.deepEqual(await titles({ due: 'tomorrow', format: 'speech' }), ['단독'])
  assert.equal((await list({})).total, 8)
  // Exercise both legacy primary-only assignments and links without a primary.
  const { db } = ctx
  await db.rows(sql`DELETE FROM issue_assignees WHERE issue_id=${single.id}`)
  await db.rows(sql`UPDATE issues SET assignee_id=NULL WHERE id=${shared.id}`)
  assert.deepEqual(await titles({ assignee: 'mine' }), ['공동', '단독'])
  assert.equal((await list({ state: 'all' })).total, 10)
  assert.equal((await list({ state: 'all' })).total, 10)
  assert.equal((await list({ state: 'open' })).total, 8)
  assert.equal((await list({ state: 'backlog' })).total, 7)
  assert.deepEqual(await titles({ state: 'started' }), ['공동'])
  assert.deepEqual(await titles({ state: 'unstarted' }), [])
  assert.deepEqual(await titles({ state: 'completed' }), ['completed'])
  assert.deepEqual(await titles({ state: 'cancelled' }), ['cancelled'])
  assert.deepEqual(await titles({ due: 'today', assignee: 'unassigned' }), [])
  process.env.AIBO_TIMEZONE = 'America/Los_Angeles'
  assert.deepEqual(await titles({ due: 'today' }), ['지난주'])
  assert.deepEqual(await titles({ due: 'nextWeek' }), ['공동', '단독', '일요일'])
})

test('Stable pages keep the full count and respect current project and membership', async (t) => {
  const { list, api, base, me, add, project, actor, ctx } = await setup(t)
  const other = await project('다른 프로젝트')
  await api(base + '/projects/' + other + '/issues', { title: '별도', assigneeId: me.id })
  for (let i = 1; i <= 15; i++) await add(String(i), { assigneeId: me.id })
  const first = await list({})
  assert.equal(first.total, 15)
  assert.equal(first.start, 1)
  assert.deepEqual(
    first.rows.map((r) => r.title),
    Array.from({ length: 12 }, (_, i) => String(i + 1))
  )
  const last = await list({ start: 13, assignee: 'mine' })
  assert.equal(last.total, 15)
  assert.equal(last.start, 13)
  assert.deepEqual(
    last.rows.map((r) => r.title),
    ['13', '14', '15']
  )
  assert.deepEqual((await list({ start: 13 })).rows, last.rows)
  assert.deepEqual(await list({ start: 2, assignee: 'mine' }, 13), last)
  assert.deepEqual(await list({ assignee: 'mine' }, 16), { ...last, start: 16, rows: [] })
  for (const offset of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(parseCall('briefing', { start: offset }), undefined)
  const foreign = await issueAgenda(ctx, { ...actor, workspaceId: me.w }, other, {})
  assert.ok(foreign && 'total' in foreign && foreign.total === 0)
  await ctx.db.rows(sql`UPDATE projects SET archived_at='2026-12-01' WHERE id=${other}`)
  const archived = await issueAgenda(ctx, actor, other, {})
  assert.ok(archived && 'total' in archived && archived.total === 0)
  await api(base + '/members/' + me.id, undefined, 'DELETE')
  assert.equal((await list({})).total, 0)
})

test('Unknown and conflicting scope cannot widen a structured query', () => {
  for (const q of [
    { due: 'nonsense' },
    { projectId: 'elsewhere' },
    { assignee: 'someone' },
    { priority: 'maximum' },
    { state: ['completed', 'started'] },
    { start: 0 },
    { due: '2029-02-29' }
  ])
    assert.equal(parseCall('briefing', q), undefined)
})

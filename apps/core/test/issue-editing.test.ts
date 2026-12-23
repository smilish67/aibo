import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { writeIssues } from '../src/assistant/issue-tools.ts'
import type { IssueWish } from '../src/assistant/tools/issues.ts'
import { installWork } from '../src/work/index.ts'
import { createIssue } from '../src/work/issues.ts'
import { fixture } from './fixture.ts'

async function setup(t: TestContext) {
  const f = await fixture(t, [installWork], undefined, process.env.TEST_DATABASE_URL)
  const { app, actor, base, p, ctx } = f
  async function api(path: string, body?: object, method = body ? 'POST' : 'GET') {
    const response = await app.inject({
      method: method as 'GET' | 'POST' | 'PATCH',
      url: base + path,
      payload: body
    })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const create = (body = {}) => api('/projects/' + p + '/issues', { title: '원문', ...body })
  const write = async (wish: IssueWish) => {
    const { observation } = await writeIssues(ctx, actor, p, [wish], { undoable: () => {} })
    return { status: observation.status, text: String(observation.text) }
  }
  return { ...f, api, create, write }
}

test('one change is saved once through the ordinary issue transaction', async (t) => {
  const { api, create, write, ctx, events, p, u } = await setup(t)
  const issue = await create()
  events.length = 0
  const guard = t.mock.method(ctx.security, 'guard')
  await write({ key: issue.issueKey, priority: 'high' })
  assert.match((await write({ key: issue.issueKey, priority: 'high' })).text, /it was like that/)
  const history = await api('/issues/' + issue.id + '/activity')
  assert.deepEqual(
    history.map((entry: { actorId: string; changes: object }) => [entry.actorId, entry.changes]),
    [
      [u, { created: true }],
      [u, { priority: ['none', 'high'] }]
    ]
  )
  assert.ok(
    guard.mock.calls.every(({ arguments: [, input] }) => input.tier === 1 && input.projectId === p)
  )
  assert.deepEqual(events, [{ type: 'issue:changed', issueId: issue.id, projectId: p }])
})

test('a change made at the same moment by somebody else is not written over', async (t) => {
  const { api, create, write, ctx } = await setup(t)
  const issue = await create()
  const publish = ctx.security.publish
  // A new label is announced after the issue was looked up and before it is saved.
  ctx.security.publish = async (to, event) => {
    ctx.security.publish = publish
    await api('/issues/' + issue.id, { priority: 'low' }, 'PATCH')
    await publish(to, event)
  }
  const said = await write({ key: issue.issueKey, priority: 'urgent', labels: ['새 라벨'] })
  assert.equal(said.status, 'refused')
  assert.match(said.text, /Somebody changed it/)
  assert.equal((await api('/issues/' + issue.id)).priority, 'low')
  assert.deepEqual(await api('/projects/' + issue.projectId + '/labels'), [])
})

test('a right that ends while a change is under way ends the change, and other projects stay out', async (t) => {
  const { api, create, write, ctx, db, actor, u, w } = await setup(t)
  const priority = async (id: string) =>
    (await db.one<{ priority: string }>(sql`SELECT priority FROM issues WHERE id=${id}`))?.priority
  const issue = await create({ priority: 'high' })
  const other = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${other},${w},'AA','다른 곳')`
  )
  const foreign = await db.transaction((tx) => createIssue(tx, actor, other, { title: '남의 일' }))
  assert.match(
    (await write({ key: foreign.issueKey, priority: 'low' })).text,
    /There is no issue AA-1 in this project/
  )
  assert.equal(await priority(foreign.id), 'none')
  ctx.security.guard = async () => {
    await db.rows(
      sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`
    )
  }
  assert.equal((await write({ key: issue.issueKey, priority: 'low' })).status, 'refused')
  assert.equal(await priority(issue.id), 'high')
  await assert.rejects(write({ key: issue.issueKey, priority: 'low' }), { statusCode: 403 })
})

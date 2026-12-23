import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { type AssistantSubject, type InstructionResult } from '@aibo/protocol'
import { fixture } from './fixture.ts'
import type { Decision } from '../src/assistant/toolkit.ts'
import { assistant } from '../src/assistant/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { localDay } from '../src/apps/clock.ts'
import { sql } from '../db/connect.ts'

const todayList: Decision = { name: 'briefing', args: { due: 'today', format: 'report' } }
const nextPage: Decision = { name: 'next', args: {} }
const secondItem: Decision = { name: 'position', args: { index: 2 } }
const firstItem: Decision = { name: 'position', args: { index: 1 } }
async function setup(t: TestContext) {
  let decision: Decision | null = null
  const prompts: string[] = []
  const f = await fixture(
    t,
    [
      installWork,
      installDesk,
      assistant(
        {},
        async (_a, d) => {
          prompts.push(JSON.stringify(d))
          return '일반 대화'
        },
        async () => decision
      )
    ],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const { app, p, base } = f
  const root = base + '/projects/' + p
  async function call(url: string, data?: object, method = data ? 'POST' : 'GET') {
    const res = await app.inject({
      method: method as 'POST' | 'GET' | 'PATCH' | 'DELETE',
      url,
      payload: data
    })
    assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body)
    return res.body ? res.json() : null
  }
  async function ask(
    planned: Decision | null,
    options: { subject?: AssistantSubject; area?: string; id?: string; prompt?: string } = {}
  ) {
    decision = planned
    const prompt = options.prompt ?? '프로젝트 작업 요청'
    return call(root + '/instructions' + (options.area ? '?area=' + options.area : ''), {
      id: options.id ?? randomUUID(),
      projectId: p,
      prompt,
      subject: options.subject
    }) as Promise<InstructionResult>
  }
  const today = localDay(new Date())
  const add = (title: string, details: object = {}) =>
    call(root + '/issues', { title, dueDate: today, ...details })
  const board = () => call(root + '/board')
  return { ...f, call, ask, root, add, today, board, prompts }
}

test('T2.1 · the answer uses the visible issue, a direct key wins, and only an explicit single-target edit changes the record', async (t) => {
  const { ask, add, call, base, actor, today, prompts, db } = await setup(t)
  const first = await add('검수', { assigneeIds: [actor.user.id], priority: 'urgent' })
  const other = await add('검수', { priority: 'low', dueDate: null })
  const subject = { kind: 'issue' as const, id: first.id }
  const answers = await ask(
    { name: 'inspect', args: { target: 'visible', fields: ['assignee'] } },
    { subject }
  )
  assert.match(answers.text, /Owner/)
  assert.doesNotMatch(answers.text, /@|example.invalid/)
  assert.equal(answers.links?.[0].kind, 'issue')
  const due = await ask(
    { name: 'inspect', args: { target: 'visible', fields: ['dueDate', 'priority'] } },
    { subject }
  )
  assert.ok(due.text.includes(today))
  assert.match(due.text, /긴급/)
  const specific = await ask(
    { name: 'update', args: { target: other.issueKey, priority: 'high' } },
    { subject }
  )
  assert.equal(specific.links?.[0]?.kind === 'issue' && specific.links[0].id, other.id)
  const getIssue = (id: string) => call(base + '/issues/' + id)
  assert.equal((await getIssue(first.id)).priority, 'urgent')
  assert.equal((await getIssue(other.id)).priority, 'high')
  const id = randomUUID()
  const request: Decision = { name: 'update', args: { target: 'visible', dueDate: 'tomorrow' } }
  const result = await ask(request, { subject, id })
  assert.deepEqual(await ask(request, { subject, id }), result)
  const expected = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10)
  assert.equal((await getIssue(first.id)).dueDate, expected)
  const history = await db.rows<{ changes_json: string }>(
    sql`SELECT changes_json FROM issue_activity WHERE issue_id=${first.id}`
  )
  assert.equal(history.filter((r) => JSON.parse(r.changes_json).dueDate).length, 1)
  assert.equal(prompts.length, 0)
  for (const text of [
    '이 이슈 마감일을 오늘로 바꾸지 마',
    '“이 이슈 마감일을 오늘로 바꿔 줘” 문장을 번역해 줘',
    '그거 오늘로 바꿔 줘',
    'ㅇㅇ'
  ])
    await ask(null, { prompt: text })
  assert.equal((await getIssue(first.id)).dueDate, expected)
})

test('T2.1 · my due work is not the first eight project issues and speech never writes a report', async (t) => {
  const { ask, add, board, actor, prompts } = await setup(t)
  const mine = await add('오늘 검토할 원고', { assigneeIds: [actor.user.id] })
  for (let n = 0; n < 9; n++) await add('다른 사람의 작업 ' + n, { priority: 'urgent' })
  await add('마감 미정', { assigneeIds: [actor.user.id], dueDate: null })
  const answer = await ask({ name: 'briefing', args: { assignee: 'mine', due: 'today' } })
  assert.equal(answer.links?.length, 1)
  assert.equal(answer.links?.[0].kind === 'issue' && answer.links[0].id, mine.id)
  assert.match(answer.text, /오늘 검토할 원고/)
  const short = await ask({ name: 'briefing', args: { format: 'speech', due: 'today' } })
  assert.match(short.text, /10건/)
  assert.equal(short.text.split('\n').length, 1)
  assert.ok(short.text.length < 160)
  assert.equal(short.links, undefined)
  for (const question of [
    '오늘 마감인 이슈가 몇 건이야?',
    '오늘 마감인 이슈 몇 개 있어?',
    '오늘 마감인 티켓 건수만 알려줘'
  ]) {
    const count = await ask(
      { name: 'briefing', args: { format: 'count', due: 'today' } },
      { prompt: question }
    )
    assert.match(count.text, /10건/)
    assert.equal(count.links, undefined)
  }
  assert.deepEqual(await board(), [])
  assert.deepEqual(prompts, [])
})

test('T2.1 · another device or area cannot use a chat ordinal and a changed page restarts at the current first item', async (t) => {
  const { ask, add, board, actor, root, call, base } = await setup(t)
  const original = await add('첫 번째 자료')
  await add('두 번째 자료')
  await ask({ name: 'briefing', args: { due: 'today' } })
  const other = await call(root + '/areas', { name: '검토' })
  const first = firstItem
  const device = actor.deviceId
  actor.deviceId = randomUUID()
  assert.equal((await ask(first)).links, undefined)
  actor.deviceId = device
  assert.equal((await ask(first, { area: other.id })).links, undefined)
  const same = await ask(first)
  assert.equal(same.links?.[0].kind === 'issue' && same.links[0].id, original.id)
  for (let i = 0; i < 11; i++) await add('확인 ' + i)
  const initial = await ask(todayList)
  assert.match(initial.text, /13건/)
  const before = (await board())[0]
  const last = before.payload.sources.at(-1)
  await call(base + '/issues/' + last.id, { priority: 'urgent' }, 'PATCH')
  const refreshed = await ask(nextPage)
  assert.match(refreshed.text, /목록이 바뀌어/)
  const now = (await board()).find((b: { id: string }) => b.id !== before.id)
  assert.equal(now.payload.sources[0].id, last.id)
  assert.deepEqual(
    (await board()).find((b: { id: string }) => b.id === before.id).payload,
    before.payload
  )
  const rest = await ask(nextPage)
  assert.match(rest.text, /13건/)
  const done = await ask(nextPage)
  assert.match(done.text, /마지막/)
  assert.equal((await board()).length, 3)
})

test('T2.1 · a paged, private report points to the original ordered issues, including after switching reports', async (t) => {
  const { ask, add, board, actor, call, base, root, prompts } = await setup(t)
  for (let n = 0; n < 14; n++) await add('검수 | [내역](https://example.invalid) ' + n)
  await add('다른 날', { dueDate: null })
  const id = randomUUID()
  const prompt = todayList
  const answer = await ask(prompt, { id })
  assert.equal(answer.links?.[0].kind, 'report')
  assert.match(answer.text, /14건/)
  assert.match(answer.text, /12/)
  assert.equal(answer.text.split('\n').length, 1)
  const first = (await board())[0]
  assert.equal(first.personal, true)
  assert.equal(first.payload.sources.length, 12)
  assert.doesNotMatch(first.payload.text, /다른 날|\[내역\]\(https:/)
  assert.equal(answer.links?.length, 1)
  assert.deepEqual(await ask(prompt, { id }), answer)
  const firstIds = first.payload.sources.map((s: { id: string }) => s.id)
  const next = await ask(nextPage)
  assert.match(next.text, /14건/)
  const second = (await board()).find((b: { id: string }) => b.id !== first.id)
  const nextIds = second.payload.sources.map((s: { id: string }) => s.id)
  assert.equal(nextIds.length, 2)
  assert.equal(new Set([...firstIds, ...nextIds]).size, 14)
  const current = { kind: 'report' as const, id: first.id }
  const ordinal = secondItem
  await add('질문 후 더 긴급해진 작업', { priority: 'urgent' })
  const opened = await ask(ordinal, { subject: current })
  assert.equal(opened.links?.[0].kind === 'issue' && opened.links[0].id, firstIds[1])
  assert.equal(opened.reveal, true)
  await call(base + '/issues/' + firstIds[1], undefined, 'DELETE')
  const removed = await ask(ordinal, { subject: current })
  assert.ok(!removed.links?.length)
  assert.match(removed.text, /열 수 없|찾을 수 없|사라졌|보관|삭제/)
  assert.equal((await board()).length, 2)
  assert.deepEqual(prompts, [])
  const other = await call(root + '/areas', { name: '다른 작업공간' })
  assert.ok(!(await ask(ordinal, { area: other.id })).links?.length)
  actor.deviceId = randomUUID()
  assert.ok(!(await ask(ordinal)).links?.length)
})

test('Visible report owns its continuation even when a different briefing intervenes', async (t) => {
  const { ask, add, board } = await setup(t)
  for (let i = 1; i <= 13; i++) await add('자료 ' + i)
  const first = await ask(todayList)
  const unrelated = await ask({ name: 'briefing', args: { due: 'undated' } })
  assert.equal(unrelated.links, undefined)
  const subject = { kind: 'report' as const, id: (await board())[0].id }
  assert.equal(first.links?.[0].kind, 'report')
  const answer = await ask(nextPage, { subject })
  assert.match(answer.text, /13번부터/)
  assert.equal((await board()).length, 2)
  assert.match(
    (await ask(nextPage, { subject: { kind: 'report', id: randomUUID() } })).text,
    /이어 볼 수 없/
  )
})
test('Refreshing a deadline during report creation never saves stale evidence', async (t) => {
  const { ctx, ask, add, call, base, board } = await setup(t)
  const row = await add('기한이 바뀌는 원고')
  const guard = ctx.security.guard
  let changed = false
  ctx.security.guard = async (a, op) => {
    if (!changed && op.action === 'board.add') {
      changed = true
      await call(base + '/issues/' + row.id, { dueDate: null }, 'PATCH')
    }
    await guard(a, op)
  }
  const response = await ask(todayList)
  assert.equal(changed, true)
  assert.match(response.text, /저장하지/)
  assert.equal(response.links, undefined)
  assert.deepEqual(await board(), [])
})

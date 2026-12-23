import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture } from './fixture.ts'
import type { Call, Decision } from '../src/assistant/toolkit.ts'
import type { Dialogue } from '../src/assistant/model.ts'
import { assistant } from '../src/assistant/index.ts'
import { installWork } from '../src/work/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { sql } from '../db/connect.ts'
import type { AssistantSubject, InstructionResult } from '@aibo/protocol'

const inspect: Call = { name: 'inspect', args: { target: 'visible', fields: ['summary'] } }
const complete: Call = { name: 'update', args: { target: 'visible', state: 'completed' } }
const promote: Call = { name: 'promote', args: {} }
const review: Call = { name: 'review', args: { source: 'visible', format: 'speech' } }
const report: Call = { name: 'review', args: { source: 'visible', format: 'report' } }

type Step = Decision | [Call, Decision]
async function setup(t: TestContext, ...script: Step[]) {
  let pending: Step | undefined
  t.after(() => assert.equal(script.length, 0, 'unused script steps'))
  const turns: Dialogue[] = []
  const planning: string[] = []
  const synthesis: string[] = []
  const f = await fixture(
    t,
    [
      installWork,
      installDesk,
      assistant(
        {},
        async (_a, d) => {
          turns.push(d)
          return synthesis.shift() ?? null
        },
        async (_, turn) => {
          planning.push(JSON.stringify(turn))
          const next = pending
          pending = undefined
          assert.ok(next, 'unexpected planner call')
          if (!Array.isArray(next)) return next
          assert.ok(turn.execute)
          const observation = await turn.execute(next[0])
          assert.equal(observation.status, 'result')
          return next[1]
        }
      )
    ],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const { app, p, base } = f
  const root = '/projects/' + p
  const api = async (path: string, body?: Record<string, unknown>) => {
    const r = await app.inject({ method: body ? 'POST' : 'GET', url: base + path, payload: body })
    assert.ok(r.statusCode < 300, path)
    return r.json()
  }
  const ask = async (
    prompt: string,
    subject: AssistantSubject,
    expected = 200,
    id = randomUUID() as string
  ) => {
    // A stale subject may be rejected before consulting the planner.
    pending = script.shift()
    assert.ok(pending, 'unexpected instruction')
    const r = await app.inject({
      method: 'POST',
      url: base + root + '/instructions',
      payload: { id, projectId: p, prompt, subject }
    })
    assert.equal(r.statusCode, expected)
    if (expected === 200) assert.ok(!pending, 'instruction bypassed the planner')
    return r.json() as InstructionResult
  }
  return { ...f, api, ask, root, turns, planning, synthesis }
}

test('The visible issue resolves by ID. Comments are read locally and changes use normal issue history once', async (t) => {
  const { api, root, ask, turns, db, planning } = await setup(
    t,
    inspect,
    { name: 'reply', text: '그대로 둘게요.' },
    { name: 'reply', text: '인용문을 확인했어요.' },
    { name: 'reply', text: '상태 목록에서 완료를 선택할 수 있어요.' },
    { name: 'reply', text: 'Please mark this complete.' },
    complete,
    complete,
    [
      inspect,
      { name: 'present', args: { title: '편집 검토', markdown: '서문부터 확인하는 작업입니다.' } }
    ]
  )
  const a = await api(root + '/issues', { title: '편집 검토', descriptionMd: '서문부터 확인' })
  const b = await api(root + '/issues', { title: '편집 검토' })
  const sub = { kind: 'issue' as const, id: a.id }
  const what = await ask('이 이슈가 무슨 내용이야?', sub)
  assert.equal(what.links?.[0]?.kind, 'issue')
  assert.match(what.text, /서문부터 확인/)
  assert.equal((what.links?.[0] as { id: string }).id, a.id)
  for (const s of [
    '이 이슈를 완료로 바꾸지 마',
    '“이거 완료로 바꿔 줘”',
    '이거 완료로 바꾸는 방법이 뭐야?',
    '이거 완료로 바꿔 줘\n이 문구를 번역해 줘'
  ])
    await ask(s, sub)
  assert.equal((await api('/issues/' + a.id)).stateId, a.stateId)
  const one = await ask('이거 완료로 바꿔 줘', sub)
  assert.match(one.text, /바꿨어요/)
  assert.equal((one.links?.[0] as { id: string }).id, a.id)
  assert.match((await ask('크리스, 이 이슈를 완료 처리해 줘', sub)).text, /이미/)
  assert.equal((await api('/issues/' + b.id)).stateId, b.stateId)
  const history = await db.rows<{ changes_json: string }>(
    sql`SELECT changes_json FROM issue_activity WHERE issue_id=${a.id}`
  )
  assert.equal(history.filter((r) => JSON.parse(r.changes_json).stateId).length, 1)
  const completed = (await api(root + '/states')).find(
    (state: { stateGroup: string }) => state.stateGroup === 'completed'
  )
  assert.equal((await api('/issues/' + a.id)).stateId, completed.id)
  assert.ok(!JSON.stringify(turns).includes('서문부터 확인'))
  const result = await ask('이 이슈를 보고서로 정리해 줘', sub)
  assert.equal(result.links?.[0].kind, 'report')
  assert.equal(result.links?.[1].kind, 'issue')
  assert.equal((result.links?.[1] as { id: string }).id, a.id)
  const saved = (await api(root + '/board')).find(
    (c: { id: string }) => c.id === (result.links?.[0] as { id: string }).id
  )
  assert.equal(saved.personal, true)
  assert.equal(saved.payload.sources[0].id, a.id)
  assert.ok(
    !planning.some((turn) => turn.includes('서문부터 확인')),
    'issue description entered planner history'
  )
})
test('A channel question points back to the original thread. Converting it to a ticket reuses the UI transaction and private-room policy', async (t) => {
  const { api, p, root, turns, planning, ask, db, actor, events } = await setup(
    t,
    review,
    promote,
    promote,
    { name: 'reply', text: '이슈로 만들지 않을게요.' },
    promote,
    promote,
    review
  )
  const room = await api('/channels', { name: '조사', kind: 'private', projectId: p })
  const path = '/channels/' + room.id + '/messages'
  const row = await api(path, {
    client_msg_id: randomUUID(),
    contentMd: '내부 논의 절대 복사 금지. 이번 주에 가능한가요?'
  })
  const joinedAt = (await api('/channels')).find((c: { id: string }) => c.id === room.id).joinedAt
  assert.ok(joinedAt)
  const subject = { kind: 'thread' as const, id: row.id, joinedAt }
  const digest = await ask('여기 대화 요약해 줘', { kind: 'channel', id: room.id, joinedAt })
  assert.match(digest.text, /질문 1개/)
  assert.equal((digest.links?.[0] as { id: string }).id, row.id)
  await ask('이거 이슈로 만들어 줘', { ...subject, joinedAt: null }, 403)
  await ask('이거 이슈로 만들어 줘', { ...subject, joinedAt: '2025-01-01T00:00:00.000Z' }, 403)
  await ask('이 스레드를 이슈로 만들지 마', subject)
  assert.equal((await api(root + '/issues')).length, 0)
  const ticket = await ask('이 스레드 이슈로 만들어 줘', subject)
  assert.equal(ticket.links?.[0].kind, 'issue')
  const id = (ticket.links?.[0] as { id: string }).id
  assert.equal(ticket.links?.[1]?.kind, 'thread')
  assert.equal((ticket.links?.[1] as { id: string }).id, row.id)
  const same = await api(path + '/' + row.id + '/promote', { projectId: p })
  assert.equal(same.id, id)
  const again = await ask('이거 티켓으로 바꿔 줘', subject)
  assert.equal((again.links?.[0] as { id: string }).id, id)
  const issues = await api(root + '/issues')
  assert.equal(issues.length, 1)
  assert.ok(
    !JSON.stringify([
      issues,
      digest,
      ticket,
      turns,
      planning,
      events.filter((e) => e.type === 'aibo:reply')
    ]).includes('절대 복사')
  )
  await db.rows(
    sql`DELETE FROM channel_members WHERE channel_id=${room.id} AND user_id=${actor.user.id}`
  )
  await ask('이 대화 요약해 줘', subject, 404)
})
test('A document query uses exactly the open saved page. A deleted page never falls back to another object', async (t) => {
  const { api, root, ask, turns, synthesis, planning } = await setup(t, review, report, report, {
    name: 'reopen',
    args: { target: 'visible', section: 1 }
  })
  const markdown = '# 방향 검토\n\n## 기록\n\n첫 번째 기록에만 있는 자료입니다.'
  synthesis.push('첫 번째 기록에만 있는 자료입니다.', markdown, markdown)
  const selected = await api(root + '/documents', {
    title: '방향',
    initialText: '첫 번째 기록에만 있는 자료'
  })
  await api(root + '/documents', { title: '방향', initialText: '두 번째 자료의 상세 내용' })
  const sub = { kind: 'document' as const, id: selected.id }
  const one = await ask('지금 보고 있는 이 문서 요약해 줘', sub)
  assert.match(one.text, /첫 번째 기록/)
  assert.ok(!JSON.stringify([one, turns]).includes('두 번째 자료'))
  assert.equal(turns.length, 1)
  assert.ok(turns[0].references.join(' ').includes('첫 번째 기록'))
  const first = await ask('이 문서를 보고서로 정리해 줘', sub)
  assert.equal(first.links?.[0].kind, 'report')
  const current = { kind: 'report' as const, id: (first.links?.[0] as { id: string }).id }
  const other = await ask('이 문서를 보고서로 정리해 줘', sub)
  assert.notEqual((other.links?.[0] as { id: string }).id, current.id)
  assert.equal(
    ((await ask('첫 번째 항목 보여 줘', current)).links?.[0] as { id: string }).id,
    current.id
  )
  assert.equal(turns.length, 3)
  assert.ok(turns.every((d) => d.references.length === 1 && d.references[0].includes('첫 번째 기록')))
  assert.ok(!JSON.stringify([turns, planning]).includes('두 번째 자료'))
  const saved = (await api(root + '/board')).find((c: { id: string }) => c.id === current.id)
  assert.equal(saved.payload.text, markdown)
  assert.equal(saved.payload.sources[0].id, selected.id)
  assert.equal(saved.personal, true)
})

test('A stale visible issue cannot redirect an update to the previous issue', async (t) => {
  const { api, root, ask } = await setup(t, inspect, complete)
  const a = await api(root + '/issues', { title: '편집 검토' })
  const sub = { kind: 'issue' as const, id: a.id }
  await ask('이 이슈가 무슨 내용이야?', sub)
  await ask('이거 완료로 바꿔 줘', { ...sub, id: randomUUID() }, 404)
  assert.equal((await api('/issues/' + a.id)).stateId, a.stateId)
})

test('A missing document is never replaced by another open page', async (t) => {
  const { api, root, ask, turns } = await setup(t, review)
  await api(root + '/documents', { title: '방향', initialText: '두 번째 자료의 상세 내용' })
  await ask('이 문서를 요약해 줘', { kind: 'document', id: randomUUID() }, 404)
  assert.equal(turns.length, 0)
})

test('A report ID cannot be substituted for a visible document', async (t) => {
  const { api, root, ask, turns, synthesis } = await setup(t, report, review)
  const selected = await api(root + '/documents', {
    title: '방향',
    initialText: '첫 번째 기록에만 있는 자료'
  })
  synthesis.push('# 검토\n\n첫 번째 기록의 요약입니다.')
  const sub = { kind: 'document' as const, id: selected.id }
  const current = await ask('이 문서를 보고서로 정리해 줘', sub)
  assert.equal(current.links?.[0]?.kind, 'report')
  await ask('이 문서를 요약해 줘', { ...sub, id: (current.links![0] as { id: string }).id }, 404)
  assert.equal(turns.length, 1)
})

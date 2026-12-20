import test, { type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture } from './fixture.ts'
import { assistant } from '../src/assistant/index.ts'
import { installWork } from '../src/work/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { sql } from '../db/connect.ts'
import type { AssistantSubject, InstructionResult } from '@aibo/protocol'

async function setup(t: TestContext) {
  const turns: string[] = []
  const f = await fixture(
    t,
    [
      installWork,
      installDesk,
      assistant({}, async (_a, d) => {
        turns.push(JSON.stringify(d))
        return null
      })
    ],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const { app, p, base } = f
  const root = '/projects/' + p
  const api = async (path: string, body?: Record<string, unknown>) => {
    const r = await app.inject({ method: body ? 'POST' : 'GET', url: base + path, payload: body })
    assert.ok(r.statusCode < 300, path + ' ' + r.body)
    return r.json()
  }
  const ask = async (
    prompt: string,
    subject: AssistantSubject,
    expected = 200,
    id = randomUUID() as string
  ) => {
    const r = await app.inject({
      method: 'POST',
      url: base + root + '/instructions',
      payload: { id, projectId: p, prompt, subject }
    })
    assert.equal(r.statusCode, expected, r.body)
    return r.json() as InstructionResult
  }
  return { ...f, api, ask, root, turns }
}

test('The visible issue resolves by ID. Comments are read locally and changes use normal issue history once', async (t) => {
  const { api, root, ask, turns, db } = await setup(t)
  const a = await api(root + '/issues', { title: '편집 검토', descriptionMd: '서문부터 확인' })
  const b = await api(root + '/issues', { title: '편집 검토' })
  const sub = { kind: 'issue' as const, id: a.id }
  const what = await ask('이 이슈가 무슨 내용이야?', sub)
  assert.equal(what.links?.[0]?.kind, 'issue')
  assert.match(what.text, /서문부터 확인/)
  for (const s of [
    '이 이슈를 완료로 바꾸지 마',
    '“이거 완료로 바꿔 줘”',
    '이거 완료로 바꾸는 방법이 뭐야?',
    '이거 완료로 바꿔 줘\n이 문구를 번역해 줘'
  ])
    await ask(s, sub)
  assert.equal((await api('/issues/' + a.id)).stateId, a.stateId)
  const one = await ask('이거 완료로 바꿔 줘', sub)
  assert.match(one.text, /변경했어요/)
  assert.equal((one.links?.[0] as { id: string }).id, a.id)
  assert.match((await ask('크리스, 이 이슈를 완료 처리해 줘', sub)).text, /이미/)
  assert.equal((await api('/issues/' + b.id)).stateId, b.stateId)
  const history = await db.rows<{ changes_json: string }>(
    sql`SELECT changes_json FROM issue_activity WHERE issue_id=${a.id}`
  )
  assert.equal(history.filter((r) => JSON.parse(r.changes_json).stateId).length, 1)
  assert.ok(!turns.some((t) => t.includes('서문부터 확인')))
  await ask('이거 완료로 바꿔 줘', { ...sub, id: randomUUID() }, 404)
  const result = await ask('이 이슈를 보고서로 정리해 줘', sub)
  assert.equal(result.links?.[0].kind, 'report')
  assert.equal(result.links?.[1].kind, 'issue')
})
test('A channel question points back to the original thread. Converting it to a ticket reuses the UI transaction and private-room policy', async (t) => {
  const { api, p, root, turns, ask, db, actor, events } = await setup(t)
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
  const same = await api(path + '/' + row.id + '/promote', { projectId: p })
  assert.equal(same.id, id)
  const again = await ask('이거 티켓으로 바꿔 줘', subject)
  assert.equal((again.links?.[0] as { id: string }).id, id)
  const issues = await api(root + '/issues')
  assert.equal(issues.length, 1)
  assert.doesNotMatch(
    JSON.stringify([issues, digest, ticket, turns, events.filter((e) => e.type === 'aibo:reply')]),
    /절대 복사/
  )
  await db.rows(
    sql`DELETE FROM channel_members WHERE channel_id=${room.id} AND user_id=${actor.user.id}`
  )
  await ask('이 대화 요약해 줘', subject, 404)
})
test('A document query uses exactly the open saved page. A deleted page never falls back to another object', async (t) => {
  const { api, root, ask, turns } = await setup(t)
  const selected = await api(root + '/documents', {
    title: '방향',
    initialText: '첫 번째 기록에만 있는 자료'
  })
  await api(root + '/documents', { title: '방향', initialText: '두 번째 자료의 상세 내용' })
  const sub = { kind: 'document' as const, id: selected.id }
  const one = await ask('지금 보고 있는 이 문서 요약해 줘', sub)
  assert.match(one.text, /첫 번째 기록/)
  assert.doesNotMatch(JSON.stringify([one, turns]), /두 번째 자료/)
  const report = await ask('이 문서를 보고서로 정리해 줘', sub)
  assert.equal(report.links?.[0].kind, 'report')
  const current = { kind: 'report' as const, id: (report.links?.[0] as { id: string }).id }
  const other = await ask('이 문서를 보고서로 정리해 줘', sub)
  assert.notEqual((other.links?.[0] as { id: string }).id, current.id)
  assert.equal(
    ((await ask('첫 번째 항목 보여 줘', current)).links?.[0] as { id: string }).id,
    current.id
  )
  await ask('이 문서를 요약해 줘', { ...sub, id: randomUUID() }, 404)
  await ask('이 문서를 요약해 줘', { ...sub, id: current.id }, 404)
})

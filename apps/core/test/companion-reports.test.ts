import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { BoardCard, InstructionResult } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import { olderRoute } from './older-route.ts'
import type { Planner } from '../src/assistant/brain-tools.ts'
import type { Dialogue } from '../src/assistant/model.ts'
import type { Decision } from '../src/assistant/toolkit.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

const compare = {
  name: 'review',
  args: { source: 'selection', format: 'report' }
} as const
const startWork = { name: 'work', args: { action: 'start', source: 'selection' } } as const
const status = { name: 'work', args: { action: 'status', source: 'latest' } } as const
const resume = { name: 'work', args: { action: 'resume', source: 'latest' } } as const
const resumeSelection = { name: 'work', args: { action: 'resume', source: 'selection' } } as const
const delegate = { name: 'delegate', args: { target: 'DR-1' } } as const

// Decisions and synthesis are independent scripts. Neither sees the other
// queue or uses the user's words to pick a response.
async function setup(
  t: TestContext,
  decisions: Decision[],
  outputs: (string | (() => Promise<string>))[] = []
) {
  const calls: Dialogue[] = []
  const histories: Dialogue['history'][] = []
  const plan: Planner = async (_, turn) => {
    histories.push(structuredClone(turn.history))
    const next = decisions.shift()
    assert.ok(next, 'unexpected planning turn')
    return next
  }
  const agent = assistant(
    {},
    async (_, request) => {
      calls.push(structuredClone(request))
      const next = outputs.shift()
      assert.ok(next, 'unexpected synthesis')
      return typeof next === 'function' ? next() : next
    },
    plan
  )
  t.after(() => {
    assert.equal(decisions.length, 0, 'unused planning decisions')
    assert.equal(outputs.length, 0, 'unused synthesis responses')
  })
  return { ...(await project(t, agent)), calls, histories }
}

async function project(t: TestContext, agent: ReturnType<typeof assistant>) {
  const f = await fixture(t, [installDesk, installWork, agent], undefined, process.env.TEST_DATABASE_URL)
  const root = f.base + '/projects/' + f.p
  const post = async (path: string, payload: object) => {
    const res = await f.app.inject({ url: root + path, method: 'POST', payload })
    assert.ok(res.statusCode >= 200 && res.statusCode < 300, path + ' ' + res.statusCode)
    return res.json()
  }
  const ask = (prompt: string, blockIds: string[] = [], id = randomUUID()): Promise<InstructionResult> =>
    post('/instructions', { projectId: f.p, prompt, blockIds, id })
  const board = async (): Promise<BoardCard[]> => {
    const response = await f.app.inject({ url: root + '/board' })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const readIssue = async (id: string) => {
    const response = await f.app.inject({ url: f.base + '/issues/' + id })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const note = (title: string, text: string): Promise<BoardCard> =>
    post('/board', { cardType: 'material', payload: { title, text } })
  const anchors = () =>
    f.db.rows<{ id: string; status: string }>(
      sql`SELECT id,status FROM session_anchors WHERE project_id=${f.p} ORDER BY id`
    )
  return { ...f, ask, board, note, post, anchors, readIssue }
}
const article =
  '# 견적 검토\n\n첫 안이 이틀 빨라요. 비용은 두 번째가 낮습니다.\n\n## 납기\n\n샘플 기준\n\n## 가격\n\n| 구분 | 원가 |\n| --- | --- |\n| 첫 안 | 80 |\n| 두 번째 | 60 |\n'
test('Personal report uses real references, one spoken sentence and one saved result even on HTTP retry. Follow-up resolves by section and handles trash.', async (t) => {
  const { ask, calls, board, note, post, events } = await setup(
    t,
    [
      compare,
      { name: 'reopen', args: { target: 'recent', section: 2 } },
      { name: 'reopen', args: { target: 'latest', title: '견적 검토', heading: '납기' } },
      { name: 'reopen', args: { target: 'latest', title: '견적' } },
      { name: 'reopen', args: { target: 'recent' } }
    ],
    [article]
  )
  const a = await note('제안 A', '월요일 80')
  const b = await note('제안 B', '수요일 60')
  const id = randomUUID()
  const query = () => ask('납기와 가격을 표로 비교해줘', [a.id, b.id], id)
  const [out, again] = await Promise.all([query(), query()])
  assert.deepEqual(again, out)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].purpose, 'report')
  assert.match(calls[0].references.join(' '), /월요일 80/)
  assert.match(calls[0].references.join(' '), /수요일 60/)
  assert.equal(out.text, '첫 안이 이틀 빨라요.')
  assert.equal(out.links?.[0]?.kind, 'report')
  const saved = (await board()).filter((c) => c.cardType === 'artifact')
  assert.equal(saved.length, 1)
  const result = saved[0]
  assert.equal(result.personal, true)
  assert.equal(result.payload.text, article.trim())
  assert.deepEqual(
    result.payload.sources,
    [a, b].map((c) => ({ id: c.id, title: c.payload.title, revision: c.revision }))
  )
  assert.ok(
    events.some((e) => e.type === 'aibo:spotlight' && e.blockId === result.id && e.requestId === id)
  )
  assert.equal(events.filter((e) => e.type === 'aibo:reply' && e.requestId === id).length, 1)
  const jump = await ask('두 번째 항목 보여줘', [a.id, b.id])
  assert.equal(jump.reveal, true)
  assert.deepEqual(jump.links, [
    { kind: 'report', projectId: a.projectId, id: result.id, label: '견적 검토', heading: '가격' }
  ])
  const named = await ask('견적 검토에서 납기 부분 열어 줘')
  assert.equal(named.reveal, true)
  assert.deepEqual(named.links, [
    { kind: 'report', projectId: a.projectId, id: result.id, label: '견적 검토', heading: '납기' }
  ])
  assert.equal((await ask('견적이라는 보고서 열어 줘')).links, undefined)
  await post('/board/trash', { items: [{ id: result.id, revision: result.revision }] })
  const gone = await ask('조사 결과 다시 열어 줘')
  assert.match(gone.text, /휴지통/)
  assert.equal(gone.links, undefined)
  assert.equal(calls.length, 1)
})

test('No second export of a personal report through selection, implicit lookup or history. Speech-only requests persist no extra cards.', async (t) => {
  const prev = process.env.AIBO_MODEL_FILE_CONTEXT
  delete process.env.AIBO_MODEL_FILE_CONTEXT
  t.after(() => {
    if (prev !== undefined) process.env.AIBO_MODEL_FILE_CONTEXT = prev
  })
  const { note, ask, calls, board, histories } = await setup(
    t,
    [
      compare,
      { name: 'review', args: { source: 'selection', format: 'speech' } },
      { name: 'review', args: { source: 'recent', format: 'speech' } },
      { name: 'reply', text: '나도 반가워.' }
    ],
    ['# 자료 비교\n\n비공개발췌만 확인했어요.']
  )
  const c = await note('첫 제안', '비공개발췌')
  await ask('두 안을 비교해 줘', [c.id])
  const result = (await board()).find((row) => row.personal)!
  assert.ok(result)
  assert.match(String(result.payload.text), /비공개발췌/)
  const count = calls.length
  assert.match((await ask('이 내용은 말로만 정리해줘', [result.id])).text, /비공개발췌/)
  assert.match((await ask('보드의 자료 비교 내용을 말로만 알려줘')).text, /비공개발췌/)
  assert.equal(calls.length, count)
  assert.equal((await board()).length, 2)
  assert.equal((await ask('다시 만나서 반가워')).text, '나도 반가워.')
  assert.doesNotMatch(JSON.stringify(histories), /비공개발췌/)
})

test('Opting in shared excerpts never opts in a personal result, its derivatives or currently open report', async (t) => {
  const previous = process.env.AIBO_MODEL_FILE_CONTEXT
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = previous
  })
  const { note, ask, calls, board, post, p, histories } = await setup(
    t,
    [
      compare,
      { name: 'review', args: { source: 'recent', format: 'speech' } },
      { name: 'review', args: { source: 'selection' } },
      { name: 'artifact', args: { kind: 'document', title: '요약본', source: 'selection' } },
      { name: 'review', args: { source: 'visible' } },
      { name: 'reply', text: '좋아요.' }
    ],
    ['# 자료 비교\n\n개인원고의표식을 확인했어요.']
  )
  const c = await note('사용자 자료', '개인원고의표식')
  await ask('이 자료를 비교해 줘', [c.id])
  const personal = (await board()).find((item) => item.personal)!
  assert.ok(personal)
  const before = calls.length
  assert.match((await ask('보드의 자료 비교 내용을 말로만 알려 줘')).text, /개인원고의표식/)
  await ask('선택한 자료를 요약해 줘', [personal.id])
  const derived = await ask('요약본 아티팩트를 만들어 줘', [personal.id])
  const link = derived.links?.[0]
  assert.ok(link?.kind === 'report')
  const copy = (await board()).find((c) => c.id === link.id)
  assert.ok(copy?.personal)
  assert.match(String(copy.payload.text), /개인원고의표식/)
  await post('/instructions', {
    id: randomUUID(),
    projectId: p,
    prompt: '이 보고서 요약해 줘',
    subject: { kind: 'report', id: personal.id }
  })
  assert.equal(calls.length, before)
  await ask('우리 다시 이야기하자')
  assert.doesNotMatch(JSON.stringify(histories), /개인원고의표식/)
})

test('Short clarifications stay conversational and unsolicited long Markdown becomes an inert personal report', async (t) => {
  const markdown = article + '\n이슈 만들기: 임의 변경'
  const { board, ask, app, base, p, note } = await setup(
    t,
    [
      { name: 'reply', text: '어떤 자료를 비교할까요?' },
      { name: 'reply', text: markdown },
      { name: 'reply', text: '첫 안이 더 빠르고 두 번째 안은 비용이 낮아요.' },
      { name: 'review', args: { source: 'selection', format: 'speech' } }
    ],
    [article]
  )
  const reply = await ask('두 안을 비교해 줘')
  assert.equal(reply.text, '어떤 자료를 비교할까요?')
  assert.equal((await board()).length, 0)
  const long = await ask('어떤 점이 제일 달라?')
  assert.equal(long.links?.[0]?.kind, 'report')
  assert.equal((await board()).length, 1)
  assert.ok((await board())[0].personal)
  assert.equal((await board())[0].payload.text, markdown)
  const issues = await app.inject({ url: base + '/projects/' + p + '/issues' })
  assert.equal(issues.statusCode, 200)
  assert.deepEqual(issues.json(), [])
  assert.equal(long.text, '첫 안이 이틀 빨라요.')
  const speech = await ask('내용은 말로만 설명해 줘')
  assert.equal(speech.links, undefined)
  assert.equal((await board()).length, 1)
  const source = await note('자료', '월요일 80, 수요일 60')
  const before = await board()
  const spoken = await ask('내용은 말로만 설명해 줘', [source.id])
  assert.equal(spoken.text.trim(), article.trim())
  assert.equal(spoken.links, undefined)
  assert.deepEqual(await board(), before)
})

// These turns describe real delegated work. A marker on the canvas on its
// own cannot answer the user's next question after they reopen the desk.
test('Delegated review produces a personal report from the chosen material and resumes across devices', async (t) => {
  const { ask, calls, board, note, actor, post, p, ctx } = await setup(
    t,
    [startWork, status, resume, resume],
    [article, article]
  )
  ctx.hooks.context = async () =>
    '- [프로젝트 다른곳] 전달 금지\n- [프로젝트 ' + p + '] 중요한 날짜를 먼저 적기'
  const first = await note('교정안', '하루 뒤인 목요일에는 검수가 끝나요.')
  await note('민감한 원고', '무관한 문서의 내용')
  const request = randomUUID()
  const start = await ask('원고 검토 작업을 시작해 줘', [first.id], request)
  assert.ok(start.anchorId)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].purpose, 'report')
  assert.match(calls[0].references.join(' '), /목요일/u)
  assert.match(calls[0].context, /중요한 날짜/u)
  assert.doesNotMatch(JSON.stringify(calls[0]), /전달 금지|무관한 문서/)
  assert.deepEqual(await ask('원고 검토 작업을 시작해 줘', [first.id], request), start)
  assert.ok(start.text.length < 150)
  const out = start.links?.[0]
  assert.ok(out?.kind === 'report')
  const saved = (await board()).find((c) => c.id === out.id)
  assert.ok(saved?.personal)
  assert.equal(saved.payload.workSessionId, start.anchorId)
  assert.deepEqual(saved.payload.sources, [{ id: first.id, title: '교정안', revision: first.revision }])
  assert.equal(saved.payload.text, article.trim())
  actor.deviceId = randomUUID()
  const recap = await ask('우리 어디까지 했지?')
  assert.equal(recap.anchorId, start.anchorId)
  assert.equal(recap.links?.[0]?.kind, 'report')
  assert.equal(recap.links?.[0]?.id, out.id)
  assert.equal(calls.length, 1)
  const more = await ask('이 작업 이어서 검토해 줘')
  assert.equal(more.anchorId, start.anchorId)
  assert.equal(more.links?.[0]?.kind, 'report')
  assert.notEqual(more.links?.[0]?.id, out.id)
  assert.equal(calls.length, 2)
  assert.equal((await board()).filter((c) => c.cardType === 'anchor').length, 1)
  await post('/board/trash', { items: [{ id: first.id, revision: first.revision }] })
  const stale = await ask('이어서 진행해 줘')
  assert.match(stale.text, /원본|자료/)
  assert.doesNotMatch(stale.text, /목요일|교정안/)
  assert.equal(calls.length, 2)
  assert.equal((await board()).filter((c) => c.cardType === 'artifact').length, 2)
})

test('An empty review waits for sources, then continues with facts from the selected note', async (t) => {
  const review = '# 질문과 할 일\n\n결정은 누가 하나요?\n\n## 남은 일\n\n발송 일정 확인'
  const { ask, board, note, calls, post } = await setup(
    t,
    [{ name: 'work', args: { action: 'start', source: 'latest' } }, resumeSelection, status],
    [review]
  )
  const start = await ask('이 자료 검토를 맡아 줘')
  assert.ok(start.anchorId)
  assert.match(start.text, /선택|건네|보내/)
  assert.equal(calls.length, 0)
  const first = await note('메모 하나', '결정은 누가 하나요?\n- [ ] 발송 일정 확인')
  const answer = await ask('이걸로 이어서 해 줘', [first.id])
  assert.equal(answer.anchorId, start.anchorId)
  const link = answer.links?.[0]
  assert.ok(link?.kind === 'report')
  const out = (await board()).find((c) => c.id === link.id)
  assert.ok(out?.personal)
  assert.equal(out.payload.text, review)
  assert.equal(out.payload.workSessionId, start.anchorId)
  assert.deepEqual(out.payload.sources, [{ id: first.id, title: '메모 하나', revision: first.revision }])
  assert.match(calls[0].references.join(' '), /결정은 누가 하나요/)
  assert.match(calls[0].references.join(' '), /발송 일정 확인/)
  assert.match(String(out.payload.text), /결정은 누가 하나요/)
  assert.match(String(out.payload.text), /발송 일정 확인/)
  assert.match(String(out.payload.text), /확인할 질문|질문과 할 일/u)
  assert.equal(calls.length, 1)
  const anchor = (await board()).find((c) => c.id === start.anchorId)!
  await post('/board/trash', { items: [{ id: anchor.id, revision: anchor.revision }] })
  const after = await ask('지난번 어디까지 했지?')
  assert.equal(after.anchorId, undefined)
  assert.equal(after.links?.length ?? 0, 0)
  assert.doesNotMatch(after.text, /메모 하나|발송 일정|자료 검토/u)
  assert.equal(calls.length, 1)
})

test('Session status and continuation are scoped to a user, area and visible session, even on a second device', async (t) => {
  const { actor, db, ask, calls, note, post, p, base, app } = await setup(
    t,
    [
      startWork,
      startWork,
      { name: 'work', args: { action: 'status', day: 'today' } },
      { name: 'work', args: { action: 'status', day: 'yesterday' } },
      startWork,
      status,
      resumeSelection,
      status,
      status,
      status,
      resume,
      resumeSelection
    ],
    [article, article, article, article]
  )
  const source = await note('발표 자료', '공개 자료 내용')
  const area = await post('/areas', { name: '편집실' })
  const here = await ask('원고 검토를 맡아 줘', [source.id])
  const elsewhere = await post('/instructions?area=' + area.id, {
    id: randomUUID(),
    projectId: p,
    prompt: '일정표 검토를 맡아 줘',
    blockIds: [source.id]
  })
  assert.notEqual(here.anchorId, elsewhere.anchorId)
  assert.equal((await ask('오늘 우리 어디까지 했지?')).anchorId, here.anchorId)
  assert.equal((await ask('어제 어디까지 했지?')).anchorId, undefined)
  const newer = await ask('최종본 검토를 맡아 줘', [source.id])
  assert.equal((await ask('이 작업 어디까지 됐어?')).anchorId, newer.anchorId)
  const resumed = await ask('이어서 검토해 줘', [here.anchorId!])
  assert.equal(resumed.anchorId, here.anchorId)
  assert.equal((await ask('아까 어디까지 했지?')).anchorId, here.anchorId)
  assert.equal(
    (
      await post('/instructions?area=' + area.id, {
        id: randomUUID(),
        projectId: p,
        prompt: '이전 세션 어디까지 했어?'
      })
    ).anchorId,
    elsewhere.anchorId
  )
  const owner = { user: actor.user, role: actor.role, deviceId: actor.deviceId }
  const uid = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${uid},${uid + '@example.invalid'},'Peer','!')`
  )
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${actor.workspaceId},${uid},'member')`
  )
  actor.user = { id: uid, name: 'Peer', email: uid + '@example.invalid' }
  actor.role = 'member'
  actor.deviceId = randomUUID()
  try {
    const empty = await ask('우리 어디까지 했지?')
    assert.equal(empty.anchorId, undefined)
    assert.doesNotMatch(JSON.stringify(empty), /검토|견적|목요일/)
    assert.equal((await ask('이어서 해 줘')).anchorId, undefined)
  } finally {
    Object.assign(actor, owner)
    await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${uid}`)
    await db.rows(sql`DELETE FROM users WHERE id=${uid}`)
  }
  const completed = await app.inject({
    method: 'PATCH',
    url: base + '/projects/' + p + '/anchors/' + here.anchorId,
    payload: { status: 'completed' }
  })
  assert.equal(completed.statusCode, 200)
  const done = await ask('이어서 진행해 줘', [here.anchorId!])
  assert.equal(done.anchorId, here.anchorId)
  assert.match(done.text, /마친/)
  assert.equal(calls.length, 4)
})

test('Review source changes during inference cancel saving, and later turns use current revisions only', async (t) => {
  let start!: () => void
  const running = new Promise<void>((resolve) => {
    start = resolve
  })
  let unblock!: () => void
  const wait = new Promise<void>((resolve) => {
    unblock = resolve
  })
  const current = '# 새 검토\n\n남은 시간은 하루입니다.'
  const { ask, calls, board, note, ctx, app, base, p } = await setup(
    t,
    [startWork, resume, resume],
    [
      article,
      async () => {
        start()
        await wait
        return '# 폐기할 결과\n\n남은 시간은 사흘입니다.'
      },
      current
    ]
  )
  const transcript: string[] = []
  ctx.hooks.transcript = async (_, __, event) => {
    if (event.role === 'assistant') transcript.push(String(event.text))
  }
  const source = await note('문장', '남은 시간은 사흘입니다.')
  const first = await ask('원고 검토를 맡아 줘', [source.id])
  assert.equal(first.links?.[0]?.kind, 'report')
  const pending = ask('이어서 검토해 줘')
  let revision: number
  try {
    await Promise.race([running, pending.then(() => assert.fail('review ended before synthesis'))])
    const updated = await app.inject({
      method: 'PUT',
      url: base + '/projects/' + p + '/board/' + source.id,
      payload: { ...source, payload: { title: '문장', text: '남은 시간은 하루입니다.' } }
    })
    assert.equal(updated.statusCode, 200)
    revision = updated.json().revision
    assert.notEqual(revision, source.revision)
  } finally {
    unblock()
  }
  const stale = await pending
  assert.match(stale.text, /바뀌어|변경/)
  assert.equal(stale.links, undefined)
  assert.equal((await board()).filter((c) => c.cardType === 'artifact').length, 1)
  assert.doesNotMatch(JSON.stringify(await board()), /폐기할 결과/)
  const fresh = await ask('이어서 해 줘')
  assert.match(fresh.text, /바뀐 원본/)
  assert.equal(fresh.anchorId, first.anchorId)
  const link = fresh.links?.[0]
  assert.ok(link?.kind === 'report')
  const saved = (await board()).find((c) => c.id === link.id)
  assert.ok(saved?.personal)
  assert.equal(saved.payload.text, current)
  assert.deepEqual(saved.payload.sources, [{ id: source.id, title: '문장', revision }])
  assert.equal(calls.length, 3)
  assert.match(calls[2].references.join(' '), /하루/)
  assert.doesNotMatch(JSON.stringify(calls[2]), /사흘/)
  assert.doesNotMatch(transcript.join(' '), /사흘|하루|견적|두 번째가 낮습니다/)
})

test('A selected report resumes its own review, refuses mixed sessions and distinguishes a changed or removed source', async (t) => {
  const { ask, calls, board, note, post, base, p, app } = await setup(
    t,
    [startWork, startWork, resumeSelection, resumeSelection, status, status],
    [article, article, article]
  )
  const first = await note('발표문', '회의 자료')
  const second = await note('문장', '다른 작업')
  const a = await ask('발표 검토를 맡아 줘', [first.id])
  const b = await ask('문장 검토를 맡아 줘', [second.id])
  const link = a.links?.[0]
  assert.ok(link?.kind === 'report')
  const mixed = await ask('계속해 줘', [link.id, b.anchorId!])
  assert.equal(mixed.anchorId, undefined)
  assert.match(mixed.text, /하나/)
  const again = await ask('이어서 검토해 줘', [link.id])
  assert.equal(again.anchorId, a.anchorId)
  assert.equal(calls.length, 3)
  assert.match(calls[2].references.join(' '), /회의 자료/)
  assert.doesNotMatch(JSON.stringify(calls[2]), /다른 작업|견적 검토/)
  const update = await app.inject({
    url: base + '/projects/' + p + '/board/' + first.id,
    method: 'PUT',
    payload: { ...first, payload: { ...first.payload, text: '바뀐 기준' } }
  })
  assert.equal(update.statusCode, 200)
  const changed = await ask('지난번 어디까지 했지?')
  assert.equal(changed.anchorId, a.anchorId)
  assert.match(changed.text, /바뀌|달라|변경/)
  assert.doesNotMatch(changed.text, /첫 안이/)
  await post('/board/trash', { items: [{ id: first.id, revision: update.json().revision }] })
  const lost = await ask('우리 어디까지 했지?')
  assert.equal(lost.anchorId, a.anchorId)
  assert.match(lost.text, /자료|원본/)
  assert.doesNotMatch(lost.text, /첫 안이|회의 자료/)
  assert.equal(calls.length, 3)
  assert.equal((await board()).filter((c) => c.cardType === 'anchor').length, 2)
})

test('The open report wins over a more recent session, even without a board selection', async (t) => {
  const visibleResume = { name: 'work', args: { action: 'resume', source: 'visible' } } as const
  const visibleStatus = { name: 'work', args: { action: 'status', source: 'visible' } } as const
  const { ask, calls, note, post, p, board } = await setup(
    t,
    [
      startWork,
      startWork,
      visibleResume,
      visibleStatus,
      visibleStatus,
      { name: 'review', args: { source: 'selection', format: 'report' } },
      visibleResume
    ],
    [article, article, article, article]
  )
  const first = await note('첫 원고', '배송 일정 확인')
  const other = await note('둘째 원고', '다른 작업')
  const a = await ask('배송 검토를 맡아 줘', [first.id])
  const b = await ask('발표 검토를 맡아 줘', [other.id])
  const link = a.links?.[0]
  assert.ok(link?.kind === 'report' && b.anchorId !== a.anchorId)
  const from = (prompt: string, id = link.id): Promise<InstructionResult> =>
    post('/instructions', { projectId: p, prompt, id: randomUUID(), subject: { kind: 'report', id } })
  const result = await from('이걸로 이어서 해 줘')
  assert.equal(result.anchorId, a.anchorId)
  assert.equal(calls.length, 3)
  assert.match(calls[2].references.join(' '), /배송 일정/)
  assert.doesNotMatch(JSON.stringify(calls[2]), /다른 작업|견적 검토/)
  assert.ok(b.links?.[0].kind === 'report')
  const multiline = await from('크리스, 우리 어디까지\n했지?', b.links[0].id)
  assert.equal(multiline.anchorId, b.anchorId)
  const info = await from('크리스, 우리 어디까지 했지?', b.links[0].id)
  assert.equal(info.anchorId, b.anchorId)
  assert.ok(info.links?.[0].kind === 'report')
  assert.equal(info.links[0].id, b.links[0].id)
  assert.equal(calls.length, 3)
  const loose = await ask('자료 정리해서 보고서로 만들어 줘', [first.id])
  assert.ok(!loose.anchorId && loose.links?.[0].kind === 'report')
  const before = (await board()).length
  const refused = await from('이걸로 이어서 해 줘', loose.links[0].id)
  assert.equal(refused.anchorId, undefined)
  assert.match(refused.text, /세션/)
  assert.equal((await board()).length, before)
})

function checkIssueReview(cards: BoardCard[], result: InstructionResult, issueId: string, text: string) {
  assert.ok(result.anchorId)
  const [link, issue] = result.links ?? []
  assert.ok(link?.kind === 'report')
  assert.ok(issue?.kind === 'issue' && issue.id === issueId)
  const anchor = cards.find((c) => c.id === result.anchorId)
  assert.equal(anchor?.cardType, 'anchor')
  assert.equal(anchor?.payload.status, 'completed')
  assert.equal(anchor?.payload.reviewIssueId, issueId)
  const saved = cards.find((c) => c.id === link.id)
  assert.ok(saved?.personal)
  assert.equal(saved.cardType, 'artifact')
  assert.equal(saved.payload.workSessionId, result.anchorId)
  assert.equal(saved.payload.basis, 'model')
  assert.equal(saved.payload.text, text)
  assert.deepEqual(saved.payload.sources, [{ kind: 'issue', id: issueId, title: 'DR-1' }])
}

test('A review request with an issue subject or key does real work and keeps instructions inert', async (t) => {
  const report = '# 원고 검수\n\n검수 기준과 일정을 확인해야 해요.'
  const { ask, post, board, p, calls, anchors, readIssue } = await setup(
    t,
    [
      { name: 'delegate', args: { target: 'visible' } },
      delegate,
      delegate,
      { name: 'reply', text: '검토를 시작하지 않을게요.' },
      { name: 'reply', text: '검토를 요청하는 표현이에요.' }
    ],
    [report, report, report]
  )
  const row = await post('/issues', { title: '원고 검수' })
  assert.equal(row.issueKey, 'DR-1')
  const original = await readIssue(row.id)
  const pointer = { kind: 'issue', id: row.id }
  const direct = (prompt: string) =>
    post('/instructions', { id: randomUUID(), projectId: p, subject: pointer, prompt })
  for (const result of [
    await direct('이 이슈 검토를 맡아 줘'),
    await ask(row.issueKey + ' 검토를 맡아 줘'),
    await ask('아이보, ' + row.issueKey + ' 티켓 검토 작업을 맡아 줘')
  ]) {
    checkIssueReview(await board(), result, row.id, report)
  }
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.equal(call.purpose, 'report')
    assert.match(call.references.join(' '), /원고 검수/)
  }
  const sessions = await anchors()
  assert.equal(sessions.length, 3)
  assert.ok(sessions.every((s) => s.status === 'completed'))
  const before = await board()
  assert.equal(before.length, 6)
  await direct('이 이슈 검토는 맡지 마')
  await ask('“' + row.issueKey + ' 검토를 맡아 줘”라고 말하는 방법')
  assert.deepEqual(await board(), before)
  assert.deepEqual(await anchors(), sessions)
  assert.deepEqual(await readIssue(row.id), original)
  assert.equal(calls.length, 3)
})

test('An issue changed between review and save never yields an obsolete report', async (t) => {
  const current = '# 변경된 제목\n\n새 제목에 맞춰 범위를 확인해야 해요.'
  const { ctx, post, ask, base, app, board, calls, anchors } = await setup(
    t,
    [delegate, delegate],
    ['# 이전 제목\n\n검토할 사항이 있어요.', current]
  )
  const row = await post('/issues', { title: '이전 제목' })
  const guard = ctx.security.guard
  let changed = false
  ctx.security.guard = async (a, x) => {
    if (x.action === 'board.add' && !changed) {
      assert.deepEqual(await anchors(), [])
      changed = true
      const update = await app.inject({
        method: 'PATCH',
        url: base + '/issues/' + row.id,
        payload: { title: '변경된 제목' }
      })
      assert.equal(update.statusCode, 200)
    }
    await guard(a, x)
  }
  const result = await ask(row.issueKey + ' 맡아 줘')
  assert.ok(changed)
  assert.match(result.text, /바뀌어/)
  assert.ok(!result.links?.length)
  assert.equal(result.anchorId, undefined)
  assert.deepEqual(await anchors(), [])
  assert.deepEqual(await board(), [])
  assert.match(calls[0].references.join(' '), /이전 제목/)
  assert.doesNotMatch(JSON.stringify(await board()), /이전 제목/)
  // The failed save left no session to resume. The agent retries the same issue by key.
  const fresh = await ask('이어서 검토해 줘')
  assert.equal(fresh.links?.[0].kind, 'report')
  assert.ok(fresh.links?.[1].kind === 'issue')
  assert.equal(fresh.links[1].id, row.id)
  const all = await board()
  assert.match(calls[1].references.join(' '), /변경된 제목/)
  assert.doesNotMatch(calls[1].references.join(' '), /이전 제목/)
  checkIssueReview(all, fresh, row.id, current)
  assert.deepEqual(await anchors(), [{ id: fresh.anchorId, status: 'completed' }])
  assert.equal(all.filter((c) => c.cardType === 'anchor').length, 1)
  assert.equal(all.filter((c) => c.cardType === 'artifact').length, 1)
  assert.doesNotMatch(JSON.stringify(all), /이전 제목/)
  assert.match(JSON.stringify(all), /변경된 제목/)
})

test('Explicitly reopening an older report uses that version’s material within the same review', async (t) => {
  const { ask, calls, note, post, p } = await setup(
    t,
    [startWork, resumeSelection, { name: 'work', args: { action: 'resume', source: 'visible' } }],
    [article, article, article]
  )
  const original = await note('표지', '표지 인쇄 정보')
  const newer = await note('본문', '본문 감수 정보')
  const first = await ask('원고 검토를 맡아 줘', [original.id])
  const other = await ask('이걸로 이어서 검토해 줘', [newer.id])
  assert.ok(first.links?.[0].kind === 'report')
  assert.equal(first.anchorId, other.anchorId)
  assert.match(calls[1].references.join(' '), /본문 감수/)
  const answer = await post('/instructions', {
    id: randomUUID(),
    projectId: p,
    prompt: '이 보고서로 이어서 해 줘',
    subject: { kind: 'report', id: first.links[0].id }
  })
  assert.equal(answer.anchorId, first.anchorId)
  assert.match(calls[2].references.join(' '), /표지 인쇄/)
  assert.doesNotMatch(JSON.stringify(calls[2]), /본문 감수|견적 검토/)
})

test('A late comment invalidates the review even if the parent issue fields did not change', async (t) => {
  const current = '# 일정 확인\n\n납기 변경을 확인해 주세요.'
  const { ctx, app, base, post, ask, board, calls, anchors } = await setup(
    t,
    [delegate, delegate],
    ['# 일정 확인\n\n등록된 댓글이 없어요.', current]
  )
  const row = await post('/issues', { title: '일정 확인' })
  const guard = ctx.security.guard
  ctx.security.guard = async (a, input) => {
    if (input.action === 'board.add') {
      ctx.security.guard = guard
      const res = await app.inject({
        method: 'POST',
        url: base + '/issues/' + row.id + '/comments',
        payload: { bodyMd: '납기 변경을 확인해 주세요.' }
      })
      assert.ok(res.statusCode >= 200 && res.statusCode < 300)
    }
    await guard(a, input)
  }
  const result = await ask(row.issueKey + ' 검토를 맡아 줘')
  assert.match(result.text, /바뀌어/)
  assert.equal(result.anchorId, undefined)
  assert.ok(!result.links?.length)
  assert.deepEqual(await board(), [])
  assert.deepEqual(await anchors(), [])
  assert.doesNotMatch(calls[0].references.join(' '), /납기 변경/)
  const fresh = await ask('이어서 검토해 줘')
  assert.match(calls[1].references.join(' '), /납기 변경을 확인해 주세요/)
  checkIssueReview(await board(), fresh, row.id, current)
  assert.deepEqual(await anchors(), [{ id: fresh.anchorId, status: 'completed' }])
  assert.equal((await board()).length, 2)
  assert.match(JSON.stringify(await board()), /납기 변경을 확인해 주세요/)
})

test('Explicit issue review and later title lookup do not recycle unrelated selection or expose it to the model', async (t) => {
  const find = { name: 'find', args: { resource: 'memo', name: '시사회', open: true } } as const
  const report = '# 자막 검토\n\n검토할 자막 원문이 필요해요.'
  const { ask, post, board, calls, note, histories } = await setup(
    t,
    [
      delegate,
      find,
      find,
      find,
      { name: 'find', args: { resource: 'memo', name: '처음 만난 제목', open: true } }
    ],
    [report]
  )
  const memo = await note('시사회', '메모에 남아 있는 별도 내용')
  const row = await post('/issues', { title: '자막 검토' })
  const reviewed = await ask(row.issueKey + ' 검토를 맡아 줘', [memo.id])
  checkIssueReview(await board(), reviewed, row.id, report)
  assert.match(calls[0].references.join(' '), /자막 검토/)
  const [link, issue] = reviewed.links ?? []
  assert.ok(issue?.kind === 'issue' && issue.id === row.id)
  assert.equal(link.kind, 'report')
  const result = (await board()).find((r) => r.id === link.id)
  assert.ok(Array.isArray(result?.payload.sources))
  assert.deepEqual(
    result.payload.sources.map((s) => s.id),
    [row.id]
  )
  assert.doesNotMatch(String(result?.payload.text), /메모에 남아 있는 별도 내용/)
  const found = await ask('시사회 자료를 찾아 줘')
  assert.equal(found.links?.[0].kind, 'board')
  assert.equal(found.links[0].id, memo.id)
  const other = await note('시사회', '다른 시사회의 내용')
  const both = await ask('시사회 자료 찾아주세요')
  assert.deepEqual(
    new Set(both.links?.map((v) => v.kind === 'board' && v.id)),
    new Set([memo.id, other.id])
  )
  assert.doesNotMatch(both.text, /다른 시사회의 내용|메모에 남아 있는/)
  await post('/board/trash', { items: [{ id: memo.id, revision: memo.revision }] })
  const remaining = (await ask('시사회 자료를 찾아 줘')).links?.[0]
  assert.ok(remaining?.kind === 'board' && remaining.id === other.id)
  const missing = await ask('처음 만난 제목 자료를 찾아 줘')
  assert.equal(missing.links, undefined)
  assert.match(missing.text, /처음 만난 제목.*검색 결과가 없어요/)
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify([calls, histories]), /다른 시사회의 내용|메모에 남아 있는/)
})

function isolateProvider(t: TestContext) {
  for (const key of ['AIBO_MODEL_URL', 'AIBO_MODEL', 'AIBO_MODEL_KEY', 'AIBO_DESKTOP_TOKEN']) {
    const previous = process.env[key]
    delete process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
}

test('Without a configured model, review requests show model settings and leave the project untouched', async (t) => {
  isolateProvider(t)
  const { ask, board, anchors, note, post, readIssue } = await project(t, assistant())
  const source = await note('검토 대상', '검토할 본문')
  const issue = await post('/issues', { title: '원고 검수' })
  const before = await board()
  const original = await readIssue(issue.id)
  for (const result of [
    await ask('이 자료 검토를 맡아 줘'),
    await ask('이걸로 이어서 해 줘', [source.id]),
    await ask(issue.issueKey + ' 검토를 맡아 줘')
  ]) {
    assert.match(result.text, /모델.*설정/)
    assert.equal(result.anchorId, undefined)
    assert.deepEqual(result.links, [{ kind: 'settings', page: 'brain', label: '모델 설정' }])
  }
  assert.deepEqual(await board(), before)
  assert.deepEqual(await anchors(), [])
  assert.deepEqual(await readIssue(issue.id), original)
})

test('Identical requests can receive a clarification or a spoken update and a real review through HTTP tools', async (t) => {
  isolateProvider(t)
  const prompt = '원고 검토 작업을 시작해 줘'
  const clarification = '어떤 기준으로 검토할까요?'
  const update = '검수 일정을 확인할게요.'
  const report = '# 검수 일정\n\n목요일까지 검수를 마쳐요.'
  const replies: Decision[] = [
    { name: 'reply', text: clarification },
    { name: 'speak', args: { text: update } },
    startWork,
    { name: 'reply', text: report },
    { name: 'show', args: { index: 1 } },
    { name: 'reply', text: '결과를 열었어요.' }
  ]
  let requests = 0
  const received: string[] = []
  let privateLeak = false
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const { messages, tools } = JSON.parse(Buffer.concat(chunks).toString())
    requests++
    if (tools) {
      const last = messages.at(-1)
      if (last.role === 'user') received.push(JSON.parse(last.content).request)
      privateLeak ||= JSON.stringify(messages).includes('목요일')
    }
    const next = replies.shift()
    if (!next) return res.writeHead(500).end()
    const message =
      next.name === 'reply'
        ? { content: next.text }
        : {
            content: null,
            tool_calls: [
              {
                id: randomUUID(),
                type: 'function',
                function: { name: next.name, arguments: JSON.stringify(next.args) }
              }
            ]
          }
    res.end(
      JSON.stringify({
        choices: [{ message, finish_reason: next.name === 'reply' ? 'stop' : 'tool_calls' }]
      })
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  process.env.AIBO_MODEL_URL = 'http://127.0.0.1:' + address.port + '/v1/chat/completions'
  process.env.AIBO_MODEL = 'scripted-review'
  const { ask, board, anchors, note, app, base, p } = await project(t, olderRoute())
  const source = await note('원고', '목요일까지 검수')
  const before = await board()
  assert.equal((await ask(prompt, [source.id])).text, clarification)
  assert.deepEqual(await board(), before)
  assert.deepEqual(await anchors(), [])
  const response = await app.inject({
    method: 'POST',
    url: base + '/projects/' + p + '/instructions',
    headers: { accept: 'application/x-ndjson' },
    payload: { id: randomUUID(), projectId: p, prompt, blockIds: [source.id] }
  })
  assert.equal(response.statusCode, 200)
  const events = response.body
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    events.map((e) => e.type),
    ['speak', 'show', 'result']
  )
  assert.equal(events[0].text, update)
  const result: InstructionResult = events[2].result
  assert.equal(result.text, '목요일까지 검수를 마쳐요.')
  assert.ok(result.anchorId)
  const link = result.links?.[0]
  assert.ok(link?.kind === 'report')
  assert.deepEqual(events[1].link, link)
  const saved = (await board()).find((c) => c.id === link.id)
  assert.ok(saved?.personal)
  assert.equal(saved.payload.text, report)
  assert.equal(saved.payload.workSessionId, result.anchorId)
  assert.deepEqual(saved.payload.sources, [{ id: source.id, title: '원고', revision: source.revision }])
  assert.equal(received.length, 2)
  assert.ok(received.every((phrase) => phrase === prompt))
  assert.equal(privateLeak, false)
  assert.equal(requests, 6)
})

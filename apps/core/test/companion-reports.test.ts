import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { BoardCard, InstructionResult } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Dialogue } from '../src/assistant/model.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

async function setup(t: TestContext, infer: (q: Dialogue) => string | null | Promise<string | null>) {
  const calls: Dialogue[] = []
  const f = await fixture(
    t,
    [
      installDesk,
      installWork,
      assistant({}, async (_, request) => {
        calls.push(structuredClone(request))
        return infer(request)
      })
    ],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const root = f.base + '/projects/' + f.p
  const post = async (path: string, payload: object) => {
    const res = await f.app.inject({ url: root + path, method: 'POST', payload })
    assert.ok(
      res.statusCode >= 200 && res.statusCode < 300,
      path + ' ' + res.statusCode + ' ' + res.body.slice(0, 200)
    )
    return res.json()
  }
  const ask = (prompt: string, blockIds: string[] = [], id = randomUUID()): Promise<InstructionResult> =>
    post('/instructions', { projectId: f.p, prompt, blockIds, id })
  const board = async (): Promise<BoardCard[]> => (await f.app.inject({ url: root + '/board' })).json()
  const note = (title: string, text: string): Promise<BoardCard> =>
    post('/board', { cardType: 'material', payload: { title, text } })
  return { ...f, ask, calls, board, note, post }
}
const article =
  '# 견적 검토\n\n첫 안이 이틀 빨라요. 비용은 두 번째가 낮습니다.\n\n## 납기\n\n샘플 기준\n\n## 가격\n\n| 구분 | 원가 |\n| --- | --- |\n| 첫 안 | 80 |\n| 두 번째 | 60 |\n'
test('Personal report uses real references, one spoken sentence and one saved result even on HTTP retry. Follow-up resolves by section and handles trash.', async (t) => {
  const { ask, calls, board, note, post, events } = await setup(t, () => article)
  const a = await note('제안 A', '월요일 80')
  const b = await note('제안 B', '수요일 60')
  const id = randomUUID()
  const query = () => ask('납기와 가격을 표로 비교해줘', [a.id, b.id], id)
  const [out, again] = await Promise.all([query(), query()])
  assert.deepEqual(again, out)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].purpose, 'report')
  assert.match(calls[0].references.join(' '), /월요일 80/)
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
  const { note, ask, calls, board } = await setup(t, (q) =>
    q.prompt === '다시 만나서 반가워' ? '나도 반가워.' : null
  )
  const c = await note('첫 제안', '비공개발췌')
  await ask('두 안을 비교해 줘', [c.id])
  const result = (await board()).find((row) => row.personal)!
  assert.ok(result)
  assert.match(String(result.payload.text), /비공개발췌/)
  const count = calls.length
  await ask('이 내용은 말로만 정리해줘', [result.id])
  await ask('보드의 자료 비교 내용을 말로만 알려줘')
  assert.equal(calls.length, count)
  assert.equal((await board()).length, 2)
  await ask('다시 만나서 반가워')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /비공개발췌/)
})

test('Opting in shared excerpts never opts in a personal result, its derivatives or currently open report', async (t) => {
  const previous = process.env.AIBO_MODEL_FILE_CONTEXT
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = previous
  })
  const { note, ask, calls, board, post, p } = await setup(t, () => null)
  const c = await note('사용자 자료', '개인원고의표식')
  await ask('이 자료를 비교해 줘', [c.id])
  const personal = (await board()).find((item) => item.personal)!
  assert.ok(personal)
  const before = calls.length
  await ask('보드의 자료 비교 내용을 말로만 알려 줘')
  await ask('선택한 자료를 요약해 줘', [personal.id])
  await ask('요약본 아티팩트를 만들어 줘', [personal.id])
  await post('/instructions', {
    id: randomUUID(),
    projectId: p,
    prompt: '이 보고서 요약해 줘',
    subject: { kind: 'report', id: personal.id }
  })
  assert.equal(calls.length, before)
  await ask('우리 다시 이야기하자')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /개인원고의표식/)
})

test('Short clarifications stay conversational and unsolicited long Markdown becomes an inert personal report', async (t) => {
  const { board, ask } = await setup(t, (q) =>
    q.purpose === 'report' ? '어떤 자료를 비교할까요?' : article + '\n이슈 만들기: 임의 변경'
  )
  const reply = await ask('두 안을 비교해 줘')
  assert.equal(reply.text, '어떤 자료를 비교할까요?')
  assert.equal((await board()).length, 0)
  const long = await ask('어떤 점이 제일 달라?')
  assert.equal(long.links?.[0]?.kind, 'report')
  assert.equal((await board()).length, 1)
  assert.ok((await board())[0].personal)
  assert.equal(long.text, '첫 안이 이틀 빨라요.')
  const speech = await ask('내용은 말로만 설명해 줘')
  assert.equal(speech.links, undefined)
  assert.equal((await board()).length, 1)
})

// These turns describe real delegated work. A marker on the canvas on its
// own cannot answer the user's next question after they reopen the desk.
test('Delegated review produces a personal report from the chosen material and resumes across devices', async (t) => {
  const { ask, calls, board, note, actor, post, p, ctx } = await setup(t, () => article)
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

test('An empty review waits for sources, then continues with facts even without a provider', async (t) => {
  const { ask, board, note, calls, post } = await setup(t, () => null)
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
  const { actor, db, ask, calls, note, post, p, base, app } = await setup(t, () => article)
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
  const owner = actor.user.id
  const uid = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${uid},${uid + '@example.invalid'},'Peer','!')`
  )
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${actor.workspaceId},${uid},'member')`
  )
  actor.user.id = uid
  try {
    const empty = await ask('우리 어디까지 했지?')
    assert.equal(empty.anchorId, undefined)
    assert.doesNotMatch(JSON.stringify(empty), /검토|견적|목요일/)
    assert.equal((await ask('이어서 해 줘')).anchorId, undefined)
  } finally {
    actor.user.id = owner
    await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${uid}`)
    await db.rows(sql`DELETE FROM users WHERE id=${uid}`)
  }
  const status = await app.inject({
    method: 'PATCH',
    url: base + '/projects/' + p + '/anchors/' + here.anchorId,
    payload: { status: 'completed' }
  })
  assert.equal(status.statusCode, 200)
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
  let index = 0
  const { ask, calls, board, note, ctx, app, base, p } = await setup(t, async () => {
    if (++index === 2) {
      start()
      await wait
    }
    return article
  })
  const transcript: string[] = []
  ctx.hooks.transcript = async (_, __, event) => {
    if (event.role === 'assistant') transcript.push(String(event.text))
  }
  const source = await note('문장', '남은 시간은 사흘입니다.')
  const first = await ask('원고 검토를 맡아 줘', [source.id])
  assert.equal(first.links?.[0]?.kind, 'report')
  const pending = ask('이어서 검토해 줘')
  await running
  try {
    const updated = await app.inject({
      method: 'PUT',
      url: base + '/projects/' + p + '/board/' + source.id,
      payload: { ...source, payload: { title: '문장', text: '남은 시간은 하루입니다.' } }
    })
    assert.equal(updated.statusCode, 200)
  } finally {
    unblock()
  }
  const stale = await pending
  assert.match(stale.text, /바뀌어|변경/)
  assert.equal(stale.links, undefined)
  assert.equal((await board()).filter((c) => c.cardType === 'artifact').length, 1)
  const fresh = await ask('이어서 해 줘')
  assert.match(fresh.text, /바뀐 원본/)
  assert.equal(fresh.anchorId, first.anchorId)
  assert.equal(calls.length, 3)
  assert.match(calls[2].references.join(' '), /하루/)
  assert.doesNotMatch(JSON.stringify(calls[2]), /사흘/)
  assert.doesNotMatch(transcript.join(' '), /사흘|하루|견적|두 번째가 낮습니다/)
})

test('A selected report resumes its own review, refuses mixed sessions and distinguishes a changed or removed source', async (t) => {
  const { ask, calls, board, note, post, base, p, app } = await setup(t, () => article)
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
  const { ask, calls, note, post, p, board } = await setup(t, () => article)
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

test('A review request with an issue subject or key does real work and keeps instructions inert', async (t) => {
  const { ask, post, board, p, calls } = await setup(t, () => null)
  const row = await post('/issues', { title: '원고 검수' })
  const pointer = { kind: 'issue', id: row.id }
  const direct = (prompt: string) =>
    post('/instructions', { id: randomUUID(), projectId: p, subject: pointer, prompt })
  for (const result of [
    await direct('이 이슈 검토를 맡아 줘'),
    await ask(row.issueKey + ' 검토를 맡아 줘'),
    await ask('아이보, ' + row.issueKey + ' 티켓 검토 작업을 맡아 줘')
  ]) {
    assert.ok(result.anchorId, result.text)
    assert.equal(result.links?.[0].kind, 'report')
    assert.equal(result.links?.[1].id, row.id)
  }
  assert.equal(calls.length, 0)
  assert.equal((await board()).length, 6)
  await direct('이 이슈 검토는 맡지 마')
  await ask('“' + row.issueKey + ' 검토를 맡아 줘”라고 말하는 방법')
  assert.equal((await board()).length, 6)
})

test('An issue changed between review and save never yields an obsolete report', async (t) => {
  const { ctx, post, ask, base, app, p, board } = await setup(t, () => null)
  const row = await post('/issues', { title: '이전 제목' })
  const guard = ctx.security.guard
  let changed = false
  ctx.security.guard = async (a, x) => {
    if (x.action === 'board.add' && !changed) {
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
  assert.equal((await board()).filter((c) => c.cardType === 'artifact').length, 0)
  assert.doesNotMatch(JSON.stringify(await board()), /이전 제목/)
  const fresh = await ask('이어서 검토해 줘')
  assert.equal(fresh.links?.[0].kind, 'report')
  assert.ok(fresh.links?.[1].kind === 'issue')
  assert.equal(fresh.links[1].id, row.id)
  const all = await board()
  assert.equal(all.filter((c) => c.cardType === 'anchor').length, 1)
  assert.match(JSON.stringify(all), /변경된 제목/)
})

test('Explicitly reopening an older report uses that version’s material within the same review', async (t) => {
  const { ask, calls, note, post, p } = await setup(t, () => article)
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
  const { ctx, app, base, post, ask, board } = await setup(t, () => null)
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
  assert.equal((await board()).length, 1)
  await ask('이어서 검토해 줘')
  assert.match(JSON.stringify(await board()), /납기 변경을 확인해 주세요/)
})

test('Explicit issue review and later title lookup do not recycle unrelated selection or expose it to the model', async (t) => {
  const { ask, post, board, calls, note } = await setup(t, () => '이 경로에서는 모델을 사용하지 않음')
  const memo = await note('시사회', '메모에 남아 있는 별도 내용')
  const row = await post('/issues', { title: '자막 검토' })
  const reviewed = await ask(row.issueKey + ' 검토를 맡아 줘', [memo.id])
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
  assert.match(missing.text, /찾지 못했어요/)
  assert.equal(calls.length, 0)
})

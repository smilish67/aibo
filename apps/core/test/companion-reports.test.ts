import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { BoardCard, InstructionResult } from '@aibo/protocol'
import { assistant } from '../src/assistant/index.ts'
import type { Dialogue } from '../src/assistant/model.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'

async function setup(t: TestContext, infer: (q: Dialogue) => string | null) {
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

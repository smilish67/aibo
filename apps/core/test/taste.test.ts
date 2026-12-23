import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { deeds, difference } from '../src/arcadia/deeds.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { followed, inFront, type Memory } from '../src/arcadia/note.ts'
import { localDay } from '../src/apps/clock.ts'
import { editDocument, readDocument } from '../src/assistant/edit-document.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import type { Actor } from '../src/contract.ts'
import { createDocument } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { compose } from '../src/desk/markdown.ts'
import { installWork } from '../src/work/index.ts'
import { aNight, type Script } from './a-night.ts'
import { live } from './live.ts'

const table = '| 요금제 | 값 |\n| --- | --- |\n| 기본 | 0원 |\n| 달빛 | 4,900원 |'

test('what a person corrects is told apart from what they get done', () => {
  assert.deepEqual(difference('- [ ] 시험\n- [ ] 배포', '- [x] 시험\n- [ ] 배포'), [])
  assert.deepEqual(
    difference(
      '# 결론\n\n달빛으로 시작합니다.\n\n길게 풀어 쓴 설명',
      '# 결론\n\n달빛으로 시작해요.\n\n새 줄'
    ),
    [
      '- 바꾼 글: “달빛으로 시작합니다.” → “달빛으로 시작해요.”',
      '- 뺀 글: “길게 풀어 쓴 설명”',
      '- 넣은 글: “새 줄”'
    ]
  )
})

test('taste is learned from what a person does, and settled by them', async (t) => {
  const previous = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = previous
  })
  const { owner, project, p, w, ctx } = await live(t, [installWork, installDesk, installArcadia])
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
  const memory = memoryOf(ctx, actor)
  const mine = deeds(ctx, actor)
  const today = localDay(new Date())
  const journal = () => memory.day(today)
  const page = (id: string) => project + '/documents/' + id
  async function made(id: string, title: string, markdown: string) {
    await createDocument(ctx, actor, p, { title, markdown }, id)
    await mine.leave(id)
  }
  async function rewrite(id: string, markdown: string) {
    const { revision, title } = await owner.api(page(id))
    const { snapshot, plainText } = compose(markdown, title)
    await owner.api(page(id), 'PUT', { revision, snapshot, plainText })
  }
  const board = (items: object[], restore = false) =>
    owner.api(project + '/board/trash', 'POST', { items, restore })
  async function remove(id: string) {
    const cards = (await owner.api(project + '/board')) as { id: string; revision: number }[]
    return board([{ id, revision: cards.find((c) => c.id === id)!.revision }])
  }
  const vault = '/api/workspaces/' + w + '/arcadia/vault'
  const known = async (title: string) =>
    (await owner.api(vault)).memories.find((m: Memory) => m.title === title)

  await t.test('edits, removals and nothing else are written down', async () => {
    await made('turn-a', '요금 비교', '요금제를 길게 설명합니다.\n\n' + table + '\n\n- [ ] 정하기')
    await made('turn-b', '긴 보고서', '# 하나\n\n글\n\n# 둘\n\n글')
    await made('turn-c', '되살린 문서', '글')
    await mine.collect()
    assert.equal(await journal(), '')

    await rewrite('turn-a', '요금제를 길게 설명합니다.\n\n' + table + '\n\n- [x] 정하기')
    await mine.collect()
    assert.equal(await journal(), '', 'getting something done is no correction')
    await rewrite('turn-a', table + '\n\n- [x] 정하기')
    await remove('turn-b')
    await board(await remove('turn-c'), true)
    await mine.collect()
    await mine.collect()
    const text = await journal()
    assert.match(text, /- 한 일: ‘요금 비교’ 문서를 고침\n- 뺀 글: “요금제를 길게 설명합니다\.”/)
    assert.match(text, /- 한 일: ‘긴 보고서’ 문서를 지움 \(만든 지 1분 · 글 5자 · 소제목 2개\)/)
    assert.equal(text.match(/한 일/g)!.length, 2)

    const issue = await owner.api(project + '/issues', 'POST', { title: '버튼 문구 수정' })
    await mine.leave(issue.id)
    await owner.api('/api/workspaces/' + w + '/issues/' + issue.id, 'PATCH', {
      title: '버튼 문구를 고치다'
    })
    await mine.collect()
    assert.match(
      await journal(),
      /‘버튼 문구 수정’ 이슈를 고침\n- 이름: “버튼 문구 수정” → “버튼 문구를 고치다”/
    )
  })
  await t.test("Aibo's own writing never passes for the person's", async () => {
    const view = { subject: { kind: 'document' as const, id: 'turn-a' }, blockIds: [] }
    const add = async (content: string) =>
      editDocument(ctx, actor, p, content, { mode: 'append', content }, view)
    await add('아이보가 덧붙인 줄')
    await mine.collect()
    assert.doesNotMatch(await journal(), /덧붙인/)
    const { markdown } = (await readDocument(ctx, actor, p, undefined, view))!
    await rewrite('turn-a', markdown.replace('아이보가 덧붙인 줄', '').trim())
    await add('또 덧붙인 줄')
    assert.match(await journal(), /뺀 글: “아이보가 덧붙인 줄”/)
  })

  const night = (script: Script = {}) =>
    aNight(memory, { today, projects: [{ id: p, name: '검수' }], includeToday: true, ...script })
  const goesBy = async (projectId?: string) => inFront(await memory.standing(projectId))
  const guess = {
    title: '비교는 표만',
    kind: 'preference',
    body: '비교는 표로만 보여 주고 풀어 쓴 설명은 뺀다.',
    project: null
  }

  await t.test('a guess needs evidence, and three things before Aibo goes by it', async () => {
    await night({
      propose: (entry) => ({
        save: [
          { ...guess, seen: [entry('‘요금 비교’ 문서를 고침'), 999] },
          { ...guess, title: '근거 없음', seen: [999] },
          { ...guess, title: '번호 없음' }
        ]
      })
    })
    assert.deepEqual(
      (await memory.list()).map((m) => m.title),
      ['비교는 표만']
    )
    const first = await known('비교는 표만')
    assert.deepEqual([first.guess, first.confirmed, first.times, first.enough], [true, false, 1, 3])
    assert.match(first.seen[0], /^\d{4}-\d\d-\d\d \d\d:\d\d ‘요금 비교’ 문서를 고침 · 뺀 글 /)
    assert.equal(await goesBy(p), '')
    // Another change to the same page is no more evidence than one.
    await rewrite('turn-a', table + '\n\n더 뺀 뒤')
    await mine.collect()
    await night({ propose: (entry) => ({ save: [{ ...guess, seen: [entry('더 뺀 뒤')] }] }) })
    assert.deepEqual(
      [(await known('비교는 표만')).seen.length, (await known('비교는 표만')).times],
      [2, 1]
    )
    // What was gone through on an earlier night still counts, next to something new.
    await memory.journal(today, '## 23:58 검수\n- 부탁: 설명 빼고 표만 줘\n- 답: 네')
    const { result } = await night({
      propose: (entry) => ({
        save: [{ ...guess, seen: [entry('‘긴 보고서’ 문서를 지움'), entry('설명 빼고 표만')] }]
      })
    })
    assert.match(await goesBy(p), /^- \[taste, a guess\] 비교는 표만: /)
    assert.equal(result?.question?.text, '앞으로 늘 이렇게 할까요?')
    assert.equal(result?.question?.note.title, '비교는 표만')
    // Whoever opens the file reads the same.
    const file = await readFile(join(memory.root, '기억', '비교는 표만.md'), 'utf8')
    assert.match(file, /\nguess: true\nchecked: true\nseen:\n  - "\d{4}-\d\d-\d\d /)
  })
  await t.test('a night can be taken back, and the evidence with it', async () => {
    const [last] = (await owner.api(vault)).dreams
    assert(last.changes.every((c: { guess?: boolean }) => c.guess))
    await owner.api(vault + '/undo', 'POST', { date: today })
    assert.equal(await known('비교는 표만'), undefined)
    await memory.guess({ title: guess.title, body: guess.body, kind: 'preference' }, undefined, [
      '2026-12-01 10:00 ‘A’ 문서를 고침',
      '2026-12-02 10:00 “표만 줘”',
      '2026-12-03 10:00 고름 어떻게 볼까요? → 표',
      '2026-12-04 03:00 그대로 둠 ‘B’ 문서'
    ])
    assert.equal((await known('비교는 표만')).times, 3)
  })
  await t.test('a wrong guess is gone and not made again, unless taken back', async () => {
    const { name } = await owner.api(vault + '/guess', 'POST', { title: '비교는 표만', right: false })
    assert.equal(await known('비교는 표만'), undefined)
    await memory.journal(today, '## 23:59 검수\n- 부탁: 이번에도 표만\n- 답: 네')
    const { asked } = await night({
      propose: (entry) => ({ save: [{ ...guess, seen: [entry('이번에도 표만')] }] })
    })
    assert.match(asked[0], /What the person refused or had forgotten:\n.*비교는 표만/)
    assert.equal(await known('비교는 표만'), undefined)
    await owner.api(vault + '/restore', 'POST', { name })
    assert.deepEqual([(await known('비교는 표만')).guess, await memory.refused()], [true, []])
  })
  await t.test('a right one is a memory like any other and keeps its reasons', async () => {
    await owner.api(vault + '/guess', 'POST', { title: '비교는 표만', right: true })
    const settled = await known('비교는 표만')
    assert.deepEqual([settled.guess, settled.confirmed, settled.seen.length], [false, true, 4])
    assert(followed(settled))
    assert.match(await goesBy(), /^- \[taste\] 비교는 표만: /)
    // The night can neither weaken nor remove what the person settled.
    await memory.journal(today, '## 23:59 검수\n- 부탁: 표 없이\n- 답: 네')
    await night({
      propose: (entry) => ({
        save: [{ ...guess, body: '다르게', seen: [entry('표 없이')], quote: '표 없이' }],
        archive: [{ title: '비교는 표만', seen: [entry('표 없이')], quote: '표 없이' }]
      })
    })
    assert.equal((await known('비교는 표만')).body, guess.body)
    await owner.api(vault + '/guess', 'POST', { title: '비교는 표만', right: false }, 404)
  })
})

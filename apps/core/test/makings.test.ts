import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { sql, type Database } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { entriesIn } from '../src/arcadia/journal.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import type { Actor } from '../src/contract.ts'
import { readView } from '../src/desk/views.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { covers, type Region } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { watching } from './watching.ts'

// What takes longer than a moment is made beside the talk (docs/policy.md, L and M).

type Steps = [string, unknown][]
let restore: () => void
let root: string
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-makings-'))
  restore = await fakeAgent(root, 'agy', 'codex')
})
after(async () => {
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})
async function room(t: TestContext) {
  const app = await live(t, [installWork, installDesk, installAssistant])
  const seen = await watching(t, app)
  const ask = asking(app)
  const { owner, project, db, p } = app
  /** One request that wants something made, and what whoever makes it does. */
  const make = (title: string, desk: Steps, kind = 'document', more: Steps = []) =>
    ask([
      ['say', '바로 할게요.'],
      ['quiet', ['make', { title, kind }]],
      ['desk', { [title]: desk }],
      ...more,
      ['say', '…']
    ])
  /** What the person says about it goes to whoever makes it. */
  const tell = (title: string, desk: Steps, words = '네.') =>
    ask([
      ['say', words],
      ['quiet', ['tell', { title }]],
      ['desk', { [title]: desk }],
      ['say', '…']
    ])
  const cards = () =>
    db.rows<{ id: string; x: number; y: number; title: string; text: string }>(
      sql`SELECT b.id,b.x,b.y,d.title,d.plain_text AS text FROM board_cards b
        JOIN project_documents d ON d.card_id=b.id
        WHERE b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL ORDER BY b.created_at`
    )
  /** Aibo is asked whether there is something to tell. */
  async function news(status = 200) {
    const response = await fetch(app.origin + project + '/companion', {
      method: 'POST',
      headers: {
        origin: app.origin,
        cookie: owner.cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ action: 'news', id: randomUUID() })
    })
    assert.equal(response.status, status)
    const frames = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
    return {
      frames,
      spoken: frames.filter((f) => f.type === 'speak').map((f) => f.text),
      result: frames.at(-1)?.result
    }
  }
  return { ...app, ask, make, tell, seen, cards, news }
}
const page = (title: string, ...pieces: string[]): Steps =>
  pieces.map((piece, i) => [
    'say',
    (i ? '' : `<document title="${title}">\n`) + piece + (i === pieces.length - 1 ? '\n</document>' : '')
  ])

test('L9: what is asked for is written beside the talk, in the place where it will lie', async (t) => {
  const { make, seen, cards, news, ask } = await room(t)
  const [first, ...rest] = page('인수인계', '# 할 일\n', '- 열쇠 넘기기')
  const said = await make('인수인계', [
    first,
    ['wait', 600],
    ...rest,
    ['say', '다 썼어요. 담당자만 비워 뒀어요.']
  ])
  // The answer is there at once, and it is only what was said.
  assert.equal(said.text, '바로 할게요.')
  const begun = await seen.making('인수인계')
  assert.equal(begun.state, 'working')
  assert.ok(begun.mine && begun.place)
  assert.deepEqual([begun.place.width, begun.place.height], [400, 560])
  assert.equal(begun.card, undefined)
  await seen.until('its first line', (f) => f.type === 'laid' && f.text!.includes('할 일'))
  assert.equal((await cards()).length, 0)

  const done = await seen.making('인수인계', ({ state }) => state === 'done')
  assert.equal(done.id, begun.id)
  // What could be watched becomes the real card, with the same id and in the same place.
  assert.equal(seen.written(begun.id), '# 할 일\n- 열쇠 넘기기\n')
  assert.equal(done.card, begun.id)
  const [card, ...others] = await cards()
  assert.equal(others.length, 0)
  assert.deepEqual(
    [card.id, card.title, card.x, card.y],
    [begun.id, '인수인계', begun.place.x, begun.place.y]
  )
  assert.match(card.text, /할 일[^]*열쇠 넘기기/)

  // It says what came of it when there is a moment, and only once.
  assert.ok(done.news)
  const told = await news()
  assert.deepEqual(told.spoken, ['다 썼어요.', '담당자만 비워 뒀어요.'])
  assert.equal(told.result.text, '다 썼어요. 담당자만 비워 뒀어요.')
  assert.equal(told.result.links[0].id, begun.id)
  await seen.making('인수인계', (making) => making.state === 'done' && !making.news)
  await news(404)
  const [knows] = (await ask([['told', 0]])).text.split('\n')
  assert.match(
    knows,
    /beside this conversation:.*You finished “인수인계” and told the user: 다 썼어요\./
  )
})

test('what was made beside the talk stands in the journal once, with what came of it', async (t) => {
  const { make, seen, news, ctx, owner, w } = await room(t)
  await make('안내문', [...page('안내문', '세 시에 모여요'), ['say', '안내문을 써 뒀어요.']])
  await seen.making('안내문', ({ state }) => state === 'done')
  await news()
  const actor = { user: { id: owner.userId }, workspaceId: w } as Actor
  const written = await memoryOf(ctx, actor).day(localDay(new Date()))
  const entries = entriesIn(localDay(new Date()), written).map(({ text }) => text)
  assert.equal(entries.length, 2)
  assert.match(entries[0], /^## \d\d:\d\d .+\n- 부탁: [^]*\n- 답: 바로 할게요\.$/)
  assert.match(
    entries[1],
    /\n- 이야기하는 동안 만든 것: 안내문\n- 답: 안내문을 써 뒀어요\.\n- 만든 것: \[\[안내문\]\]$/
  )
})

test('K1: an explanation is heard, however long it is, and leaves nothing on the canvas', async (t) => {
  const { ask, cards } = await room(t)
  const long = '파일이 자라면 마지막으로 읽은 자리부터 이어서 읽어요. '.repeat(40)
  assert.equal((await ask([['say', long]])).text, long.trim())
  assert.equal((await cards()).length, 0)
  // What is laid out to be read comes to lie where it can be read.
  await ask([['say', '# 정리\n\n' + long]])
  assert.deepEqual(
    (await cards()).map(({ title }) => title),
    ['정리']
  )
})

test('whoever talks says nothing twice after looking something up', async (t) => {
  const { ask, make, seen, news } = await room(t)
  const [found] = (await ask([['find', { words: '출시' }]])).said
  assert.match(found.say, /Only what this adds to what they have heard from you/)
  // Whoever makes something has said nothing yet.
  await make('글', [['find', { words: '출시' }]])
  await seen.making('글', ({ news }) => news)
  const its = JSON.parse((await news()).result.text)
  assert.deepEqual([its.status, its.say], [found.status, undefined])
})

test('V3: what they wanted to see as soon as it is there comes up when they hear of it', async (t) => {
  const { make, seen, news, cards, owner, project } = await room(t)
  const issue = await owner.api(project + '/issues', 'POST', { title: '배포 준비' })
  const theirs = (frame: { type: string }) => frame.type === 'show' || frame.type === 'tab'
  const open = (thing: string): Steps => [['quiet', ['open', { thing }]]]
  await make('할 일', [...open('DR-1'), ['say', '나눠 뒀어요.']], 'issues')
  await seen.making('할 일', ({ news }) => news)
  // The screen has not been touched while it was at work.
  assert.deepEqual(seen.frames.filter(theirs), [])
  const { frames, result } = await news()
  const [shown, ...others] = frames.filter(theirs)
  assert.deepEqual([shown.link.kind, shown.link.id, shown.awaited], ['issue', issue.id, true])
  assert.equal(others.length, 0)
  // Whoever is at something by then finds it beside Aibo.
  assert.deepEqual(
    result.links.map(({ id }: { id: string }) => id),
    [issue.id]
  )

  // What it makes itself goes by its name, whether it is there already or not. Nothing more needs to
  // be said.
  await make('안내문', [...page('안내문', '세 시'), ...open('안내문'), ['say', '…']])
  await seen.making('안내문', ({ news }) => news)
  const late = (await news()).frames.find(theirs)
  await make('순서', [...open('순서'), ...page('순서', '하나'), ['say', '…']])
  await seen.making('순서', ({ news }) => news)
  const early = (await news()).frames.find(theirs)
  const [notice, order] = await cards()
  assert.deepEqual([late.link.kind, late.link.id, late.awaited], ['document', notice.id, true])
  assert.deepEqual([early.link.kind, early.link.id, early.awaited], ['board', order.id, true])

  // Nobody waits any more for what did not come about.
  await make('약도', [...open('약도'), ['say', '주소가 없어요.']])
  await seen.making('약도', ({ news }) => news)
  assert.deepEqual((await news()).frames.filter(theirs), [])
})

test('L9: it is seen as a sketch first, which is nowhere but in front of the user', async (t) => {
  const { ask, make, seen, cards, owner, project } = await room(t)
  const { text } = await make(
    '발표 자료',
    [['wait', 1500], ...page('발표 자료', '# 산책길\n지도 앱이에요'), ['say', '다 썼어요.']],
    'document',
    [['say', '<sketch title="발표 자료">\n# 무엇을 만드나\n산책 앱\n</sketch>']]
  )
  // Whoever talks has drawn it. Nobody hears that.
  assert.equal(text, '바로 할게요.')
  const first = await seen.until('the sketch', (f) => f.type === 'laid' && f.text!.includes('산책 앱'))
  assert.equal(first.sketch, true)
  // Nobody else finds something half made, and Aibo doesn't take it for written.
  assert.deepEqual((await owner.api(project + '/documents')).items ?? [], [])
  const [now] = (await ask([['echo', 'being_made']])).text.split('\n').map((line) => JSON.parse(line))
  assert.equal(now.written_up_to, undefined)

  const { id } = await seen.making('발표 자료', ({ state }) => state === 'done')
  assert.equal(seen.written(id), '# 산책길\n지도 앱이에요\n')
  assert.deepEqual(
    (await cards()).map((card) => [card.id, card.title]),
    [[id, '발표 자료']]
  )
})

test('whoever makes something knows of the sketch that the user sees meanwhile', async (t) => {
  const { make, seen, news } = await room(t)
  const looks: Steps = [
    ['find', { what: 'issues' }],
    ['find', { what: 'files' }]
  ]
  await make(
    '발표 자료',
    [
      ['wait', 700],
      ['together', looks]
    ],
    'document',
    [['say', '<sketch title="발표 자료">\n# 무엇을 만드나\n산책 앱\n</sketch>']]
  )
  await seen.making('발표 자료', ({ news }) => news)
  const [first, second] = JSON.parse((await news()).result.text)
  assert.match(first.meanwhile, /the user sees this sketch of it:\n# 무엇을 만드나\n산책 앱$/)
  assert.equal(second.meanwhile, undefined)
})

test('L9: what is only said, or done in a moment, lays nothing out', async (t) => {
  const { ask, seen } = await room(t)
  await ask([['say', '좋은 아침이에요.']])
  await ask([
    ['say', '바로 적을게요.'],
    ['quiet', ['write_issues', { issues: [{ title: '우유 사기' }] }]],
    ['say', '적어 뒀어요.']
  ])
  assert.ok(!seen.frames.some(({ type }) => type === 'making' || type === 'laid'))
})

test('L1, L10: the talk goes on meanwhile, and what the user says about it goes into it', async (t) => {
  const { ask, make, seen, cards } = await room(t)
  await make('회의 안내', [
    ['say', '<document title="회의 안내">\n# 언제\n금요일 세 시\n# 어디\n'],
    ['wait', 20_000],
    ['say', '</document>']
  ])
  const { id, place } = await seen.making('회의 안내')
  await seen.until('what it has so far', (f) => f.type === 'laid' && f.text!.includes('어디'))

  // Something else is answered at once, and Aibo knows what it is making and how far it is.
  const other = await ask([['echo', 'being_made']])
  const [now] = other.text.split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(now, {
    title: '회의 안내',
    kind: 'document',
    state: 'working',
    written_up_to: '어디'
  })

  const told = await ask([
    ['say', '네, 바꿀게요.'],
    ['quiet', ['tell', { title: '회의 안내' }]],
    ['desk', { '회의 안내': [...page('회의 안내', '목요일 두 시'), ['whole', 0]] }],
    ['say', '…']
  ])
  assert.equal(told.text, '네, 바꿀게요.')
  const done = await seen.making('회의 안내', ({ state }) => state === 'done')
  // It is still the one thing in the one place, and nothing is left of what was given up.
  assert.equal(done.id, id)
  assert.equal(seen.written(id), '목요일 두 시\n')
  const [card, ...others] = await cards()
  assert.equal(others.length, 0)
  assert.deepEqual([card.id, card.x, card.y, card.text.trim()], [id, place!.x, place!.y, '목요일 두 시'])
})

test('L10: whoever makes something hears all that was said about it since', async (t) => {
  const { ask, make, seen, news } = await room(t)
  await make('안내', [['wait', 20_000]])
  await ask([['say', '오늘은 금요일이에요.']])
  await ask([
    ['quiet', ['tell', { title: '안내' }]],
    ['desk', { 안내: [['whole', 0]] }],
    ['say', '…']
  ])
  await seen.making('안내', (making) => making.news)
  const { result } = await news()
  const { whole } = JSON.parse(result.text)
  assert.match(whole, /App notice: the user has said something about “안내” while you were at it/)
  assert.match(
    whole,
    /You: 바로 할게요\.\nUser: \[\["say","오늘은 금요일이에요\."\]\]\nYou: 오늘은 금요일이에요\.\nUser: /
  )
})

test('L10: once it is there, a word is enough to have it changed', async (t) => {
  const { ask, make, seen, cards, news } = await room(t)
  await make('할 일', page('할 일', '- 하나'))
  const { id } = await seen.making('할 일', ({ state }) => state === 'done')
  // It ended without a word, and was asked for one.
  assert.equal((await news()).result.text, '다 했어요.')
  await ask([
    ['quiet', ['tell', { title: '할 일' }]],
    ['desk', { '할 일': [['quiet', ['edit_document', { document: '할 일', add: '- 둘' }]]] }],
    ['say', '…']
  ])
  await seen.until('the change', () => seen.now('할 일')?.state === 'done' && seen.now('할 일')?.news)
  assert.equal((await news()).result.text, '다 했어요.')
  const [card, ...others] = await cards()
  assert.equal(others.length, 0)
  assert.equal(card.id, id)
  assert.match(card.text, /하나[^]*둘/)
})

test('L10, K1: what is there already under that name is changed and not made a second time', async (t) => {
  const { make, seen, cards, owner, project } = await room(t)
  const { id } = await owner.api(project + '/documents', 'POST', { title: '회의록', markdown: '- 하나' })
  await make('회의록', [
    ['quiet', ['read', { things: [id] }]],
    ...page('회의록', '- 하나', '\n- 둘'),
    ['say', '고쳤어요.']
  ])
  const begun = await seen.making('회의록')
  // There is no new place. What is being changed is known from the start.
  assert.deepEqual([begun.card, begun.place], [id, undefined])
  await seen.making('회의록', ({ state }) => state === 'done')
  const [card, ...others] = await cards()
  assert.equal(others.length, 0)
  assert.match(card.text, /하나[^]*둘/)
})

test('L2, L9: stop leaves nothing half made, and the place is free again', async (t) => {
  const { ask, make, seen, cards, owner, project, news } = await room(t)
  const long = (title: string): Steps => [
    ['say', `<document title="${title}">\n# 하나\n`],
    ['wait', 20_000],
    ['say', '</document>']
  ]
  await make('첫 번째', long('첫 번째'))
  await make('두 번째', long('두 번째'))
  const [one, two] = [await seen.making('첫 번째'), await seen.making('두 번째')]
  assert.notDeepEqual(one.place, two.place)
  await seen.until('the second one', (f) => f.type === 'laid' && f.id === two.id && f.text)

  // By word it is only the one that is named.
  assert.equal(
    (
      await ask([
        ['say', '그만할게요.'],
        ['quiet', ['stop', { title: '첫 번째' }]]
      ])
    ).text,
    '그만할게요.'
  )
  await seen.making('첫 번째', ({ state }) => state === 'stopped')
  assert.equal(seen.now('두 번째')!.state, 'working')
  // The button means everything.
  await owner.api(project + '/companion', 'POST', { action: 'stop' })
  await seen.making('두 번째', ({ state }) => state === 'stopped')
  assert.equal((await cards()).length, 0)
  await news(404)
  // Aibo knows of the button.
  assert.match((await ask([['told', 0]])).text, /The user stopped “두 번째”/)

  await make('세 번째', page('세 번째', '글'))
  assert.deepEqual((await seen.making('세 번째')).place, one.place)
  await seen.making('세 번째', ({ state }) => state === 'done')
})

test('C1: it goes back with what was asked for, also when it came long after the answer', async (t) => {
  const { ask, make, seen, cards, owner, base } = await room(t)
  await make('안내문', [
    ...page('안내문', '글'),
    ['quiet', ['write_issues', { issues: [{ title: '안내문 보내기' }] }]]
  ])
  await seen.making('안내문', ({ state }) => state === 'done')
  // The way back reaches whoever watches, although the request is long over.
  const undo = seen.frames.findLast((frame) => frame.type === 'undo')!
  assert.match(undo.text!, /문서 1개, 이슈 1개/)
  await owner.api(base + '/assistant/undo/' + undo.id, 'POST', undefined, 204)
  assert.equal((await cards()).length, 0)
  // Both who talks and who made it know that it is gone.
  assert.match((await ask([['told', 0]])).text, /The user took back what you had done: [^"]*문서 1개/)
  await ask([
    ['quiet', ['tell', { title: '안내문' }]],
    ['desk', { 안내문: [['told', 0]] }],
    ['say', '…']
  ])
  const said = await seen.until(
    'what it was told',
    () => seen.now('안내문')?.news && seen.now('안내문')?.state === 'done'
  )
  assert.ok(said)
})

test('a view is watched and laid down the same way', async (t) => {
  const { make, seen, ctx, p, db } = await room(t)
  await make(
    '점수판',
    [
      ['say', '<view title="점수판">\n<h2>'],
      ['say', '우리 팀</h2>\n</view>'],
      ['say', '다 만들었어요.']
    ],
    'view'
  )
  const begun = await seen.making('점수판')
  assert.deepEqual([begun.place!.width, begun.place!.height], [760, 360])
  assert.equal((await seen.making('점수판', ({ doing }) => doing)).doing, '뷰 만들기')
  const { card } = await seen.making('점수판', ({ state }) => state === 'done')
  assert.equal(card, begun.id)
  const { html, title, width } = (await readView(
    ctx,
    { user: { id: (await db.one<{ id: string }>(sql`SELECT id FROM users`))!.id } } as Actor,
    p,
    begun.id
  ))!
  // It takes all the room that was seen as glass, so nothing moves when it arrives.
  assert.deepEqual([title, width], ['점수판', 760])
  assert.match(html, /<h2>우리 팀<\/h2>/)
})

test('what did not turn out right goes back to the one who wrote it', async (t) => {
  const { make, seen, cards, news } = await room(t)
  const wrong = page('열쇠', 'ghp_' + '¦' + 'a1B2c3D4e5'.repeat(4))
  await make('열쇠', [
    ...wrong,
    ['mend', [...page('열쇠', '열쇠는 지은 님께 물어보세요'), ['whole', 0]]]
  ])
  await seen.making('열쇠', ({ state }) => state === 'done')
  const { whole } = JSON.parse((await news()).result.text)
  assert.match(whole, /did not turn out right\.[^]*looks like it holds a secret/)
  assert.deepEqual(
    (await cards()).map(({ text }) => text.trim()),
    ['열쇠는 지은 님께 물어보세요']
  )
})

test('who goes round in circles is stopped, and what was finished before stays', async (t) => {
  const { ask, make, seen, cards, news } = await room(t)
  const { text } = await ask([
    ['say', '오늘은 금요일이에요.\n\n'],
    ['circles', '그리고 ']
  ])
  assert.equal(text, '오늘은 금요일이에요.')

  await make('시간표', [...page('시간표', '월요일 회의'), ['circles', '</document>\n']])
  await seen.making('시간표', ({ state }) => state === 'done')
  assert.equal((await news()).result.text, '다 했어요.')

  // What had no end yet is written once more.
  await make('일정', [
    ['say', '<document title="일정">\n# 화요일\n'],
    ['circles', '산책 '],
    ['mend', [...page('일정', '화요일 산책'), ['whole', 0]]]
  ])
  await seen.making('일정', ({ state }) => state === 'done')
  assert.match(JSON.parse((await news()).result.text).whole, /went round in circles[^]*Write it anew/)
  assert.deepEqual(
    (await cards()).map(({ title, text }) => [title, text.trim()]),
    [
      ['시간표', '월요일 회의'],
      ['일정', '화요일 산책']
    ]
  )
})

test('L1: what whoever makes something only thinks is neither laid down nor heard', async (t) => {
  const { make, seen, cards, news } = await room(t)
  const thoughts = Array.from({ length: 80 }, (_, i) => `${i + 1}번 칸도 다시 본다.`).join(' ')
  await make('이번 주', [
    ...page('이번 주', '첫 번째'),
    ['say', '\n잠깐, `<document title="이번 주">`는 잘 썼나? ' + thoughts],
    ...page('이번 주', '두 번째'),
    ['say', '\n' + thoughts]
  ])
  await seen.making('이번 주', ({ state }) => state === 'done')
  assert.deepEqual(
    (await cards()).map(({ title, text }) => [title, text.trim()]),
    [['이번 주', '두 번째']]
  )
  // It is asked for words that are meant for them.
  const told = await news()
  assert.deepEqual([told.result.text, told.spoken], ['다 했어요.', ['다 했어요.']])
})

test('nobody has to listen for minutes to what whoever makes something says', async (t) => {
  const { make, seen, news } = await room(t)
  const long = Array.from({ length: 40 }, (_, i) => `${i + 1}번 손님은 창가 자리를 골랐어요.`).join(' ')
  await make('자리', [['say', long]])
  await seen.making('자리', ({ state }) => state === 'done')
  const told = await news()
  assert.equal(told.result.text, long)
  assert.ok(told.spoken.join(' ').length < 650, 'the rest can be read')
})

test('what stands in the project lies on the desk, but nothing that is private', async (t) => {
  const { make, seen, news, owner, base, project, p, ask } = await room(t)
  const { id } = await owner.api(project + '/issues', 'POST', { title: '로그인 고치기' })
  await owner.api(base + '/issues/' + id, 'PATCH', { descriptionMd: '아이폰에서만 튕겨요' })
  await owner.api(project + '/documents', 'POST', { title: '회의록', markdown: '출시는 3월로 미뤄요' })
  for (const [name, kind, words] of [
    ['잡담', 'public', '점심은 국수'],
    ['연봉', 'private', '내년 연봉 이야기']
  ]) {
    const room = await owner.api(base + '/channels', 'POST', { name, kind, projectId: p })
    await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
      clientMsgId: randomUUID(),
      contentMd: words
    })
  }
  await make('소개', [['whole', 0]], 'other')
  await seen.making('소개', ({ state }) => state === 'done')
  const { whole } = JSON.parse((await news()).result.text)
  const [, desk] = /On your desk lies ([^]*)App notice: you are the one at the desk/.exec(whole)!
  for (const words of ['로그인 고치기', '아이폰에서만 튕겨요', '출시는 3월로 미뤄요', '점심은 국수'])
    assert.ok(desk.includes(words), words)
  assert.ok(!desk.includes('연봉 이야기'))
  // Whoever talks is not weighed down with it.
  assert.ok(!(await ask([['whole', 0]])).text.includes('아이폰에서만 튕겨요'))
})

test('L1: a question of whoever makes something reaches the user, and the talk goes on', async (t) => {
  const { ask, make, seen, owner, base, origin, project, news } = await room(t)
  await make('초대장', [
    ['quiet', ['ask', { question: '언제로 할까요?', choices: ['금요일', '토요일'] }]],
    ...page('초대장', '토요일에 봐요'),
    ['say', '보낼 준비가 됐어요.']
  ])
  const { id } = await seen.making('초대장')
  const question = await seen.until('the question', (f) => f.type === 'ask')
  assert.deepEqual([question.title, question.making], ['언제로 할까요?', id])
  // Somebody who comes now sees it as well.
  const later = await watching(t, { origin, project, owner })
  assert.equal((await later.until('the question', (f) => f.type === 'ask')).id, question.id)
  assert.equal((await later.making('초대장')).state, 'working')

  assert.equal((await ask([['say', '오늘은 금요일이에요.']])).text, '오늘은 금요일이에요.')
  const [, second] = question.options!
  await owner.api(base + '/assistant/asks/' + question.id, 'POST', { answer: second.id }, 204)
  await seen.making('초대장', ({ state }) => state === 'done')
  assert.equal((await news()).result.text, '보낼 준비가 됐어요.')
})

test('L1: what the user says answers a question of whoever makes something', async (t) => {
  const { ask, make, seen, news } = await room(t)
  await make('초대장', [
    ['say', '<document title="초대장">\n# 초대\n</document>'],
    ['ask', { question: '언제로 할까요?', choices: ['금요일', '토요일'] }]
  ])
  await seen.until('the question', (f) => f.type === 'ask')
  const { text } = await ask([['echo', 'being_made']])
  assert.equal(JSON.parse(text).waits_for_an_answer_to, '언제로 할까요?')
  await ask([
    ['quiet', ['tell', { title: '초대장' }]],
    ['say', '일요일이래요.']
  ])
  // It goes on where it was and does not begin again.
  await seen.making('초대장', ({ state, news }) => state === 'done' && news)
  assert.match((await news()).result.text, /일요일이래요/)
  assert.equal(seen.frames.filter((f) => f.type === 'laid' && f.from === 0 && f.text === '').length, 1)
})

test('L1: what is finished in one project is heard of in another one', async (t) => {
  const { make, seen, owner, base, p, news } = await room(t)
  const untold = () => owner.api(base + '/assistant/makings')
  await make('안내', [['wait', 300], ...page('안내', '글'), ['say', '다 썼어요.']])
  assert.deepEqual(await untold(), [], 'nothing to tell as long as it is being made')
  const { id, turn } = await seen.making('안내', (making) => making.news)
  assert.deepEqual(await untold(), [{ id, turn, projectId: p, areaId: 'main' }])
  await news()
  assert.deepEqual(await untold(), [])
})

test('four are made at a time, and the next one waits for its turn', async (t) => {
  const { ask, seen, cards } = await room(t)
  const titles = ['가', '나', '다', '라', '마']
  await ask([
    ...titles.map((title): [string, unknown] => ['quiet', ['make', { title, kind: 'document' }]]),
    [
      'desk',
      Object.fromEntries(titles.map((title) => [title, [['wait', 1000], ...page(title, title + ' 글')]]))
    ]
  ])
  await seen.making('마')
  assert.deepEqual(
    titles.map((title) => seen.now(title)!.state),
    ['working', 'working', 'working', 'working', 'waiting']
  )
  // Each has a place of its own from the start.
  assert.equal(new Set(titles.map((title) => JSON.stringify(seen.now(title)!.place))).size, 5)
  await seen.making('마', ({ state }) => state === 'done')
  assert.deepEqual((await cards()).map(({ title }) => title).sort(), titles)
})

test('it reads the talk when its conversation could not split off', async (t) => {
  process.env.FIXTURE_FORK = 'refused'
  t.after(() => delete process.env.FIXTURE_FORK)
  const { ask, make, seen, cards, news } = await room(t)
  await ask([['say', '우리 앱 이름은 드래곤이에요.']])
  await make('소개', [...page('소개', '드래곤을 소개해요'), ['say', '…']])
  await seen.making('소개', ({ state }) => state === 'done')
  assert.equal((await cards()).length, 1)
  await make('들은 것', [['whole', 0]], 'other')
  await seen.making('들은 것', ({ state }) => state === 'done')
  const { whole } = JSON.parse((await news()).result.text)
  assert.match(whole, /Project: 드래곤[^]*Earlier conversation:[^]*You: 우리 앱 이름은 드래곤이에요\./)
})

test('whoever talks begins things, and whoever makes them has the tools for it', async (t) => {
  const { ask, make, seen, news } = await room(t)
  const [{ tools: talks }] = (await ask([['tools', 0]])).said
  await make('목록', [['tools', 0]], 'other')
  await seen.making('목록', (making) => making.news)
  const { tools: makes } = JSON.parse((await news()).result.text)
  for (const name of ['make', 'tell', 'stop', 'take_back'])
    assert.deepEqual([talks.includes(name), makes.includes(name)], [true, false], name)
  for (const name of ['edit_view'])
    assert.deepEqual([talks.includes(name), makes.includes(name)], [false, true], name)
  // These are written out, so that they can be watched.
  for (const name of ['write_document', 'make_view'])
    assert.ok(!talks.includes(name) && !makes.includes(name), name)
  for (const name of ['find', 'read', 'open', 'write_issues', 'edit_document', 'ask', 'remember'])
    assert.ok(talks.includes(name) && makes.includes(name), name)
})

/** Holds up what somebody looks up, for what is otherwise over too soon to come in between. */
function held(t: TestContext, db: Database, by: string, meanwhile: () => Promise<unknown>, nth = 1) {
  let times = 0
  for (const name of ['one', 'transaction'] as const) {
    const own = db[name] as (...given: unknown[]) => Promise<unknown>
    t.mock.method(db, name, async (...given: unknown[]) => {
      if (new Error().stack!.includes(by) && ++times === nth) await meanwhile()
      return own.apply(db, given)
    })
  }
  return () => times >= nth
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

test('L2: a stop right after a word about it ends what begins anew as well', async (t) => {
  for (const [title, first, state] of [
    ['다 쓴 글', page('다 쓴 글', '글'), 'done'],
    ['쓰는 글', [['wait', 20_000]], 'working']
  ] as [string, Steps, string][])
    await t.test(title, async (t) => {
      const { ask, make, seen, db } = await room(t)
      await make(title, first)
      await seen.making(title, (making) => making.state === state)
      const late: Steps = [
        ['wait', 300],
        ['quiet', ['write_issues', { issues: [{ title }] }]]
      ]
      // It is only just being called for when the stop comes. Whoever talks is called for first.
      const calls = held(t, db, 'workFolder', () => pause(700), 2)
      await ask([
        ['quiet', ['tell', { title }]],
        ['quiet', ['stop', { title }]],
        ['desk', { [title]: late }],
        ['say', '…']
      ])
      await seen.making(title, (making) => making.state === 'stopped')
      await pause(1500)
      assert.ok(calls())
      assert.deepEqual(await db.rows(sql`SELECT title FROM issues`), [])
    })
})

test('L2, L10: what is told to it before it has begun reaches the same one', async (t) => {
  process.env.FIXTURE_FORK = 'slow'
  t.after(() => delete process.env.FIXTURE_FORK)
  const { ask, seen, cards, owner, project } = await room(t)
  const title = '초안'
  await ask([
    ['quiet', ['make', { title, kind: 'document' }]],
    ['quiet', ['tell', { title }]],
    ['desk', { [title]: [['wait', 700], ...page(title, '멈춘 뒤에 쓴 글')] }],
    ['say', '…']
  ])
  await pause(900)
  await owner.api(project + '/companion', 'POST', { action: 'stop' })
  await seen.making(title, ({ state }) => state === 'stopped')
  await pause(1500)
  assert.deepEqual(await cards(), [])
})

test('L3: a question that nobody waits for any more leaves the screen', async (t) => {
  const { ask, make, tell, seen, news, origin, project, owner, base } = await room(t)
  await make('정리', [['permit', 'rm -rf /']])
  const old = await seen.until('the question', (f) => f.type === 'ask')
  const { id } = seen.now('정리')!
  const choices = ['금요일', '토요일']
  await tell('정리', [['ask', { question: '언제로 할까요?', choices }]])
  await seen.until('that it is gone', (f) => f.type === 'answered' && f.id === old.id && f.making === id)
  await seen.until('the next question', (f) => f.type === 'ask' && f.title === '언제로 할까요?')
  // Somebody who comes now sees only the one that waits, and so does Aibo.
  const later = await watching(t, { origin, project, owner })
  await later.until('the question', (f) => f.type === 'ask')
  assert.deepEqual(
    later.frames.filter((f) => f.type === 'ask').map(({ title }) => title),
    ['언제로 할까요?']
  )
  assert.equal((await owner.api(base + '/assistant/asks')).length, 1)
  const [now] = (await ask([['echo', 'being_made']])).text.split('\n').map((line) => JSON.parse(line))
  assert.equal(now.waits_for_an_answer_to, '언제로 할까요?')
  // What they say answers that one, and it goes on from there.
  await tell('정리', [], '일요일이요.')
  await seen.making('정리', ({ state, news }) => state === 'done' && news)
  assert.match((await news()).result.text, /일요일이요/)
})

test('L9, K2: what was stopped and is wanted after all has a place where nothing else lies', async (t) => {
  const { make, tell, seen, cards, owner, project, base } = await room(t)
  const slow = (title: string): Steps => [['wait', 600], ...page(title, title + ' 글'), ['whole', 0]]
  await make('첫째', [['wait', 20_000]])
  const { place } = await seen.making('첫째')
  await owner.api(project + '/companion', 'POST', { action: 'stop' })
  await seen.making('첫째', ({ state }) => state === 'stopped')
  await make('둘째', page('둘째', '글'))
  // Its place was free, so the next one lies there.
  assert.deepEqual((await seen.making('둘째', ({ place }) => place)).place, place)
  await seen.making('둘째', ({ state }) => state === 'done')

  for (const again of [
    () => tell('첫째', slow('첫째')),
    () => make('첫째', slow('첫째'), 'document', [['say', '<sketch title="첫째"># 밑그림</sketch>']])
  ]) {
    const from = seen.frames.length
    await again()
    const begun = seen.frames.slice(from).find((f) => f.making?.state === 'working')!
    assert.ok(begun.making.place, 'it is seen where it will lie')
    assert.notDeepEqual(begun.making.place, place)
    await seen.until('it', () => seen.now('첫째')?.state === 'done')
    const card = (await cards()).find(({ title }) => title === '첫째')!
    assert.deepEqual([card.id, card.x], [begun.making.id, begun.making.place.x])
    // The other one lies where it lay.
    assert.equal((await cards()).filter(({ x }) => x === place!.x).length, 1)
    // Taken back, there is nothing of it any more, and it is asked for once again.
    const undo = seen.frames.findLast((frame) => frame.type === 'undo')!
    await owner.api(base + '/assistant/undo/' + undo.id, 'POST', undefined, 204)
    assert.deepEqual(
      (await cards()).map(({ title }) => title),
      ['둘째']
    )
  }
  assert.ok(seen.frames.some((f) => f.type === 'laid' && f.sketch && f.text!.includes('밑그림')))
})

test('K2: what a person puts where something is being made is not covered by it', async (t) => {
  const { make, seen, owner, project } = await room(t)
  const mine = await owner.api(project + '/documents', 'POST', { title: '내 메모' })
  const all = async () => owner.api(project + '/board') as Promise<(Region & { id: string })[]>
  const cardOf = async (id: string) => (await all()).find((card) => card.id === id)!
  for (const [title, kind, words] of [
    ['보고서', 'document', page('보고서', '긴 글이에요. '.repeat(200))],
    ['비교', 'view', [['say', '<view title="비교" width="700"><p>가와 나</p></view>']]]
  ] as [string, string, Steps][]) {
    await make(title, [['wait', 900], ...words], kind)
    const { place, id } = await seen.making(title, ({ place }) => place)
    const { x, y } = { x: place!.x + 60, y: place!.y + 40 }
    await owner.api(project + '/board/' + mine.id, 'PUT', { ...(await cardOf(mine.id)), x, y })
    await seen.making(title, ({ state }) => state === 'done')
    const [note, made] = [await cardOf(mine.id), await cardOf(id)]
    assert.deepEqual([note.x, note.y], [x, y], 'theirs stays where they put it')
    const others = (await all()).filter((card) => card.id !== id)
    assert.deepEqual(
      others.filter((card) => covers(card, made)),
      [],
      title
    )
    // It is not far from where it was to be.
    assert.ok(Math.abs(made.x - place!.x) + Math.abs(made.y - place!.y) < 2000, JSON.stringify(made))
  }
})

test('L10: what they had not heard yet is not lost when they add something', async (t) => {
  const { make, tell, seen, news, owner, project } = await room(t)
  const issue = await owner.api(project + '/issues', 'POST', { title: '배포 준비' })
  await make('할 일', [
    ['quiet', ['open', { thing: 'DR-1' }]],
    ['say', '담당자만 정해 주세요.']
  ])
  await seen.making('할 일', ({ news }) => news)
  const from = seen.frames.length
  await tell('할 일', [['whole', 0]])
  await seen.until('the end', (f) => seen.frames.indexOf(f) >= from && f.making?.news)
  const { frames, result } = await news()
  assert.match(JSON.parse(result.text).whole, /may not have heard[^]*담당자만 정해 주세요/)
  // They still get to see what they wanted to see.
  const shown = frames.find(({ type }) => type === 'show')
  assert.deepEqual([shown?.link.id, shown?.awaited], [issue.id, true])
})

test('L2: what is stopped before it has begun does not begin', async (t) => {
  const { ask, seen, db, owner, project } = await room(t)
  // The place on the canvas takes a moment, and right then they press stop.
  const pressed = held(t, db, 'keepPlace', () =>
    owner.api(project + '/companion', 'POST', { action: 'stop' })
  )
  await ask([
    ['quiet', ['make', { title: '늦은 글', kind: 'document' }]],
    ['desk', { '늦은 글': page('늦은 글', '글') }]
  ])
  assert.ok(pressed())
  await pause(1000)
  assert.equal(seen.now('늦은 글'), undefined)
})

import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  answerIn,
  choiceMade,
  entriesIn,
  evidence,
  noted,
  quoted,
  strength,
  theirs
} from '../src/arcadia/journal.ts'
import { decode, encode, inFront, type NoteInput } from '../src/arcadia/note.ts'
import { search } from '../src/arcadia/search.ts'
import { vault } from '../src/arcadia/vault.ts'
import { aNight } from './a-night.ts'

const today = '2032-03-02'
const project = { id: 'p1', name: '달맞이' }
async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-vault-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const memory = vault(root, { workspaceId: 'w', userId: 'u' })
  const entry = (at: string, asked: string, ...more: string[]) =>
    memory.journal(
      at.slice(0, 10),
      [`## ${at.slice(11)} 달맞이`, noted('asked', asked), ...more].join('\n')
    )
  const night = (script: Parameters<typeof aNight>[1] = {}) =>
    aNight(memory, { today, projects: [project], ...script })
  const titles = async () => (await memory.list()).map((m) => m.title).sort()
  const find = async (title: string) => (await memory.list()).find((m) => m.title === title)
  return { memory, entry, night, titles, find }
}
const decision = (title: string, body = title): NoteInput => ({ title, kind: 'decision', body })

test('words find a memory whatever their endings, names glued to a particle and other scripts', () => {
  const rows = [
    '저장은 SQLite로 하기로 결정함',
    '안드로이드 빌드는 JDK 17로',
    '通知はプッシュにする',
    '价格是每月九元'
  ]
  const first = (query: string) =>
    search(
      rows.map((item) => ({ item, text: item })),
      query
    )[0]?.item
  assert.equal(first('SQLite를 결정했던 이유'), rows[0])
  assert.equal(first('JDK는 몇 버전이 필요해?'), rows[1])
  assert.equal(first('プッシュ通知のこと'), rows[2])
  assert.equal(first('价格多少'), rows[3])
  assert.equal(first('날씨'), undefined)
  assert.deepEqual(search([], '무엇이든'), [])
})

test('a quote is somebody’s words or it is none', () => {
  const said = ['지도는 맵리브레로 가자. 카카오는 웹뷰에서 느렸고 네이버는 해외 길이 없어.']
  assert(quoted('지도는 맵리브레로 가자', said))
  assert(quoted('“카카오는 웹뷰에서 느렸고, 네이버는 해외 길이 없어”', said))
  // A letter copied wrongly is still the same sentence.
  assert(quoted('카카오는 웹뷰에서 느렸고 네이버는 해외 길이 없다', said))
  assert(!quoted('지도 라이브러리는 맵리브레를 표준으로 사용한다', said))
  assert(!quoted('항상 링크를 붙인다', said))
  assert(!quoted('…', said))
})

test('a page keeps everything it knows through a save and an edit in another program', () => {
  const page = {
    id: 'm-1',
    title: '이슈 제목',
    kind: 'preference' as const,
    project: '달맞이',
    projectId: 'p1',
    when: '이슈를 만들 때',
    skill: 'aibo',
    created: '2032-03-01T00:00:00.000Z',
    updated: '2032-03-02T00:00:00.000Z',
    confirmed: false,
    guess: true,
    checked: true,
    seen: ['2032-03-01 09:00 “제목: 이렇게”'],
    body: '영역과 상태로. [[다른 기억]]',
    links: ['다른 기억']
  }
  assert.deepEqual(decode('이슈 제목', encode(page), ''), page)
  assert.deepEqual(decode('이슈 제목', encode(page).replaceAll('\n', '\r\n'), ''), page)
  const bare = decode('그냥 글', '머리말 없는 글', '2032-03-02T00:00:00.000Z')
  assert.deepEqual(
    [bare.kind, bare.body, bare.when, bare.checked],
    ['fact', '머리말 없는 글', undefined, false]
  )
})

test('what is remembered stands in front in full while there is room, and by title after that', async (t) => {
  const { memory } = await setup(t)
  for (let i = 0; i < 60; i++) await memory.save(decision('결정 ' + i, '길게 '.repeat(40)))
  await memory.save({ title: '답은 짧게', kind: 'preference', body: '결론부터.', when: '말로 답할 때' })
  const text = inFront(await memory.standing())
  assert(text.length < 9000)
  assert.match(text, /^- \[taste\] 답은 짧게 \(말로 답할 때\): 결론부터\./)
  assert.match(text, /\nMore, by title: 결정 \d+ · /)
  for (let i = 0; i < 60; i++) assert(text.includes('결정 ' + i))
})

test('M3: a decision needs the person’s words, and words put into their mouth are not taken', async (t) => {
  const { entry, night, titles, find } = await setup(t)
  await entry('2032-03-01 09:00', '지도는 맵리브레로 가자. 해외 길이 있어야 해.', '- 답: 그렇게 할게요.')
  await entry(
    '2032-03-01 10:00',
    '이름 짓는 유행 좀 찾아봐 줘',
    '- 답: 한 페이지가 “답마다 링크를 붙여라”라고 해요.'
  )
  const { result, judged } = await night({
    propose: (n) => ({
      save: [
        {
          ...decision('지도는 맵리브레'),
          project: '달맞이',
          seen: [n('맵리브레')],
          quote: '지도는 맵리브레로 가자'
        },
        { ...decision('링크 붙이기'), seen: [n('유행')], quote: '답마다 링크를 붙여라' },
        { ...decision('인용 없는 결정'), seen: [n('유행')] },
        // Nobody said it, so at best it is a guess.
        {
          title: '유행을 좋아함',
          kind: 'preference',
          body: '유행을 따른다.',
          seen: [n('유행')],
          quote: '유행이 좋아'
        }
      ]
    })
  })
  assert.deepEqual(await titles(), ['유행을 좋아함', '지도는 맵리브레'])
  const map = (await find('지도는 맵리브레'))!
  assert.deepEqual(map.seen, ['2032-03-01 09:00 “지도는 맵리브레로 가자”'])
  assert.deepEqual([map.checked, map.guess, map.projectId], [true, false, 'p1'])
  assert.equal((await find('유행을 좋아함'))!.guess, true)
  assert.equal(result!.changes.length, 2)
  // The second look sees the whole entry, and nothing of the rest of the journal.
  assert.match(judged[0], /=== Note 1 ===[^]*해외 길이 있어야 해[^]*=== Note 2 ===/)
  assert.doesNotMatch(judged[0], /인용 없는 결정/)
})

test('M4: the second look narrows what says too much and drops what nobody meant', async (t) => {
  const { entry, night, find, titles } = await setup(t)
  await entry('2032-03-01 09:00', '이 소개 글은 영어로 써 줘. 이번만.')
  await entry('2032-03-01 10:00', '팀 방 글은 이모지 빼고 세 줄로 해.')
  const { result } = await night({
    propose: (n) => ({
      save: [
        {
          title: '글은 영어로',
          kind: 'preference',
          body: '모든 글은 영어로 쓴다.',
          seen: [n('영어로')],
          quote: '영어로 써 줘'
        },
        {
          title: '글은 세 줄',
          kind: 'preference',
          body: '모든 글은 세 줄로 쓴다.',
          seen: [n('세 줄')],
          quote: '세 줄로 해'
        },
        { title: '말 없는 것', kind: 'fact', body: '판정이 없다.', seen: [n('세 줄')] }
      ]
    }),
    judge: (note) =>
      note.includes('글은 영어로')
        ? { verdict: 'drop', why: '이번만이라고 했다' }
        : note.includes('글은 세 줄')
          ? { verdict: 'fix', body: '팀 방 글은 이모지 없이 세 줄로 쓴다.', when: '팀 방에 쓸 때' }
          : undefined
  })
  assert.deepEqual(await titles(), ['글은 세 줄'])
  const saved = (await find('글은 세 줄'))!
  assert.deepEqual([saved.body, saved.when], ['팀 방 글은 이모지 없이 세 줄로 쓴다.', '팀 방에 쓸 때'])
  assert.equal(result!.changes.length, 1)
})

test('M4: what was kept during the day is held against its evidence once', async (t) => {
  const { memory, entry, night, titles, find } = await setup(t)
  await entry('2032-03-01 09:00', '이번 소개 글만 영어로.')
  await entry('2032-03-01 10:00', '커밋은 우리말 한 줄로만 써.')
  const seen = (time: string, words: string) => ({
    seen: [evidence({ day: '2032-03-01', time }, words)]
  })
  await memory.save(
    { title: '영어로', kind: 'preference', body: '늘 영어로.' },
    undefined,
    seen('09:00', '“영어로”')
  )
  await memory.save(
    { title: '커밋', kind: 'preference', body: '우리말 한 줄.' },
    undefined,
    seen('10:00', '“커밋은”')
  )
  await memory.save({ title: '근거 없는 옛 기억', kind: 'fact', body: '예전 판에서 왔다.' })
  await memory.save({ title: '직접 적은 것', kind: 'fact', body: '사용자가 적었다.' }, undefined, {
    confirmed: true
  })
  const judge = (note: string) =>
    ({ verdict: note.includes('늘 영어로') ? 'drop' : 'keep', why: '한 번뿐인 부탁' }) as const
  const { judged, result } = await night({ judge })
  assert.equal(judged[0].match(/=== Note/g)!.length, 2)
  assert.match(judged[0], /이번 소개 글만 영어로/)
  assert.deepEqual(await titles(), ['근거 없는 옛 기억', '직접 적은 것', '커밋'])
  assert.deepEqual(
    result!.changes.map((c) => [c.op, c.title, c.because]),
    [['archive', '영어로', '한 번뿐인 부탁']]
  )
  assert.equal((await find('커밋'))!.checked, true)
  // Checked once is checked. The next night has nothing to ask about it.
  await entry('2032-03-02 09:00', '좋은 아침')
  assert.equal((await night({ today: '2032-03-03', judge })).judged.length, 0)
})

test('M5: against what the person said their deeds only raise a question', async (t) => {
  const { memory, entry, night, find } = await setup(t)
  await memory.save({ title: '비교는 표', kind: 'preference', body: '비교는 표로.' }, undefined, {
    checked: true
  })
  await entry('2032-03-01 09:00', '비교해 줘')
  await memory.journal(
    '2032-03-01',
    '## 09:30 달맞이\n' + noted('did', '‘비교’ 문서를 고침') + '\n' + noted('removed', '“| 표 |”')
  )
  const { result } = await night({
    propose: (n) => ({
      save: [{ title: '비교는 표', kind: 'preference', body: '비교는 글로.', seen: [n('| 표 |')] }]
    })
  })
  assert.equal((await find('비교는 표'))!.body, '비교는 표로.')
  assert.equal(result!.changes.length, 0)
  assert.equal(result!.question?.note.body, '비교는 글로.')
  assert.equal(result!.question.was, '비교는 표로.')
  assert.match(result!.question!.seen![0], /^2032-03-01 09:30 ‘비교’ 문서를 고침/)
  // Asked once, never again.
  await entry('2032-03-02 09:00', '또 비교해 줘')
  const again = await night({
    today: '2032-03-03',
    propose: (n) => ({
      save: [{ title: '비교는 표', kind: 'preference', body: '비교는 글로.', seen: [n('또 비교')] }]
    })
  })
  assert.equal(again.result!.question, undefined)
})

test('M5: the answer to a morning question changes even what was confirmed, unless it is out of date', async (t) => {
  const { memory, entry, night, find } = await setup(t)
  const table = { title: '비교는 표', kind: 'preference', body: '비교는 표로.' } as const
  const words = (body: string) => (n: (w: string) => number) => ({
    save: [{ ...table, body, seen: [n('| 표 |')] }]
  })
  const change = (day: string) =>
    memory.journal(
      day,
      '## 09:30 달맞이\n' + noted('did', '‘비교’ 문서를 고침') + '\n' + noted('removed', '“| 표 |”')
    )
  await memory.save(table, undefined, { confirmed: true })
  await entry('2032-03-01 09:00', '비교해 줘')
  await change('2032-03-01')
  await night({ propose: words('비교는 글로.') })
  // Two answers at the same moment count as one.
  const both = await Promise.all([memory.answer('2032-03-02', true), memory.answer('2032-03-02', true)])
  assert.deepEqual(both.sort(), [false, true])
  const now = (await find('비교는 표'))!
  assert.deepEqual([now.body, now.confirmed], ['비교는 글로.', true])

  await change('2032-03-02')
  await night({ today: '2032-03-03', propose: words('비교는 그림으로.') })
  await memory.save({ ...table, body: '비교는 표와 글로.' }, undefined, { confirmed: true })
  assert.equal(await memory.answer('2032-03-03', true), false)
  assert.equal((await find('비교는 표'))!.body, '비교는 표와 글로.')
  assert.equal(await memory.answer('2032-03-03', false), true)
  assert.equal((await find('비교는 표'))!.body, '비교는 표와 글로.')
})

test('a memory adds up its evidence, and its last version is kept', async (t) => {
  const { memory, entry, night, find } = await setup(t)
  await entry('2032-03-01 09:00', '구독은 월 2,900원으로 하자.')
  const price = (n: (w: string) => number, words: string) => ({
    save: [{ title: '구독료', kind: 'decision', body: words, seen: [n(words)], quote: words }]
  })
  await night({ propose: (n) => price(n, '구독은 월 2,900원') })
  await entry('2032-03-02 09:00', '구독은 월 3,900원으로 올리자.')
  const { result } = await night({ today: '2032-03-03', propose: (n) => price(n, '구독은 월 3,900원') })
  assert.deepEqual((await find('구독료'))!.seen, [
    '2032-03-01 09:00 “구독은 월 2,900원”',
    '2032-03-02 09:00 “구독은 월 3,900원”'
  ])
  await memory.revert(result!.changes[0])
  assert.equal((await find('구독료'))!.body, '구독은 월 2,900원')
})

test('two that say the same become one, with the evidence of both', async (t) => {
  const { memory, entry, night, find, titles } = await setup(t)
  const seen = (time: string) => ({ seen: [`2032-02-01 ${time} “${time}”`], checked: true })
  await memory.save(
    { title: '표 먼저', kind: 'preference', body: '표를 먼저.' },
    undefined,
    seen('09:00')
  )
  await memory.save({ title: '표부터', kind: 'preference', body: '표부터.' }, undefined, seen('10:00'))
  await entry('2032-03-01 09:00', '안녕')
  const { result, judged } = await night({
    propose: () => ({ archive: [{ title: '표부터', into: '표 먼저' }] }),
    judge: () => ({ verdict: 'drop' })
  })
  assert.match(judged[0], /"to_be_removed":true,"other_note":"표를 먼저\."/)
  assert.deepEqual(await titles(), ['표 먼저'])
  assert.equal((await find('표 먼저'))!.seen.length, 2)
  assert.equal(result!.changes[0].op, 'archive')
})

test('a title that no longer holds gives way to one that fits, but only once that one is kept', async (t) => {
  const { memory, entry, night, find, titles } = await setup(t)
  const old = '카카오 로그인만 제공'
  const seen = ['2032-02-01 09:00 “카카오만”']
  await memory.save({ title: old, kind: 'decision', body: '카카오만.' }, undefined, {
    seen,
    checked: true
  })
  await entry('2032-03-01 09:00', '구글 로그인도 넣자')
  const propose = (at: (words: string) => number) => ({
    save: [
      {
        title: '로그인 방법',
        kind: 'decision',
        body: '카카오와 구글.',
        seen: [at('구글')],
        quote: '구글 로그인도 넣자'
      }
    ],
    archive: [{ title: old, into: '로그인 방법' }]
  })
  const outdated = (note: string) => note.includes('to_be_removed')
  await night({ propose, judge: () => ({ verdict: 'drop' }) })
  assert.deepEqual(await titles(), [old])
  await entry('2032-03-02 09:00', '구글 로그인도 넣자, 꼭')
  const { result, judged } = await night({
    today: '2032-03-03',
    propose,
    judge: (note) => ({ verdict: outdated(note) ? 'drop' : 'keep' })
  })
  assert.match(judged[0], /"other_note":"카카오와 구글\."/)
  assert.deepEqual(await titles(), ['로그인 방법'])
  assert.equal((await find('로그인 방법'))!.seen[0], seen[0])
  for (const change of result!.changes.toReversed()) await memory.revert(change)
  assert.deepEqual(await titles(), [old])
})

test('nothing in the journal is skipped, however much piled up, and nothing is read twice', async (t) => {
  const { memory, entry, night } = await setup(t)
  for (let day = 1; day <= 9; day++)
    for (let i = 0; i < 20; i++)
      await entry(
        `2032-02-0${day} 10:${String(i).padStart(2, '0')}`,
        `일 ${day}-${i}. ` + '가'.repeat(1100)
      )
  const seen: string[] = []
  const first = await night()
  assert.equal(first.asked.length, 3)
  const second = await night({ today: '2032-03-03' })
  for (const prompt of [...first.asked, ...second.asked]) {
    assert(prompt.length < 60000)
    seen.push(...prompt.match(/일 \d-\d+\. /g)!)
  }
  assert.equal(seen.length, 180)
  assert.equal(new Set(seen).size, 180)
  assert.deepEqual(seen.slice(0, 2), ['일 1-0. ', '일 1-1. '])
  assert.equal((await night({ today: '2032-03-04' })).asked.length, 0)
  // Something that comes in later under an old day is still read.
  await entry('2032-02-03 23:00', '늦게 온 일')
  assert.match((await night({ today: '2032-03-04' })).asked[0], /늦게 온 일/)
  assert.equal((await memory.pages('', '2033-01-01')).unread.length, 0)
})

test('a night without an answer leaves everything as it was, and the next one has it all', async (t) => {
  const { memory, entry, night, titles } = await setup(t)
  await entry('2032-03-01 09:00', '지도는 맵리브레로 가자')
  const propose = (n: (w: string) => number) => ({
    save: [{ ...decision('지도'), seen: [n('맵리브레')], quote: '지도는 맵리브레로 가자' }]
  })
  const broken = [
    async () => undefined,
    async () => '모르겠어요',
    async () => assert.fail('no model'),
    async (prompt: string) => (prompt.startsWith('You look') ? JSON.stringify(propose(() => 1)) : '…')
  ]
  const { dream } = await import('../src/arcadia/dream.ts')
  for (const think of broken)
    assert.equal(await dream(memory, { today, projects: [], think }).catch(() => undefined), undefined)
  assert.deepEqual([await titles(), await memory.dreams()], [[], []])
  await night({ propose })
  assert.deepEqual(await titles(), ['지도'])
})

test('days and events are found again, and what was forgotten stays buried', async (t) => {
  const { memory, entry } = await setup(t)
  await entry('2032-02-01 09:00', '사진이 왜 느려?', '- 답: 원본을 그대로 올려서예요.')
  await entry('2032-02-02 09:00', '회의는 화요일 열 시야')
  await entry('2032-02-03 09:00', '지도 색 바꿔 줘')
  const found = await memory.history({ query: '사진 업로드 느린 까닭' })
  assert.deepEqual(
    found.map((e) => e.day),
    ['2032-02-01']
  )
  assert.deepEqual(
    (await memory.history({ from: '2032-02-02', to: '2032-02-03' })).map((e) => e.time + ' ' + e.day),
    ['09:00 2032-02-02', '09:00 2032-02-03']
  )
  await memory.save({ title: '화요일 회의', kind: 'fact', body: '회의는 화요일.' }, undefined, {
    seen: ['2032-02-02 09:00 “회의는 화요일 열 시야”']
  })
  await memory.forget('화요일 회의')
  assert.deepEqual(await memory.history({ query: '화요일 회의' }), [])
  assert.equal((await memory.history({ from: '2032-02-01' })).length, 2)
})

test('a night of an earlier version can still be taken back', async (t) => {
  const { memory, find } = await setup(t)
  await memory.save({ title: '차례', kind: 'fact', body: '수요일' }, project)
  await memory.saveDream({ date: today, digest: '', changes: [] })
  const file = join(memory.root, '꿈', today + '.json')
  const { digest, date } = JSON.parse(await readFile(file, 'utf8'))
  const change = { op: 'save', title: '차례', because: '', before: '월요일', after: '수요일' }
  const was = { kind: 'decision', home: { id: 'p1', name: '달맞이' } }
  await writeFile(file, JSON.stringify({ date, digest, changes: [{ ...change, kind: 'fact', was }] }))
  const [night] = await memory.dreams()
  await memory.revert(night.changes[0])
  const back = (await find('차례'))!
  assert.deepEqual([back.body, back.kind, back.projectId], ['월요일', 'decision', 'p1'])
})

test('one thing changed three times is one piece of evidence', () => {
  assert.equal(
    strength([
      '2032-03-01 09:00 ‘요금 비교’ 문서를 고침',
      '2032-03-02 09:00 ‘요금 비교’ 문서를 고침',
      '2032-03-03 09:00 그대로 둠 ‘다른 것’ 문서',
      '2032-03-04 09:00 “표만 줘”'
    ]),
    2
  )
})

test('M6: a night with many changes is still shown and can be taken back', async (t) => {
  const { memory } = await setup(t)
  const page = '표부터 보여 줘. '.repeat(400)
  const change = {
    op: 'save' as const,
    title: '차례',
    because: '',
    before: page,
    after: page,
    was: page
  }
  await memory.saveDream({ date: today, digest: '', changes: Array(6).fill(change) })
  assert.equal((await memory.dreams())[0]?.changes.length, 6)
})

test('a page too large to be read is kept when its title is written again', async (t) => {
  const { memory } = await setup(t)
  await memory.save({ title: '긴 글', kind: 'fact', body: '처음' })
  const large = '손으로 적은 글. '.repeat(5000)
  await writeFile(join(memory.root, '기억', '긴 글.md'), large)
  await memory.save({ title: '긴 글', kind: 'fact', body: '새 글' })
  const [old] = (await readdir(join(memory.root, '지난 기억'))).filter((name) =>
    name.startsWith('긴 글')
  )
  assert.equal(await readFile(join(memory.root, '지난 기억', old), 'utf8'), large)
})

test('the same title in another project is another memory, and nothing is taken over', async (t) => {
  const { memory, entry, night, titles } = await setup(t)
  const other = { id: 'p2', name: '별똥별' }
  const rule = (body: string) => ({ title: '출시 순서', kind: 'fact' as const, body })
  await memory.save(rule('태그부터.'), project, { confirmed: true })
  const beta = (await memory.save(rule('금요일에.'), other))!.memory
  assert.deepEqual([beta.title, beta.confirmed], ['출시 순서 (별똥별)', false])
  // Saying it again there, or everywhere while working there, stays with that one.
  await memory.save(rule('목요일에.'), other)
  await memory.remember({ ...rule('어디서나.'), everywhere: true }, other, [], true)
  await entry('2032-03-01 09:00', '출시는 월요일이야')
  await night({
    projects: [project, { id: 'p3', name: '혜성' }],
    propose: (n) => ({ save: [{ ...rule('월요일에.'), project: '혜성', seen: [n('월요일')] }] })
  })
  assert.deepEqual(await titles(), ['출시 순서', '출시 순서 (별똥별)', '출시 순서 (혜성)'])
  const first = (await memory.list()).find((m) => m.title === '출시 순서')!
  assert.deepEqual([first.body, first.confirmed], ['태그부터.', true])
  // Making it count everywhere from its own project is still the same memory.
  await memory.save({ ...rule('늘 태그부터.'), everywhere: true }, project)
  assert.equal((await memory.list()).length, 3)
})

test('M1: what was forgotten stays forgotten after hundreds of later changes and refusals', async (t) => {
  const { memory, entry, night, titles } = await setup(t)
  await memory.save({ title: '옛 직장', kind: 'fact', body: '달빛상사에 다닌다.' })
  await memory.forget('옛 직장')
  for (let i = 0; i < 41; i++) {
    await memory.save({ title: '잊을 것', kind: 'fact', body: '잊을 것 ' + i })
    await memory.forget('잊을 것')
  }
  for (let i = 0; i < 402; i++) await memory.save({ title: '상태', kind: 'fact', body: '판 ' + i })
  assert((await memory.refused(Infinity)).some((r) => r.title === '옛 직장'))
  await entry('2032-03-01 09:00', '요즘 어디 다니더라')
  await night({
    propose: (n) => ({
      save: [{ title: '직장', kind: 'fact', body: '달빛상사에 다닌다.', seen: [n('어디')] }]
    })
  })
  assert.deepEqual(await titles(), ['상태'])
})

test('M5: a page somebody wrote or changed in an editor is theirs, and no night rewrites it', async (t) => {
  const { memory, entry, night, find } = await setup(t)
  const file = (title: string) => join(memory.root, '기억', title + '.md')
  await memory.save({ title: '빌드', kind: 'fact', body: '밤에 돈다.' })
  await memory.guess({ title: '표', kind: 'preference', body: '표로.' }, undefined, ['하나'])
  for (const title of ['빌드', '표'])
    await writeFile(file(title), (await readFile(file(title), 'utf8')).replace(/.\n$/, ' 손으로.\n'))
  await writeFile(file('직접'), '머리말 없이 적은 글')
  // A page from before carries no print and stays what it was.
  await writeFile(file('옛것'), '---\nkind: fact\nconfirmed: false\nguess: true\n---\n\n옛 글\n')
  const state = async () => (await memory.list()).map((m) => [m.title, m.confirmed, m.guess]).sort()
  assert.deepEqual(await state(), [
    ['빌드', true, false],
    ['옛것', false, true],
    ['직접', true, false],
    ['표', true, false]
  ])
  await entry('2032-03-01 09:00', '빌드는 아침에 돌려')
  const { result } = await night({
    propose: (n) => ({
      save: [{ title: '빌드', kind: 'fact', body: '아침에 돈다.', seen: [n('아침')] }]
    })
  })
  assert.equal((await find('빌드'))!.body, '밤에 돈다 손으로.')
  assert.equal(result!.question?.note.body, '아침에 돈다.')
})

test('M1: a page named by hand is changed, answered for and forgotten under its own name', async (t) => {
  const { memory } = await setup(t)
  await memory.list()
  const notes = join(memory.root, '기억')
  const long = '아주 긴 제목 '.repeat(12).trim()
  for (const name of ['C# tips', '회의 시간'.normalize('NFD'), long, '[초안]  메모.']) {
    await writeFile(join(notes, name + '.md'), '손으로 적은 글.\n')
    const [page] = await memory.list()
    assert.equal(page.title, name.normalize('NFC'))
    await memory.save({ title: page.title, kind: 'fact', body: '고친 글.' }, undefined, {
      confirmed: true
    })
    await memory.check(page.title)
    assert(await memory.join(page.title, ['하나']))
    assert.deepEqual(await readdir(notes), [name + '.md'])
    const gone = (await memory.forget(page.title))!
    assert.deepEqual(await readdir(notes), [])
    assert.equal((await memory.refused())[0].title, page.title)
    assert.equal(await memory.restore(gone.name), true)
    assert.deepEqual(await readdir(notes), [name + '.md'])
    await memory.forget(page.title)
  }
})

test('M5: a guess named by hand can be settled, and a night that put it away taken back', async (t) => {
  const { memory, titles } = await setup(t)
  await memory.list()
  const notes = join(memory.root, '기억')
  const header = '---\nkind: preference\nconfirmed: false\nguess: true\n---\n\n'
  await writeFile(join(notes, 'C# style.md'), header + '짧게.\n')
  const gone = (await memory.archive('C# style'))!
  const change = { op: 'archive' as const, title: 'C# style', because: '' }
  assert.equal(await memory.revert({ ...change, was: gone.text, file: gone.file }), true)
  assert.deepEqual(await readdir(notes), ['C# style.md'])
  await memory.saveDream({
    date: today,
    digest: '',
    changes: [],
    question: {
      text: '?',
      note: { title: 'C# style', kind: 'preference', body: '짧게.' },
      status: 'pending'
    }
  })
  assert.equal(await memory.answer(today, true), true)
  assert.deepEqual(await readdir(notes), ['C# style.md'])
  assert.equal((await memory.list())[0].confirmed, true)
  await writeFile(join(notes, 'C# style.md'), header + '길게.\n')
  await memory.settle('c# STYLE', false)
  assert.deepEqual(await titles(), [])
})

test('M5: other capitals are the same title, and two old pages that differ in them stay apart', async (t) => {
  const { memory, titles, find } = await setup(t)
  const rule = (title: string, body: string) => ({ title, kind: 'fact' as const, body })
  await memory.save(rule('Login methods', 'Only Kakao.'), undefined, { confirmed: true })
  const second = rule('Login Methods', 'Google as well.')
  assert.equal(await memory.remember(second, undefined, [], false), 'confirmed')
  await memory.guess(second, undefined, ['하나'])
  await memory.save(rule('Signing in', 'See [[LOGIN methods]].'))
  assert.deepEqual(await titles(), ['Login methods', 'Signing in'])
  assert.equal((await find('Login methods'))!.body, 'Only Kakao.')
  assert.deepEqual(
    (await memory.recall('Signing in')).map((m) => m.title),
    ['Signing in', 'Login methods']
  )
  await writeFile(join(memory.root, '기억', 'login methods.md'), '---\nkind: fact\n---\n\n옛 글.\n')
  await memory.save(rule('login methods', '새 글.'))
  assert.equal((await find('login methods'))!.body, '새 글.')
  await memory.forget('login methods')
  assert.deepEqual(await titles(), ['Login methods', 'Signing in'])
})

test('M1: a page written without a header is refused like any other, and comes back as it was', async (t) => {
  const { memory, find } = await setup(t)
  await memory.list()
  const file = join(memory.root, '기억', '연봉.md')
  const headed = '---\r\nkind: fact\r\nconfirmed: true\r\n---\r\n\r\n삼월에 정해.\r\n'
  for (const page of [
    '삼월에 연봉을 다시 정해.\n',
    '\uFEFF삼월에 정해.\r\n둘째 줄.\r\n',
    '---\n줄로 시작하는 글\n',
    headed,
    '\uFEFF' + headed
  ]) {
    await writeFile(file, page)
    const gone = (await memory.forget('연봉'))!
    const [refused] = await memory.refused()
    assert.equal(refused.title, '연봉')
    assert.match(refused.body, /삼월|줄로/)
    assert.equal(await memory.restore(gone.name), true)
    assert.equal(await readFile(file, 'utf8'), page)
    assert.equal((await find('연봉'))!.confirmed, true)
    assert.deepEqual(await memory.refused(), [])
    await rm(file)
  }
})

test('M2: a byte order mark changes nothing about what a page is', async (t) => {
  const { memory } = await setup(t)
  await memory.guess({ title: '제목', kind: 'preference', body: '짧게.' }, project, ['하나'])
  const file = join(memory.root, '기억', '제목.md')
  await writeFile(file, '\uFEFF' + (await readFile(file, 'utf8')))
  const [page] = await memory.list()
  assert.deepEqual([page.body, page.guess, page.confirmed, page.projectId], ['짧게.', true, false, 'p1'])
})

test('a memory taught again after it was forgotten is kept up to date', async (t) => {
  const { memory, entry, night, find } = await setup(t)
  const other = { id: 'p2', name: '별똥별' }
  const day = (body: string) => ({ title: '출시일', kind: 'fact' as const, body })
  await memory.save(day('금요일.'))
  await memory.forget('출시일')
  await memory.save({ ...day('목요일.'), title: '마감' }, other)
  await memory.forget('마감')
  await memory.save(day('월요일.'))
  await entry('2032-03-01 09:00', '이제 화요일에 출시해')
  let told = ''
  await night({
    projects: [project],
    propose: (n, prompt) => {
      told = prompt.split('had forgotten:')[1].split('\nNew entries:')[0]
      return {
        save: [
          { ...day('화요일.'), seen: [n('화요일')] },
          // What one project turned down says nothing about another.
          { ...day('수요일.'), title: '마감', project: '달맞이', seen: [n('화요일')] }
        ]
      }
    }
  })
  assert.equal((await find('출시일'))!.body, '화요일.')
  assert.equal((await find('마감'))!.body, '수요일.')
  assert.doesNotMatch(told, /금요일/)
  assert.match(told, /목요일/)
})

test('M3: a quote is a whole thing they said, or enough of one to be no chance', () => {
  assert(quoted('네', ['네']))
  assert(quoted('네, 영어로 해요.', ['아니. 네, 영어로 해요. 그리고 짧게.']))
  assert(quoted('Yes.', ['Sure thing. Yes.']))
  assert(!quoted('o', ['how is it going']))
  assert(!quoted('the', ['move the deadline to May']))
  assert(!quoted('영어로', ['네, 영어로 해요.']))
  assert(quoted('the deadline', ['move the deadline to May']))
  const [entry] = entriesIn(
    '2032-03-01',
    '## 10:00 달맞이\n' +
      noted('chose', 'Shall we drop Kakao login? → No, keep it (the others: Drop Kakao login)')
  )
  assert.deepEqual(theirs(entry), ['No, keep it'])

  // Whatever the question looks like, none of it is theirs.
  const asked = 'Move the login (the others stay) → drop Kakao?'
  assert.equal(answerIn(choiceMade(asked, 'No', ['Yes'])), 'No')
  assert.equal(answerIn(choiceMade(asked, 'first A → then B', [])), 'first A -> then B')
  assert.equal(answerIn(asked + ' → No (the others: Yes)'), 'No')
})

test('M2: a byte order mark hides nothing of a day', () => {
  const day = '## 09:00 달맞이\n- 부탁: 하나\n\n## 09:10 달맞이\n- 부탁: 둘\n'
  assert.deepEqual(entriesIn('2032-03-01', '\uFEFF' + day), entriesIn('2032-03-01', day))
  assert.equal(entriesIn('2032-03-01', day).length, 2)
})

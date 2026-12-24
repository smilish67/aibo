import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { language, speak } from '@aibo/words'
import { goesAlong, wentAlong } from '../src/arcadia/along.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { deeds } from '../src/arcadia/deeds.ts'
import { theirs } from '../src/arcadia/journal.ts'
import { labelled } from '../src/arcadia/note.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { sql } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { changeDocument } from '../src/assistant/edit-document.ts'
import { installAssistant } from '../src/assistant/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { compose } from '../src/desk/markdown.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { watching } from './watching.ts'

// Tastes go along by themselves when something is made (docs/policy.md, M8).

type Steps = [string, unknown][]
let restore: () => void
let root: string
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-along-'))
  restore = await fakeAgent(root, 'agy', 'codex')
})
after(async () => {
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

async function until<T>(look: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const found = await look()
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw Error('it never happened')
}
const page = (title: string, ...lines: string[]): Steps => [
  ['say', `<document title="${title}">\n${lines.join('\n')}\n</document>`]
]

async function room(t: TestContext) {
  const app = await live(t, [installWork, installDesk, installAssistant, installArcadia])
  const { owner, project, base, p, w, ctx } = app
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
  const memory = memoryOf(ctx, actor)
  const here = { id: p, name: '드래곤' }
  const taste = (title: string, body: string, more: object = {}, backing = {}) =>
    memory.save({ title, kind: 'preference', body, ...more }, here, backing)
  const seen = await watching(t, app)
  const ask = asking(app)

  /** Aibo tells what came of something that was made. */
  async function news() {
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
    const frames = (await response.text()).split('\n').filter((line) => line.startsWith('{'))
    return { frames: frames.join('\n'), result: JSON.parse(frames.at(-1)!).result }
  }
  /** Has something made and waits until it is there. */
  async function make(title: string, desk: Steps, kind = 'document') {
    await ask([
      ['quiet', ['make', { title, kind }]],
      ['desk', { [title]: desk }],
      ['say', '…']
    ])
    await seen.making(title, ({ state }) => state === 'done')
    return news()
  }
  /** All that whoever makes it was told with its task. */
  async function heard(title: string, kind = 'document'): Promise<string> {
    const copy = join(root, randomUUID())
    await make(title, [['copy', copy]], kind)
    return readFile(copy, 'utf8')
  }
  const idOf = async (title: string) => (await seen.making(title, ({ card }) => card)).card!
  const vault = base + '/arcadia/vault'
  const counts = () => owner.api(vault + '/along?project=' + p)
  const by = (id: string) => owner.api(vault + '/along/' + id)
  const documents = project + '/documents/'
  /** The person changes a document by hand. */
  async function rewrite(id: string, markdown: string) {
    const { revision, title } = await owner.api(documents + id)
    const { snapshot, plainText } = compose(markdown, title)
    await owner.api(documents + id, 'PUT', { revision, snapshot, plainText })
  }
  /** Makes a document and waits until Aibo has noted how it left it. */
  async function written(title: string, ...lines: string[]) {
    await make(title, page(title, ...lines))
    const id = await idOf(title)
    await until(async () => (await deedFile(id)) !== undefined)
    return id
  }
  const deedFile = (id: string) =>
    readFile(join(memory.root, '..', 'made', id + '.json'), 'utf8').catch(() => undefined)
  return {
    ...app,
    actor,
    memory,
    taste,
    seen,
    ask,
    make,
    heard,
    news,
    idOf,
    vault,
    counts,
    by,
    rewrite,
    written
  }
}
const lines = (told: string) => told.split('\n').filter((line) => /^\[m\d+/.test(line))

test('M8: what there was no room for at first comes to mind with the words it fits, once', async (t) => {
  const { memory, taste, ask } = await room(t)
  for (let i = 0; i < 45; i++)
    await taste(`순서 ${i}`, `${i}번째로 정한 순서대로 하나씩 해 나간다. `.repeat(8), {
      everywhere: true
    })
  await memory.save(
    { title: '비행기 자리', kind: 'fact', body: '언제나 창가 자리로 잡는다.' },
    undefined
  )
  /** All it is told with these words. */
  const told = async (words: string) => JSON.parse((await ask([['whole', words]])).text).whole as string

  const first = await told('좋은 아침이에요.')
  assert.match(first, /\nMore, by title: .*비행기 자리/)
  assert.doesNotMatch(first, /창가 자리로/)
  assert.match(
    await told('제주 가는 비행기 표를 잡아 주세요.'),
    /This comes to your mind with it:\n- \[fact\] 비행기 자리: 언제나 창가 자리로 잡는다\./
  )
  assert.doesNotMatch(await told('비행기 표는 아침 것으로요.'), /창가 자리로/)
})

test('M8: what was said once goes along with the next document, in the same message as its task', async (t) => {
  const { taste, heard, ask } = await room(t)
  await ask([['say', '네.']])
  await taste('결정 먼저', '회의록은 결정한 것부터 적는다.')
  const told = await heard('오늘 아침 모임 정리')
  assert.match(told, /Make “오늘 아침 모임 정리”/)
  assert.deepEqual(lines(told), ['[m1] 결정 먼저: 회의록은 결정한 것부터 적는다.'])
  assert.match(told, /how the user wants such things[^\n]*permission for anything/)
  assert.match(told, /<by>m1 c1<\/by>/)
})

test('M8: a taste of another project, a guess that showed once and what was forgotten stay behind', async (t) => {
  const { memory, taste, heard } = await room(t)
  await taste('남길 것', '짧게 쓴다.')
  await memory.save(
    { title: '다른 곳', kind: 'preference', body: '길게 쓴다.' },
    { id: randomUUID(), name: '달' }
  )
  await memory.guess({ title: '짐작', kind: 'preference', body: '표를 좋아한다.' }, undefined, [
    '2026-12-01 09:00 뺀 글'
  ])
  await taste('잊은 것', '이모지를 넣는다.')
  await memory.forget('잊은 것')
  const told = await heard('정리')
  assert.deepEqual(lines(told), ['[m1] 남길 것: 짧게 쓴다.'])
})

test('M8: with many memories the ones for the skill come first, and never more than there is room for', async (t) => {
  const { memory, taste, p } = await room(t)
  const long = '가나다라마바사아자차카타파하 '.repeat(40)
  await taste('화면 배움', '버튼은 아래에 둔다.', {}, { skill: 'views' })
  await taste('늘 지킬 것', '존댓말로 쓴다.')
  await taste('어떤 때', '표를 넣는다.', { when: '비교할 때' })
  await memory.save({ title: '요금', kind: 'fact', body: '달빛 요금제는 4900원이다.' })
  await memory.save({ title: '상관없는 사실', kind: 'fact', body: '서버는 도쿄에 있다.' })
  const titles = async (room?: number) =>
    (await memory.along('달빛 요금제', p, ['views'], room)).map((m) => m.title)
  assert.deepEqual(await titles(), ['화면 배움', '요금', '늘 지킬 것', '어떤 때'])

  for (let i = 0; i < 20; i++) await taste('긴 취향 ' + i, i + ' ' + long)
  const chosen = await memory.along('달빛 요금제', p, ['views'])
  assert.deepEqual(
    chosen.slice(0, 2).map((m) => m.title),
    ['화면 배움', '요금']
  )
  const size = chosen.reduce((sum, m, i) => sum + labelled(m, 'm' + (i + 1)).length, 0)
  assert.ok(size <= 1500 && size > 900, String(size))
  assert.ok(labelled(chosen.at(-1)!, 'm9').length < 340)
})

test('M8: a memory in Korean is found while the app is in English, through the name of the kind', async (t) => {
  const { memory, actor, ctx, p } = await room(t)
  await memory.save({ title: '머리말', kind: 'fact', body: '문서 머리말은 한 줄이다.' })
  const before = language()
  speak('en')
  t.after(() => speak(before))
  const told = { memories: [], corrected: [] }
  const text = await goesAlong(ctx, actor, p, { kind: 'document', words: ['sum up'], skills: [], told })
  assert.match(text!, /\[m1\] 머리말/)
})

test('M8: what is corrected by hand counts from the next document on, until it was not meant so', async (t) => {
  const { written, rewrite, heard, ask, memory, actor, ctx, p, owner, vault, project } = await room(t)
  const first = await written('첫 문서', '# 결론', '', '달빛으로 갑니다.', '', '길게 풀어 쓴 머리말')
  await rewrite(first, '# 결론\n\n달빛으로 갑니다.\n\n사람이 넣은 줄')

  // Nothing of it for a view.
  assert.doesNotMatch(await heard('달 화면', 'view'), /\[c1\]/)
  const told = await heard('둘째 모임')
  assert.match(told, /\[c1\] document ‘첫 문서’: removed “길게 풀어 쓴 머리말”, added “사람이 넣은 줄”/)
  assert.match(told, /corrected by hand[^\n]*facts of that one thing/)

  // None of it passes for words of the person.
  const entries = await memory.history({ from: localDay(new Date()) })
  assert.ok(entries.length)
  assert.ok(!entries.flatMap(theirs).some((words) => words.includes('사람이 넣은 줄')))

  await owner.api(vault + '/along/corrected', 'POST', { id: first, right: false })
  assert.doesNotMatch(await heard('셋째 모임'), /\[c1\]/)
  await owner.api(vault + '/along/corrected', 'POST', { id: first, right: false }, 404)

  // What Aibo changes itself is not the person's.
  const own = await written('내가 고칠 문서', '처음 글')
  const { revision } = await owner.api(project + '/documents/' + own)
  const changed = await changeDocument(
    ctx,
    actor,
    p,
    own,
    { text: '아이보가 다시 쓴 글' },
    { read: revision, undoable: () => {} }
  )
  assert.ok(!('refused' in changed))
  await ask([['say', '네.']])
  assert.doesNotMatch(await heard('넷째 모임'), /\[c1\]/)
})

test('M8: what was corrected in this project comes before what was corrected later elsewhere', async (t) => {
  const { owner, base, p, ctx, actor } = await room(t)
  const { id: moon } = await owner.api(base + '/projects', 'POST', { name: '달', keyPrefix: 'MOON' })
  const mine = deeds(ctx, actor)
  for (const [project, title] of [
    [p, '여기'],
    [moon, '달 하나'],
    [moon, '달 둘'],
    [moon, '달 셋']
  ]) {
    const documents = `${base}/projects/${project}/documents`
    const { id } = await owner.api(documents, 'POST', { title, initialText: '아이보가 쓴 글' })
    await mine.leave(id)
    const { revision } = await owner.api(documents + '/' + id)
    const { snapshot, plainText } = compose('사람이 고친 글', title)
    await owner.api(documents + '/' + id, 'PUT', { revision, snapshot, plainText })
  }
  const titles = async (project: string) =>
    (await mine.lately(['document'], project)).map(({ title }) => title)
  assert.deepEqual(await titles(p), ['여기', '달 셋', '달 둘'])
  assert.deepEqual(await titles(moon), ['달 셋', '달 둘', '달 하나'])
  assert.deepEqual(await mine.lately(['view'], p), [])
})

test('M8: what shaped a document is named unheard, and can be seen and put right beside it', async (t) => {
  const { taste, make, idOf, counts, by, owner, vault, memory, project } = await room(t)
  await taste('결정 먼저', '결정한 것부터 적는다.')
  await taste('짧게', '짧게 쓴다.')
  const { frames, result } = await make('모임', [
    ...page('모임', '# 결정', '금요일에 냅니다. <by>m2</by>'),
    ['say', '다 썼어요. <b'],
    ['say', 'y>m1 m9 c7</b'],
    ['say', 'y>']
  ])
  assert.equal(result.text, '다 썼어요.')
  assert.doesNotMatch(frames, /<\/?b|m9 c7/)
  const id = await idOf('모임')
  assert.doesNotMatch((await owner.api(project + '/documents/' + id)).plainText, /<by>|m2/)
  assert.doesNotMatch(await memory.day(localDay(new Date())), /m9 c7<\/by>.*\n- 만든|- 대답: .*<by>/)

  assert.deepEqual(await counts(), { [id]: 2 })
  const file = await readFile(join(memory.root, '..', 'along', id + '.json'), 'utf8')
  assert.equal(JSON.parse(file).memories.length, 2)
  assert.deepEqual(JSON.parse(file).corrected, [])
  const went = await by(id)
  assert.deepEqual(went.corrected, [])
  assert.equal(went.handed, undefined)
  assert.deepEqual(went.memories.map((m: { title: string }) => m.title).sort(), ['결정 먼저', '짧게'])
  assert.deepEqual(
    [went.memories[0].kind, went.memories[0].confirmed, went.memories[0].times],
    ['preference', false, 0]
  )

  await owner.api(vault + '/note', 'PUT', { title: '짧게', body: '한 쪽을 넘기지 않는다.' })
  await owner.api(vault + '/archive', 'POST', { title: '결정 먼저' })
  assert.deepEqual(
    (await by(id)).memories.map((m: { body: string }) => m.body),
    ['한 쪽을 넘기지 않는다.']
  )
  assert.deepEqual(await counts(), { [id]: 1 })
  assert.deepEqual(await owner.api(vault + '/along?project=' + randomUUID()), {})
})

test('M8: issues and views that were made say what they went by as well', async (t) => {
  const { taste, make, counts, db } = await room(t)
  await taste('짧게', '짧게 쓴다.')
  await make(
    '할 일',
    [
      ['quiet', ['write_issues', { issues: [{ title: '우유 사기' }] }]],
      ['say', '적었어요. <by>m1</by>']
    ],
    'issues'
  )
  await make(
    '진행판',
    [
      ['say', '<view title="진행판">\n<p>진행</p>\n</view>'],
      ['say', '그렸어요. <by>m1</by>']
    ],
    'view'
  )
  const made = await db.rows<{ id: string }>(sql`SELECT id FROM issues UNION SELECT id FROM board_cards`)
  assert.equal(made.length, 2)
  assert.deepEqual(await counts(), Object.fromEntries(made.map(({ id }) => [id, 1])))
})

test('M8: without a name said at the end, nothing is claimed', async (t) => {
  const { taste, make, idOf, counts, owner, vault } = await room(t)
  await taste('짧게', '짧게 쓴다.')
  await make('모임', [...page('모임', '글'), ['say', '다 썼어요. <by></by>']])
  const id = await idOf('모임')
  assert.deepEqual(await counts(), {})
  await owner.api(vault + '/along/' + id, 'GET', undefined, 404)
})

test('M8: what the person says later brings only what is new, and adds to what was used', async (t) => {
  const { taste, ask, seen, news, idOf, by } = await room(t)
  await taste('짧게', '짧게 쓴다.')
  await ask([
    ['quiet', ['make', { title: '모임', kind: 'document' }]],
    ['desk', { 모임: [...page('모임', '글'), ['say', '다 썼어요. <by>m1</by>']] }],
    ['say', '…']
  ])
  await seen.making('모임', ({ state }) => state === 'done')
  await news()
  const id = await idOf('모임')
  await taste('존댓말', '존댓말로 쓴다.')
  const first = seen.frames.length
  const copy = join(root, randomUUID())
  await ask([
    ['quiet', ['tell', { title: '모임' }]],
    ['desk', { 모임: [['copy', copy], ...page('모임', '고친 글'), ['say', '고쳤어요. <by>m2</by>']] }],
    ['say', '…']
  ])
  await until(async () =>
    seen.frames.slice(first).find((f) => f.type === 'making' && f.making.state === 'done')
  )
  const told = await readFile(copy, 'utf8')
  assert.deepEqual(lines(told), ['[m2] 존댓말: 존댓말로 쓴다.'])
  await until(async () => (await by(id)).memories.length === 2)
})

test('M1, M8: what is put right or forgotten reaches whoever is still making something', async (t) => {
  const { taste, ask, make, seen, owner, vault, written, rewrite, idOf } = await room(t)
  const first = await written('첫 문서', '달빛으로 갑니다.', '', '긴 머리말')
  await rewrite(first, '달빛으로 갑니다.')
  await taste('짧게', '짧게 쓴다.')
  await taste('존댓말', '존댓말로 쓴다.')
  await make('모임', page('모임', '글'))
  await idOf('모임')
  /** What it is told when the person says something about it once more. */
  async function again() {
    const [from, copy] = [seen.frames.length, join(root, randomUUID())]
    await ask([
      ['quiet', ['tell', { title: '모임' }]],
      ['desk', { 모임: [['copy', copy]] }],
      ['say', '…']
    ])
    await until(async () =>
      seen.frames.slice(from).find((f) => f.type === 'making' && f.making.state === 'done')
    )
    return readFile(copy, 'utf8')
  }
  assert.doesNotMatch(await again(), /\[[mc]\d/, 'it knows all of it')

  await owner.api(vault + '/note', 'PUT', { title: '짧게', body: '한 쪽을 넘기지 않는다.' })
  const changed = await again()
  assert.deepEqual(
    lines(changed).map((line) => line.replace(/\d/, 'n')),
    ['[mn] 짧게: 한 쪽을 넘기지 않는다.']
  )
  assert.match(changed, /has changed/)

  await owner.api(vault + '/archive', 'POST', { title: '존댓말' })
  await owner.api(vault + '/along/corrected', 'POST', { id: first, right: false })
  const gone = await again()
  assert.match(gone, /taken this back[^\n]*: m\d, c1\./)
  assert.doesNotMatch(gone, /존댓말로 쓴다|긴 머리말|how the user wants such things/)
  assert.doesNotMatch(await again(), /taken this back/)
})

test('M8: what went along is let go after ninety days', async (t) => {
  const { taste, actor, ctx, memory } = await room(t)
  const { memory: saved } = (await taste('짧게', '짧게 쓴다.'))!
  const mine = wentAlong(ctx, actor)
  await mine.keep('turn-old', { project: 'p', memories: [saved.id], corrected: [] })
  const file = join(memory.root, '..', 'along', 'turn-old.json')
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  await mine.sweep()
  assert.ok(await mine.of('turn-old'))
  const old = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(
    file,
    JSON.stringify({ ...old, at: new Date(Date.now() - 91 * 86400000).toISOString() })
  )
  await mine.sweep()
  assert.equal(await mine.of('turn-old'), undefined)
})

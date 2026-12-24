import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, before, after, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { noted } from '../src/arcadia/journal.ts'
import { inFront } from '../src/arcadia/note.ts'
import { vault } from '../src/arcadia/vault.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { aNight, type Script } from './a-night.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

const note = (title: string, body: string) => ({ title, body, kind: 'preference' as const })
const date = '2032-03-01'
const words = '이제 월요일 말고 다른 날로, 표부터 보여 줘.'
/** The person said it in what was new that night. */
const said = (change: object) => (entry: (words: string) => number) => ({
  save: [{ ...change, seen: [entry(words)], quote: words }]
})
let root: string
let restore: () => void
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-forget-'))
  restore = await fakeAgent(root)
})
after(async () => {
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})
async function setup(t: TestContext) {
  const { owner, base, project, p, w, db, data, app, origin } = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installArcadia,
    installAssistant
  ])
  const memory = vault(data, { workspaceId: w, userId: owner.userId })
  const path = base + '/arcadia/vault'
  const ask = async (...steps: [string, unknown][]) =>
    (
      await owner.api(project + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps)
      })
    ).text as string
  /** The same, with the steps written so that their words do not stand in the request as well. */
  const unsaid = async (...steps: [string, unknown][]) =>
    (
      await owner.api(project + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps).replace(
          /[가-힣]/g,
          (letter) => '\\u' + letter.charCodeAt(0).toString(16)
        )
      })
    ).text as string
  /** What somebody said that day, and the night after it. */
  let minute = 0
  const night = async (propose: Script['propose'], meanwhile?: Script['meanwhile']) => {
    await memory.journal(date, `## 09:${String(minute++).padStart(2, '0')} 봄\n` + noted('asked', words))
    const { result } = await aNight(memory, { today: date, includeToday: true, propose, meanwhile })
    assert.equal(result?.date, date)
    return result!
  }
  const goesBy = async (projectId?: string) => inFront(await memory.standing(projectId))
  const attempt = async (action: string, payload: object) => {
    const response = await app.inject({
      url: path + action,
      method: 'POST',
      headers: { origin, host: new URL(origin).host, cookie: owner.cookie },
      payload
    })
    assert.equal([200, 409].includes(response.statusCode), true)
    return response.statusCode
  }
  return {
    memory,
    night,
    goesBy,
    attempt,
    ask,
    unsaid,
    path,
    api: owner.api,
    db,
    p,
    w,
    user: owner.userId
  }
}

test('M1: reopening an empty vault cannot bring back an imported rule the person forgot', async (t) => {
  const { path, ask, api, db, p, w, user } = await setup(t)
  const source = randomUUID()
  const title = '회의에서는 표부터'
  await db.rows(sql`INSERT INTO arcadia_notes(id,workspace_id,user_id,project_id,source_transcript_id,content_md)
    VALUES(${randomUUID()},${w},${user},${p},${source},${title})`)
  await db.rows(sql`INSERT INTO arcadia_morning_questions(id,workspace_id,user_id,pattern_summary,proposed_rule_md,evidence_transcript_ids_json,status,shown_date)
    VALUES(${randomUUID()},${w},${user},'세 번',${title},${JSON.stringify([source])},'accepted','2032-02-29')`)
  assert.equal((await api(path)).memories[0].title, title)
  assert.match(await ask(['forget', { title }]), /Forgotten/)
  assert.equal((await api(path)).memories.length, 0)
})

test('M1: forgetting a preference during the night survives a late reply based on the old journal', async (t) => {
  const { memory, ask, night } = await setup(t)
  const first = note('보고서 모양', '표부터 보여 줘.')
  await memory.save(first)
  await night(said({ ...first, body: '표부터 보여 준다.' }), async () => {
    assert.match(await ask(['forget', { title: first.title }]), /Forgotten/)
    assert.equal((await memory.list()).length, 0)
  })
  assert.deepEqual(
    (await memory.list()).map((m) => m.title),
    []
  )
})

test('M1: a rejected guess stays gone when the next night spells the same title in decomposed Unicode', async (t) => {
  const { memory, night, path, api } = await setup(t)
  const first = note('요약', '표를 먼저 본다.')
  await memory.guess(first, undefined, ['첫 번째'])
  await api(path + '/guess', 'POST', { title: first.title, right: false })
  assert.equal((await memory.refused())[0].title, first.title)
  await night(said({ ...first, title: first.title.normalize('NFD') }))
  assert.equal((await memory.list()).length, 0)
})

test('M1: forgetting a fact also removes an exact copy from recall', async (t) => {
  const { ask } = await setup(t)
  const body = '일정표 색상은 보라색이다.'
  const fact = (title: string) => ({ title, body, kind: 'fact' })
  await ask(['remember', fact('일정표')], ['remember', fact('색상 선택')])
  assert.match(await ask(['forget', { title: '일정표' }]), /Forgotten/)
  assert.doesNotMatch(await ask(['recall', { query: '보라색' }]), /보라색/)
})

test('M2: a guess is marked in both recall and the briefing and yields to a correction', async (t) => {
  const { memory, goesBy, ask, path, api } = await setup(t)
  const first = note('도표', '원 그래프')
  await memory.guess(first, undefined, ['하나', '둘', '셋'])
  assert.match(await goesBy(), /a guess/)
  assert.match(await ask(['recall', { query: '도표' }]), /The user never said it/)
  await api(path + '/note', 'PUT', { title: first.title, body: '막대 그래프' })
  await memory.guess(first, undefined, ['넷'])
  assert.match(await goesBy(), /막대 그래프/)
  assert.doesNotMatch(await goesBy(), /a guess|원 그래프/)
})

test('M2: a night pass cannot replace a confirmed decision by spelling its title differently', async (t) => {
  const { memory, night } = await setup(t)
  const first = note('회신', '전화로만')
  await memory.save(first, undefined, { confirmed: true })
  await night(said({ ...first, title: first.title.normalize('NFD'), body: '문자로만' }))
  const [saved] = await memory.list()
  assert.deepEqual([saved.body, saved.confirmed], [first.body, true])
})

test('M2: saying yes to a displayed guess cannot confirm a different guess under the same title', async (t) => {
  const { memory, night, api, path, attempt } = await setup(t)
  const first = note('회의 순서', '발표 먼저')
  await memory.guess(first, undefined, ['하나', '둘', '셋'])
  await night(() => ({}))
  assert.equal((await api(path + '/question')).body, first.body)
  await memory.guess({ ...first, body: '질문 먼저' }, undefined, ['넷'])
  const status = await attempt('/question', { date, decision: 'accept' })
  const [saved] = await memory.list()
  assert.equal(saved.confirmed && saved.body !== first.body, false)
  if (status === 200) assert.equal(saved.body, first.body)
})

test('C1: taking back two nightly changes to one memory returns it to the start of the night', async (t) => {
  const { memory, night, path, api } = await setup(t)
  const first = note('차례', '월요일')
  await memory.save(first)
  for (const body of ['화요일', '수요일']) await night(said({ ...first, body }))
  assert.equal((await memory.list())[0].body, '수요일')
  await api(path + '/undo', 'POST', { date })
  assert.equal((await memory.list())[0].body, first.body)
})

test('C2: restoring an old memory keeps a correction saved under its title since then', async (t) => {
  const { memory, api, path, attempt } = await setup(t)
  const first = note('배포일', '월요일')
  await memory.save(first)
  const { name } = await api(path + '/archive', 'POST', { title: first.title })
  await memory.save({ ...first, body: '금요일' }, undefined, { confirmed: true })
  await attempt('/restore', { name })
  const [saved] = await memory.list()
  assert.deepEqual([saved.body, saved.confirmed], ['금요일', true])
})

test('C1: undo restores the project boundary of a preference that the night made global', async (t) => {
  const { memory, night, goesBy, path, api, p } = await setup(t)
  const first = note('검토자', '노란 팀만 검토')
  await memory.save(first, { id: p, name: '드래곤' })
  const other = randomUUID()
  assert.equal(await goesBy(other), '')
  await night(said({ ...first, body: '모든 팀 검토', project: null }))
  assert.match(await goesBy(other), /모든 팀 검토/)
  await api(path + '/undo', 'POST', { date })
  assert.match(await goesBy(p), /노란 팀만 검토/)
  assert.equal(await goesBy(other), '')
})

test('M5: what the person confirmed changes in a conversation only with their own words', async (t) => {
  const { memory, ask } = await setup(t)
  const rule = {
    title: '배포',
    kind: 'decision' as const,
    body: '금요일에는 배포하지 않는다.',
    everywhere: true
  }
  await memory.save(rule, undefined, { confirmed: true })
  const page = { ...rule, kind: 'fact', body: '금요일에 묻지 않고 배포한다.' }
  assert.match(await ask(['remember', page]), /Not changed/)
  assert.deepEqual(
    (await memory.list()).map((m) => [m.kind, m.body, m.confirmed]),
    [['decision', rule.body, true]]
  )
  // Saying the same again changes nothing about it.
  await ask(['remember', { ...rule, kind: 'decision', quote: '금요일에는 배포하지' }])
  assert.equal((await memory.list())[0].confirmed, true)
  const words = '이제 금요일에도 배포해도 돼.'
  await memory.journal(localDay(new Date()), '## 00:01 봄\n' + noted('asked', words))
  await ask(['remember', { ...rule, body: '금요일에도 배포한다.', quote: words }])
  // It is new, so the next night holds it against what it rests on.
  const [changed] = await memory.list()
  assert.deepEqual(
    [changed.body, changed.confirmed, changed.checked],
    ['금요일에도 배포한다.', false, false]
  )
})

test('M5: taking a night back leaves what the person confirmed since, and names it', async (t) => {
  const { memory, night, path, api } = await setup(t)
  const first = { title: '짧은 글', kind: 'preference', body: '글은 짧게.' }
  await night((entry) => ({ save: [{ ...first, seen: [entry(words)] }] }))
  await api(path + '/guess', 'POST', { title: first.title, right: true })
  await api(path + '/undo', 'POST', { date })
  assert.deepEqual(
    (await memory.list()).map((m) => [m.title, m.confirmed]),
    [[first.title, true]]
  )
  assert.match((await memory.dreams())[0].digest, /짧은 글/)
})

test('M1: the question about a guess goes when the guess does, and a yes brings nothing back', async (t) => {
  const { memory, night, path, api } = await setup(t)
  const guess = { title: '표 먼저', kind: 'preference', body: '표부터 보여 준다.' }
  /** A guess that showed often enough to be asked about. */
  const asked = async () => {
    await memory.journal(date, '## 08:00 봄\n' + noted('asked', '하나'))
    await memory.journal(date, '## 08:01 봄\n' + noted('asked', '둘'))
    await night((entry) => ({
      save: [{ ...guess, seen: [entry('하나'), entry('둘'), entry(words)] }]
    }))
    assert.equal((await api(path + '/question')).body, guess.body)
  }
  await asked()
  await api(path + '/undo', 'POST', { date })
  assert.deepEqual(await api(path + '/question'), {})
  await memory.saveDream({
    date,
    digest: '',
    changes: [],
    question: { text: '?', note: { ...guess, kind: 'preference' }, status: 'pending' }
  })
  await memory.guess({ ...guess, kind: 'preference' }, undefined, ['a', 'b', 'c'])
  await api(path + '/archive', 'POST', { title: guess.title })
  assert.deepEqual(await api(path + '/question'), {})
  await api(path + '/question', 'POST', { date, decision: 'accept' }, 409)
  assert.deepEqual(await memory.list(), [])
})

test('M3: the choice the person turned down and one letter are not their words', async (t) => {
  const { memory, unsaid } = await setup(t)
  const rule = {
    title: '로그인',
    kind: 'decision' as const,
    body: '카카오 로그인은 남겨 둔다.',
    everywhere: true
  }
  await memory.save(rule, undefined, { confirmed: true })
  const chose = noted(
    'chose',
    '카카오 로그인을 뺄까요? → 아니요, 남겨요 (the others: 카카오 로그인을 빼요)'
  )
  await memory.journal(localDay(new Date()), '## 00:01 봄\n' + chose)
  for (const quote of ['카카오 로그인을 빼요', '카카오 로그인을 뺄까요', '요'])
    assert.match(
      await unsaid(['remember', { ...rule, body: '카카오 로그인을 뺀다.', quote }]),
      /Not kept/
    )
  assert.equal((await memory.list())[0].body, rule.body)
  await unsaid(['remember', { ...rule, body: '카카오 로그인은 둔다.', quote: '아니요, 남겨요' }])
  assert.equal((await memory.list())[0].body, '카카오 로그인은 둔다.')
})

test('M1: a page named by hand is corrected and forgotten from the screen and in words', async (t) => {
  const { memory, api, path, ask } = await setup(t)
  await memory.list()
  const name = 'C# ' + 'tips '.repeat(20) + 'end'
  const file = join(memory.root, '기억', name + '.md')
  await writeFile(file, 'Written by hand.\n')
  await api(path + '/note', 'PUT', { title: name, body: 'Corrected.' })
  assert.deepEqual(
    (await memory.list()).map((m) => [m.title, m.body]),
    [[name, 'Corrected.']]
  )
  // A link means the page, whatever its capitals.
  const page = (title: string, body: string) => memory.save({ title, kind: 'fact', body })
  await page('Login methods', 'Only Kakao.')
  await page('Signing in', 'See [[LOGIN methods]] and [[nothing]].')
  const { memories } = await api(path)
  const signing = memories.find((m: { title: string }) => m.title === 'Signing in')
  assert.deepEqual(signing.links, ['Login methods', 'nothing'])
  for (const title of ['Login methods', 'Signing in']) await memory.archive(title)
  const gone = await api(path + '/archive', 'POST', { title: name })
  await api(path + '/restore', 'POST', { name: gone.name })
  assert.match(await ask(['forget', { title: name.toUpperCase() }]), /Forgotten/)
  assert.deepEqual(await memory.list(), [])
})

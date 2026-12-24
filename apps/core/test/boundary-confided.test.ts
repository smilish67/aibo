import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { toolbox } from '../src/assistant/tools/index.ts'
import type { Shared } from '../src/assistant/tools/tool.ts'
import type { Actor } from '../src/contract.ts'
import { serverLive, type Request, type Step } from './server-live.ts'
import { watching, type Making, type Seen } from './watching.ts'

// What the person let Aibo read although others cannot see it does not reach them by itself.

const read: Step = ['read', { things: ['#협상'] }]
const page = (title: string, text = '상한선은 칠천만 원'): Step => ['write_document', { title, text }]

/** A room the person shares with somebody, and somebody else in the project. */
async function setup(t: TestContext) {
  const server = await serverLive(t)
  const { room, member, project, owner, db, say } = server
  const closed = await room('협상', 'private')
  await closed.send('상한선은 칠천만 원')
  const mate = await member()
  const enter = (channel: string, user: string) =>
    db.rows(
      sql`INSERT INTO channel_members(channel_id,user_id,joined_at)
        VALUES(${channel},${user},${new Date().toISOString()})`
    )
  const titles = async () =>
    ((await owner.api(project + '/documents')) as { title: string }[]).map((one) => one.title)
  const ask = (steps: Step[], more: Request = {}) => server.ask(steps, { said: '부탁해요', ...more })
  return { ...server, ask, closed, mate, enter, titles, once: { decide: say('once') } }
}

test('R7: a page out of a private room is written only after one more yes, which shows what it says', async (t) => {
  const { ask, once, titles } = await setup(t)
  const yes = await ask([read, page('현황'), page('부록')], { ...once, reply: 'yes' })
  assert.equal(yes.asks.length, 1, 'one yes is enough for what was read')
  assert.match(yes.asks[0].title!, /#협상.*다른 사람도/)
  assert.equal(yes.asks[0].detail, '현황\n상한선은 칠천만 원')
  assert.deepEqual((await titles()).sort(), ['부록', '현황'])
  assert.equal((await ask([page('셋째')])).asks.length, 0)
  // Whatever was said there since is something new.
  assert.equal((await ask([read, page('넷째')], { ...once, reply: 'yes' })).asks.length, 1)
})

test('R7: after a no nothing goes out, and a yes to something else does not open it', async (t) => {
  const { ask, once, titles } = await setup(t)
  const no = await ask([read, page('현황'), page('다른 이름')], { ...once, reply: 'no' })
  assert.equal(no.asks.length, 1, 'it does not ask twice in one request')
  assert.match(no.told, /did not agree that others see it/)
  assert.deepEqual(await titles(), [])
  assert.equal((await ask([page('회식', '금요일 여섯 시')], { reply: 'yes' })).asks.length, 1)
  // The agent still has in mind what it read.
  assert.equal((await ask([page('현황')], { reply: 'no' })).asks.length, 1)
  assert.deepEqual(await titles(), ['회식'])
})

test('R7: what was read in private is written down nowhere for as long as Aibo has it in mind', async (t) => {
  const { ask, once, room, owner, project, base, ctx, w } = await setup(t)
  await room('모두', 'public')
  const words = '상한선은 칠천만 원'
  const again: Step = ['say', words + '이래요.']
  const hidden = async () =>
    ((await owner.api(project + '/conversation')) as { restricted: boolean }[]).map(
      (one) => one.restricted
    )
  // What it asks says as much as what it answers.
  const choices = ['네', '아니요']
  const question: Step = ['ask', { question: words + '으로 할까요?', choices }]
  await ask([read, question, again], { ...once, reply: '네' })
  // Said once more, without looking there again.
  await ask([again])
  assert.deepEqual(await hidden(), [true, true])
  const memory = memoryOf(ctx, { workspaceId: w, user: { id: owner.userId } } as Actor)
  const day = await memory.day(localDay(new Date()))
  assert.match(day, /부탁해요/)
  assert.doesNotMatch(day, /칠천만/)

  // Another voice begins a new session, which is told what was said before.
  await owner.api(base + '/assistant/speaking', 'PUT', { language: 'ja', subtitles: 'both' })
  assert.doesNotMatch((await ask([['say', '네.']])).told, /칠천만/)
  assert.deepEqual(await hidden(), [true, true, false])

  // What everybody may know by the person's word may be written down as well.
  await ask([read, ['send_message', { channel: '모두', text: words }]], { ...once, reply: 'yes' })
  await ask([again])
  assert.equal((await hidden()).at(-1), false)
})

test('R7: what is read after a yes needs another one, also in the same request', async (t) => {
  const { ask, once, closed, room } = await setup(t)
  const { id } = await closed.send('위약금은 삼백')
  await room('모두', 'public')
  const send = (text: string): Step => ['send_message', { channel: '모두', text }]
  const { asks } = await ask(
    [read, send('상한선은 칠천만 원'), ['read', { things: [id] }], send('위약금은 삼백')],
    { ...once, reply: 'yes' }
  )
  assert.deepEqual(
    asks.map((one) => one.detail),
    ['상한선은 칠천만 원', '위약금은 삼백']
  )
})

test('R7: a message goes back into the room it was read in, and elsewhere only after a yes', async (t) => {
  const { ask, once, room, enter, mate } = await setup(t)
  await room('모두', 'public')
  await room('나만', 'private')
  const other = await room('둘이', 'private')
  await enter(other.id, mate.id)
  const send = (channel: string): Step => ['send_message', { channel, text: '칠천만 원이래요' }]

  assert.equal((await ask([read, send('협상')], once)).asks.length, 0)
  assert.equal((await ask([send('나만')])).asks.length, 0, 'nobody else reads it there')
  const [asked] = (await ask([send('둘이')], { reply: 'no' })).asks
  assert.match(asked.title!, /#협상.*#둘이/)
  assert.equal(asked.detail, '칠천만 원이래요')
  assert.equal((await ask([send('모두')], { reply: 'yes' })).asks.length, 1)
  assert.equal((await ask([page('현황')])).asks.length, 0, 'everybody knows it by now')
})

test('R7: who was in the private room may read about it anywhere', async (t) => {
  const { ask, once, closed, enter, mate, member } = await setup(t)
  await enter(closed.id, mate.id)
  assert.equal((await ask([read, page('현황')], once)).asks.length, 0)
  await member()
  assert.equal((await ask([page('부록')], { reply: 'no' })).asks.length, 1)
})

test('R7: a date, a state and the person’s own words need no question', async (t) => {
  const { ask, once, owner, project } = await setup(t)
  await owner.api(project + '/issues', 'POST', { title: '계약서' })
  const change = (fields: object): Step => ['write_issues', { issues: [{ key: 'DR-1', ...fields }] }]
  const quiet = await ask([read, change({ due: '2027-01-08', state: 'started' })], once)
  assert.equal(quiet.asks.length, 0)
  assert.equal((await owner.api(project + '/issues'))[0].dueDate, '2027-01-08')

  // The first label is new, so its name is a word others get to see. The second time it is there.
  const label: Step[] = [change({ labels: ['칠천만'] })]
  assert.equal((await ask(label, { reply: 'yes', said: '라벨을 달아 줘' })).asks[0].detail, '칠천만')
  assert.equal((await ask([read], once)).asks.length, 0)
  assert.equal((await ask(label, { said: '라벨을 달아 줘' })).asks.length, 0)

  const comment: Step[] = [change({ comment: '확인했어요' })]
  assert.equal((await ask(comment, { said: 'DR-1에 “확인했어요”라고 남겨 줘' })).asks.length, 0)
  assert.equal((await ask(comment, { reply: 'no', said: '댓글 남겨 줘' })).asks.length, 1)
})

test('R7: a file only the person can see is shared with an issue after a yes', async (t) => {
  const { ask, owner, project, origin, base } = await setup(t)
  await owner.api(project + '/issues', 'POST', { title: '계약서' })
  const form = new FormData()
  form.set('file', new File(['초안'], '초안.txt'))
  const sent = await fetch(origin + project + '/companion-files?requestId=' + randomUUID(), {
    method: 'POST',
    headers: { origin, cookie: owner.cookie },
    body: form
  })
  const { id } = await sent.json()
  const attach: Step = ['write_issues', { issues: [{ key: 'DR-1', files: [id] }] }]
  const no = await ask([attach], { reply: 'no' })
  assert.match(no.asks[0].title!, /본인만 볼 수 있어요: 초안\.txt/)
  assert.equal((await ask([attach], { reply: 'yes' })).asks.length, 1)
  const [issue] = await owner.api(project + '/issues')
  const files = (await owner.api(base + '/issues/' + issue.id)).attachments
  assert.deepEqual(
    files.map((file: { filename: string }) => file.filename),
    ['초안.txt']
  )
})

test('R7: what hangs in a private room goes along after a yes, whoever was in there', async (t) => {
  const { ask, owner, project, origin, base, closed, enter, mate, member } = await setup(t)
  await owner.api(project + '/issues', 'POST', { title: '계약서' })
  const form = new FormData()
  form.set('file', new File(['초안'], '초안.txt'))
  const sent = await fetch(origin + closed.path.replace(/messages$/, 'attachments'), {
    method: 'POST',
    headers: { origin, cookie: owner.cookie },
    body: form
  })
  const { id: file } = await sent.json()
  await owner.api(closed.path, 'POST', {
    clientMsgId: randomUUID(),
    contentMd: '붙임',
    attachmentIds: [file]
  })
  const attach: Step = ['write_issues', { issues: [{ key: 'DR-1', files: [file] }] }]
  const no = await ask([attach], { reply: 'no' })
  assert.match(no.asks[0].title!, /비공개 대화에 있던 자료예요: 초안\.txt/)
  assert.match(no.told, /did not agree that others see it/)
  const sending: Step = ['send_message', { channel: '협상', text: '다시 올려요', files: [file] }]
  assert.equal((await ask([sending])).asks.length, 0, 'they have it already')
  await enter(closed.id, mate.id)
  assert.equal((await ask([attach])).asks.length, 0)
  await member()
  assert.equal((await ask([attach], { reply: 'no' })).asks.length, 1)
  const [issue] = await owner.api(project + '/issues')
  assert.equal((await owner.api(base + '/issues/' + issue.id)).attachments.length, 1)
})

test('R7: an issue made of a private message takes words of it along only after a yes', async (t) => {
  const { ask, once, closed, owner, project } = await setup(t)
  const { id } = await closed.send('위약금은 삼백')
  const make = (fields: object = {}): Step => [
    'write_issues',
    { issues: [{ title: '계약 후속', message: id, ...fields }] }
  ]
  const told = await ask([read, make({ description: '위약금 삼백 확인' })], { ...once, reply: 'no' })
  assert.equal(told.asks[0].detail, '계약 후속\n위약금 삼백 확인')
  assert.deepEqual(await owner.api(project + '/issues'), [])
  assert.equal((await ask([make()], { said: '“계약 후속” 이슈를 만들어 줘' })).asks.length, 0)
  assert.equal((await owner.api(project + '/issues'))[0].descriptionMd, '')
})

/** Something is made beside the talk, and these are the steps of whoever makes it. */
const making = (title: string, desk: Step[]): Step[] => [
  ['say', '바로 할게요.'],
  ['quiet', ['make', { title, kind: 'document' }]],
  ['desk', { [title]: desk }]
]
const paper = (title: string, text = '상한선은 칠천만 원'): Step => [
  'say',
  `<document title="${title}">\n${text}\n</document>`
]

async function besides(t: TestContext) {
  const { once, ...app } = await setup(t)
  const seen = await watching(t, app)
  return {
    ...app,
    once,
    seen,
    question: ({ id }: Making) =>
      seen.until('its question', (frame) => frame.type === 'ask' && frame.making === id),
    answer: ({ id }: Seen, answer: string) =>
      app.owner.api(app.base + '/assistant/asks/' + id, 'POST', { answer }, 204)
  }
}

test('R7: what is made beside the talk asks as well before it lays down what was read in private', async (t) => {
  const { ask, once, titles, seen, question, answer } = await besides(t)
  await ask([read, ...making('현황', [paper('현황')])], { ...once, said: '현황을 정리해 줘' })
  const asked = await question(await seen.making('현황'))
  assert.match(asked.title!, /#협상.*다른 사람도/)
  assert.deepEqual(await titles(), [])
  await answer(asked, 'no')
  await seen.making('현황', ({ state }) => state === 'done')
  assert.deepEqual(await titles(), [])
})

test('R7: what is read in private while something is being made asks before it goes into it', async (t) => {
  const { ask, once, titles, seen, question, answer } = await besides(t)
  await ask(making('부록', [['wait', 60_000]]), { said: '부록을 써 줘' })
  const begun = await seen.making('부록', ({ state }) => state === 'working')
  await ask(
    [read, ['quiet', ['tell', { title: '부록' }]], ['desk', { 부록: [paper('부록')] }], ['say', '네.']],
    { ...once, said: '협상 방에 있는 것도 넣어 줘' }
  )
  const asked = await question(begun)
  assert.deepEqual(await titles(), [])
  await answer(asked, 'yes')
  await seen.making('부록', ({ state }) => state === 'done')
  assert.deepEqual(await titles(), ['부록'])
})

test('R7: what whoever makes something has read in private does not leave the talk by itself', async (t) => {
  const { ask, once, room, seen } = await besides(t)
  await room('모두', 'public')
  const desk: Step[] = [read, ['say', '상한선은 칠천만 원이래요.']]
  await ask(making('메모', desk), { said: '메모를 써 줘' })
  const { id } = await seen.until('what it wants to read', (frame) => frame.type === 'read-access')
  await once.decide(id!)
  await seen.making('메모', ({ state }) => state === 'done')
  const send: Step = ['send_message', { channel: '모두', text: '칠천만 원이래요' }]
  assert.equal((await ask([send], { reply: 'no' })).asks.length, 1)
})

test('R7: where nobody else is, nothing is asked', async (t) => {
  const { ask, say, room, owner, project } = await serverLive(t)
  const closed = await room('협상', 'private')
  await closed.send('상한선은 칠천만 원')
  await ask([read, page('현황')], { decide: say('allow'), said: '정리해 줘' })
  assert.equal((await owner.api(project + '/documents')).length, 1)
})

test('R2: a yes for once holds for the room it names and for no other', async (t) => {
  const { ask, once, room } = await setup(t)
  const pay = await room('연봉', 'private')
  await pay.send('인상률은 다섯 퍼센트')
  const { subjects } = await ask([read, read, ['read', { things: ['#연봉', '#협상'] }]], once)
  assert.deepEqual(subjects, ['#협상', '#연봉'])
})

test('R7: every tool of a server either says what others get to see or shows them nothing new', () => {
  const server = { pc: false, own: false, pages: false, programs: false, google: true }
  const { tools } = toolbox({ ctx: {} } as Shared, new Map(), server)
  const names = [...tools].filter(([, spec]) => spec.shows).map(([name]) => name)
  assert.deepEqual(names.sort(), [
    'edit_document',
    'edit_view',
    'make_view',
    'send_message',
    'set_up',
    'write_document',
    'write_issues'
  ])
  assert.deepEqual([...tools.keys()].filter((name) => !names.includes(name)).sort(), [
    // Reading, what is kept for the person alone, and what is only begun: whoever makes it asks.
    'arrange_canvas',
    'ask',
    'find',
    'forget',
    'make',
    'open',
    'put_away',
    'read',
    'read_calendar',
    'read_skill',
    'recall',
    'recent_drive_files',
    'remember',
    'schedule_task',
    'set_language',
    'stop',
    'take_back',
    'tell',
    'whats_new'
  ])
})

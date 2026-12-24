import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { calling, soon, until } from './calling.ts'
import type { Step } from './server-live.ts'
import { scripts } from './stand-in-endpoint.ts'

// Aibo called where others read along, or where only a few should. It knows no more there than they
// may know, asks before a private conversation goes to a model, and says nothing that nobody waits
// for any more.

const unread = '비공개 대화라 읽지 않았어요. 제가 읽어도 되는지는 아이보 설정에서 정할 수 있어요.'
const looks = (tool: string, args: object): Step => [tool, args]
const waits: Step = ['quiet', ['ask', { question: '이대로 할까요?', choices: ['네', '아니요'] }]]
const say = (text: string): Step => ['say', text]

async function setup(t: TestContext, options?: Parameters<typeof calling>[1]) {
  const app = await calling(t, options)
  const { person, member, asked } = app
  const mate = person(await member())
  /** Everything that went to the model. */
  const told = () => JSON.stringify(asked.map(({ messages }) => messages))
  return { ...app, mate, told }
}

test('A1: a private room is read only after a yes below the message, which holds for this once', async (t) => {
  const { room, me, mate, enter, answered, question, asked, told } = await setup(t)
  const pay = await room('연봉 이야기', 'private')
  await enter(pay, mate.id)
  const root = await mate.say(pay, '내년에는 7% 올려 주기로 했어요')

  const no = await me.call(pay, '정리해 줘', [say('정리했어요.')], root.id)
  const first = await question(no)
  assert.equal(first.type, 'read-access')
  assert.equal(first.type === 'read-access' && first.subject, '#연봉 이야기')
  assert.deepEqual((await mate.see(no)).answering, {}, 'nobody else is asked')
  await mate.answer(first, 'once', 404)
  await me.answer(first, 'skip')
  assert.equal(await answered(no), undefined, 'who says no needs no answer')
  assert.equal(asked.length, 0)

  for (const words of ['이제 정리해 줘', '하나 더 정리해 줘']) {
    const called = await me.call(pay, words, [say('정리했어요.')], root.id)
    await me.answer(await question(called), 'once')
    assert.equal((await answered(called))!.contentMd, '정리했어요.')
  }
  assert.equal(asked.length, 2)
  assert.match(told(), /It is private, and others are in it[^]*내년에는 7% 올려 주기로 했어요/)
})

test('A1: allowed for good it reads at once, blocked it says so and asks nobody', async (t) => {
  const { room, me, answered, policy, asked } = await setup(t)
  const pay = await room('연봉 이야기', 'private')
  await me.say(pay, '7% 올려 주기로 했어요')
  await policy('channel', 'allow')
  assert.equal(
    (await answered(await me.call(pay, '정리해 줘', [say('정리했어요.')])))!.contentMd,
    '정리했어요.'
  )
  await policy('channel', 'deny')
  assert.equal((await answered(await me.call(pay, '또 정리해 줘', [])))!.contentMd, unread)
  assert.equal(asked.length, 1)
})

test('A2: a question nobody answers in time is left out, and named', async (t) => {
  const { room, me, answered, asked, told } = await setup(t, { patience: 300 })
  const pay = await room('연봉 이야기', 'private')
  assert.equal((await answered(await me.call(pay, '정리해 줘', [])))!.contentMd, unread)
  assert.equal(asked.length, 0)

  const dev = await room('개발')
  const called = await me.call(dev, '물어보고 해 줘', [waits, say('색만 정해 주시면 돼요.')])
  assert.equal((await answered(called))!.contentMd, '색만 정해 주시면 돼요.')
  assert.match(told(), /needs a yes from the user, who is not there: 이대로 할까요\?/)
})

test('A3: where others read along, what only the one who called can see stays closed', async (t) => {
  const { room, me, mate, enter, answered, question, ctx, w, db, p, told, asked } = await setup(t)
  const actor = { user: { id: me.id }, workspaceId: w } as Parameters<typeof memoryOf>[1]
  await memoryOf(ctx, actor).save({
    title: '좋아하는 색',
    kind: 'preference',
    body: '보라색을 좋아한다',
    everywhere: true
  })
  const secret = await room('비밀 회의', 'private')
  await me.say(secret, '인수 이야기는 아직 말하지 말아요')
  const open = await room('모두')
  await me.say(open, '인수 테스트는 금요일이에요')
  await me.api('/projects/' + p + '/documents', 'POST', { title: '내 메모', markdown: '보라색' })
  await db.rows(sql`UPDATE board_cards SET personal=1 WHERE project_id=${p}`)

  const steps = [
    looks('find', { words: '인수' }),
    looks('find', { words: '보라색' }),
    looks('read', { things: ['#비밀 회의', '내 메모'] }),
    looks('recall', { query: '색' }),
    looks('whats_new', {}),
    say('끝')
  ]
  const dev = await room('개발')
  await enter(dev, mate.id)
  await answered(await me.call(dev, '다 찾아 줘', steps))
  assert.match(told(), /인수 테스트는 금요일이에요/)
  assert.doesNotMatch(told(), /아직 말하지 말아요|보라색을|좋아하는 색/)
  const results = asked.at(-1)!.messages.filter(({ role }) => role === 'tool')
  const refused = results.filter(({ content }) => /This is for the user alone/.test(content!))
  assert.equal(refused.length, 2, 'what is remembered, and what is new to them')
  assert.match(told(), /personal files, the calendar and what you remember about the user are closed/)

  // Where nobody else reads it is the one beside them, with all it knows.
  const mine = await me.call(secret, '내 취향 알려 줘', [looks('recall', { query: '색' }), say('끝')])
  await me.answer(await question(mine), 'once')
  await answered(mine)
  assert.match(JSON.stringify(asked.at(-1)), /Nobody else reads there[^]*보라색을 좋아한다/)
})

test('A4: what is taken out of a private room into the project needs one more yes', async (t) => {
  const { room, me, mate, enter, answered, question, p, person, member } = await setup(t)
  person(await member())
  const pay = await room('연봉 이야기', 'private')
  await enter(pay, mate.id)
  await mate.say(pay, '상한선은 칠천만 원')
  const title = '상한선 칠천만 원으로 정하기'
  const called = await me.call(pay, '이슈로 만들어 줘', [
    ['quiet', ['write_issues', { issues: [{ title }] }]],
    say('했어요.')
  ])
  await me.answer(await question(called), 'once')
  const next = await until(async () => {
    const one = (await me.see(called)).answering?.question
    return one?.type === 'ask' && one
  })
  assert.match(next.title, /#연봉 이야기.*다른 사람도/)
  assert.equal(next.detail, title)
  await me.answer(next, 'no')
  await answered(called)
  assert.deepEqual(await me.api('/projects/' + p + '/issues'), [])
})

test('A5: nothing is posted to somebody who left the room, or where somebody joined meanwhile', async (t) => {
  const { room, me, mate, enter, answered, answers, question, db, events, policy } = await setup(t)
  const notices = () =>
    events.flatMap(({ event }) => (event.type === 'auth:notice' ? [event.label] : []))
  await policy('channel', 'allow')
  const pay = await room('연봉 이야기', 'private')
  await enter(pay, mate.id)
  const called = await me.call(pay, '정리해 줘', [waits, say('정리했어요.')])
  const asked = await question(called)
  await db.rows(sql`DELETE FROM channel_members WHERE channel_id=${pay.id} AND user_id=${me.id}`)
  await me.answer(asked, '네')
  await until(() => notices().some((text) => /그사이 대화가 바뀌어서/.test(text)))
  assert.deepEqual(await answers(called), [])

  const alone = await room('혼자', 'private')
  const mine = await me.call(alone, '내 취향 알려 줘', [waits, say('보라색을 좋아하세요.')])
  const other = await question(mine)
  await enter(alone, mate.id)
  await me.answer(other, '네')
  assert.match((await answered(mine))!.contentMd, /그사이 누가 들어와서 답을 뺐어요/)
})

test('C5: an answer is left out when reading is closed while it is at work', async (t) => {
  const { room, me, answered, question, policy } = await setup(t)
  const pay = await room('연봉 이야기', 'private')
  await policy('channel', 'allow')
  const called = await me.call(pay, '정리해 줘', [waits, say('7% 올려 주기로 했어요.')])
  const asked = await question(called)
  await policy('channel', 'deny')
  await me.answer(asked, '네')
  assert.match((await answered(called))!.contentMd, /읽기 허용이 바뀌어서/)
})

test('A6: only a message of a person calls, once, and not when it is passed on', async (t) => {
  const { room, me, answered, answers, asked } = await setup(t)
  const dev = await room('개발')
  const other = await room('다른 방')
  const clientMsgId = randomUUID()
  const twice = () => me.call(dev, '한 번만', [say('네, 한 번이요.')], undefined, { clientMsgId })
  const [first, second] = await Promise.all([twice(), twice()])
  assert.equal(first.id, second.id)
  await answered(first)
  await twice()
  await soon(150)
  assert.equal((await answers(first)).length, 1)
  assert.equal(asked.length, 1)

  const forwardFrom = { channelId: dev.id, messageId: first.id }
  await me.say(other, '@아이보 한 번만', undefined, { forwardFrom }).catch(() => {})
  // Aibo writes to somebody. That does not call it again.
  const called = await me.call(dev, '저쪽에도 말해 줘', [
    ['quiet', ['send_message', { channel: '다른 방', text: '@아이보 확인해 주세요' }]],
    say('말했어요.')
  ])
  await answered(called)
  await soon(150)
  assert.equal(
    (await me.api(other.path)).filter((row: { answering?: object }) => row.answering).length,
    0
  )
  assert.equal(asked.filter(({ messages }) => messages.at(-1)!.role === 'user').length, 2)
})

test('S1: a key in a message, in a thread or in a persona never reaches the model', async (t) => {
  const { room, me, answered, told, db, w } = await setup(t)
  const key = 'AKIA' + 'Q7'.repeat(8)
  await db.rows(sql`DELETE FROM characters WHERE workspace_id=${w}`)
  await db.rows(sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,
    tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active)
    VALUES (${randomUUID()},${w},'봄','spring','','','{}',${'다정하게. AWS_ACCESS_KEY_ID=' + key},'{}','{}',1)`)
  const dev = await room('개발')
  const root = await me.say(dev, '배포 키는 AWS_ACCESS_KEY_ID=' + key)
  await me.say(dev, '화면은 내일 봐요', root.id)
  await answered(await me.say(dev, '@아이보 AWS_ACCESS_KEY_ID=' + key + ' 확인해 줘', root.id))
  assert.match(told(), /화면은 내일 봐요/)
  assert.match(told(), /You are 봄\./)
  assert.ok(!told().includes(key))
})

test('P1: it writes in the language of the app and knows what was said, in the thread or in the channel', async (t) => {
  const { room, me, mate, answered, asked } = await setup(t)
  const dev = await room('개발')
  const root = await mate.say(dev, '첫 화면은 캔버스로 할까요?')
  await mate.say(dev, '저는 좋아요', root.id)
  await mate.say(dev, '배포는 금요일이에요')
  const last = () => asked.at(-1)!.messages.at(-1)!.content!

  scripts.set('@Aibo sum this up', [say('정리했어요.')])
  await answered(await me.say(dev, '@Aibo sum this up'))
  assert.match(last(), /Said in #개발 before[^]*첫 화면은 캔버스로 할까요\?[^]*배포는 금요일이에요/)
  assert.doesNotMatch(last(), /저는 좋아요/)
  const rules = asked[0].messages[0].content!
  assert.match(rules, /The user has called you in a channel of the app/)
  assert.match(rules, /Write everything the user reads in Korean/)
  assert.doesNotMatch(rules, /What you say is heard|⟦/)

  await answered(await me.call(dev, '이 이야기만 정리해 줘', [say('캔버스로 가요.')], root.id))
  await answered(await me.call(dev, '더 짧게', [say('캔버스요.')], root.id))
  assert.match(
    last(),
    /Said in this thread before[^]*캔버스로 할까요\?[^]*저는 좋아요[^]*이 이야기만 정리해 줘[^]*you[^]*캔버스로 가요\./
  )
  assert.doesNotMatch(last(), /배포는 금요일/)

  // A thread that begins with calling Aibo is about what stands above it.
  const top = await me.call(dev, '이거 어떻게 생각해?', [say('좋아요.')])
  await answered(top)
  await answered(await me.call(dev, '왜?', [say('빨라서요.')], top.id))
  assert.match(
    last(),
    /Said in #개발 before this thread[^]*배포는 금요일이에요[^]*Said in this thread before/
  )
})

test('A7: three calls of one person wait for each other, and nobody else waits for them', async (t) => {
  const { room, me, mate, answered, question, asked } = await setup(t)
  const dev = await room('개발')
  const calls = []
  for (const words of ['하나', '둘', '셋']) calls.push(await me.call(dev, words, [waits, say(words)]))
  await question(calls[0])
  await question(calls[1])
  assert.equal(asked.length, 2)
  assert.deepEqual((await me.see(calls[2])).answering, { mine: true })
  const theirs = await mate.call(dev, '나도', [say('네, 여기요.')])
  assert.equal((await answered(theirs, mate))!.contentMd, '네, 여기요.')
  await me.answer(await question(calls[0]), '네')
  assert.equal((await answered(calls[0]))!.contentMd, '하나')
  await me.answer(await question(calls[2]), '네')
  assert.equal((await answered(calls[2]))!.contentMd, '셋')
  await me.stop(calls[1])
})

test('R2: a choice for good answers the other open question of its kind as well', async (t) => {
  const { room, me, answered, question, asked, policy } = await setup(t)
  const two = async () => {
    const calls = []
    for (const name of ['하나', '둘']) {
      const private_ = await room(name + ' ' + randomUUID().slice(0, 4), 'private')
      calls.push(await me.call(private_, name + ' 정리 ' + calls.length, [say(name + ' 답')]))
    }
    return { calls, questions: [await question(calls[0]), await question(calls[1])] }
  }
  const texts = async (calls: Awaited<ReturnType<typeof me.call>>[]) =>
    Promise.all(calls.map(async (call) => (await answered(call))?.contentMd))

  const yes = await two()
  await me.answer(yes.questions[0], 'allow')
  assert.deepEqual(await texts(yes.calls), ['하나 답', '둘 답'])
  await me.answer(yes.questions[1], 'once', 404)

  await policy('channel', 'ask')
  const before = asked.length
  const no = await two()
  await me.answer(no.questions[1], 'deny')
  assert.deepEqual(await texts(no.calls), [undefined, undefined])
  assert.equal(asked.length, before)
})

test('R2: a setting changed by hand settles an open question only where it decides it', async (t) => {
  const { room, me, answered, question, policy } = await setup(t)
  const pay = await room('연봉 이야기', 'private')
  const call = async (words: string) => {
    const called = await me.call(pay, words, [say('정리했어요.')])
    return { called, asked: await question(called) }
  }

  // Another kind of reading, or asking every time, leaves the question to be answered.
  const open = await call('정리해 줘')
  await policy('file', 'allow')
  await policy('channel', 'ask')
  await me.answer(open.asked, 'once')
  assert.equal((await answered(open.called))!.contentMd, '정리했어요.')

  const allowed = await call('또 정리해 줘')
  await policy('channel', 'allow')
  assert.equal((await answered(allowed.called))!.contentMd, '정리했어요.')

  await policy('channel', 'ask')
  const denied = await call('다시 정리해 줘')
  await policy('channel', 'deny')
  assert.equal(await answered(denied.called), undefined)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { calling, soon, until, type Row } from './calling.ts'
import type { Step } from './server-live.ts'
import { scripts } from './stand-in-endpoint.ts'

// Somebody calls Aibo where people talk. It is the same Aibo as beside them, with their rights, and
// what comes of it stands below the message.

const issue = (title: string, more: object = {}): Step => [
  'quiet',
  ['write_issues', { issues: [{ title, ...more }] }]
]
const slowly: Step = ['quiet', ['ask', { question: '이대로 할까요?', choices: ['네', '아니요'] }]]

test('an issue is made of what somebody said, and its number leads there from the answer', async (t) => {
  const { room, me, member, person, answered, p, asked } = await calling(t)
  const mate = person(await member())
  const dev = await room('개발')
  await me.say(dev, '오늘은 배포가 없어요')
  const root = await mate.say(dev, '앱이 자꾸 꺼져요')
  const called = await me.call(
    dev,
    '이거 이슈로 만들어 줘',
    [issue('앱이 자꾸 꺼진다', { message: root.id }), ['say', 'DR-1을 만들었어요.']],
    root.id
  )
  assert.deepEqual(called.answering, { mine: true })
  const answer = (await answered(called))!
  assert.equal(answer.contentMd, 'DR-1을 만들었어요.')
  assert.equal(answer.parentMessageId, root.id)

  const [made] = await me.api('/projects/' + p + '/issues')
  assert.equal(made.title, '앱이 자꾸 꺼진다')
  assert.equal(made.reporterId, me.id)
  assert.equal((await mate.see(root)).linkedIssueId, made.id)
  const name = { text: 'DR-1', kind: 'issue', id: made.id, projectId: p }
  assert.deepEqual(answer.names, [name])
  assert.deepEqual((await mate.see(answer)).names, [name])

  // What it knew: where it is, who reads along, and what was said there, but not in the rest of the
  // channel.
  const told = asked[0].messages.at(-1)!.content!
  assert.match(told, /called you in #개발\. Everybody in the workspace can read there/)
  assert.match(told, new RegExp(`Said in this thread before[^]*${root.id}[^]*앱이 자꾸 꺼져요`))
  assert.doesNotMatch(told, /배포가 없어요/)
  assert.match(told, /User: @아이보 이거 이슈로 만들어 줘$/)
})

test('everybody sees that it is at it, and only the one who called sees how far', async (t) => {
  const { room, me, member, person, answered, question, events } = await calling(t)
  const mate = person(await member())
  const dev = await room('개발')
  const called = await me.call(dev, '물어보고 해 줘', [slowly, ['say', '그렇게 했어요.']])
  const asked = await question(called)
  assert.equal(asked.type === 'ask' && asked.title, '이대로 할까요?')
  assert.deepEqual((await mate.see(called)).answering, {})
  // Also in the list, for somebody who comes in now.
  const rows: Row[] = await mate.api(dev.path)
  assert.deepEqual(rows.find((row) => row.id === called.id)!.answering, {})

  await mate.answer(asked, '네', 404)
  await me.answer(asked, '네')
  assert.equal((await answered(called))!.contentMd, '그렇게 했어요.')
  await me.answer(asked, '네', 404)
  assert.equal((await mate.see(called)).answering, undefined)

  // The room hears of the beginning and of the end, the rest is for the caller.
  const news = events.filter(
    ({ event }) => event.type === 'channel:changed' && event.messageId === called.id
  )
  assert.ok(news.every(({ to }) => to.channelId === dev.id))
  assert.ok(news.some(({ to }) => to.userId === me.id))
  assert.equal(news.at(0)!.to.userId, undefined)
  assert.equal(news.at(-1)!.to.userId, undefined)
})

test('a step is told to the one who called while it is on', async (t) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const { room, me, answered } = await calling(t, {
    answer: async ({ messages }) => {
      const last = messages.at(-1)!
      if (last.role === 'user') return { calls: [{ name: 'find', args: { words: '표지' } }] }
      await held
      return { text: '**표지**는 아직 없어요.' }
    }
  })
  const dev = await room('개발')
  const called = await me.say(dev, '@아이보 표지 어디 있어?')
  const now = await until(async () => {
    const { answering } = await me.see(called)
    return answering?.step && answering
  })
  assert.deepEqual(now, { mine: true, step: '찾아보기 · 표지' })
  release()
  assert.equal((await answered(called))!.contentMd, '**표지**는 아직 없어요.')
})

test('the one who called can stop it. What was done by then is said and can go back', async (t) => {
  const { room, me, member, person, answered, answers, question, p } = await calling(t)
  const mate = person(await member())
  const dev = await room('개발')
  const nothing = await me.call(dev, '고민해 줘', [slowly, ['say', '했어요.']])
  const asked = await question(nothing)
  await mate.stop(nothing, 403)
  await me.stop(nothing)
  assert.equal(await answered(nothing), undefined)
  await me.answer(asked, '네', 404)
  await me.stop(nothing)

  const some = await me.call(dev, '둘 만들어 줘', [issue('첫째'), slowly, issue('둘째')])
  await question(some)
  await me.stop(some)
  const said = (await answered(some))!
  assert.equal(said.contentMd, '멈췄어요. 이슈 1개를 만들었어요: DR-1 · 첫째')
  const issues = async () =>
    ((await me.api('/projects/' + p + '/issues')) as { title: string }[]).map((one) => one.title)
  assert.deepEqual(await issues(), ['첫째'])
  assert.equal(said.undo?.text, '이슈 1개를 만들었어요')
  await me.api('/assistant/undo/' + said.undo!.id, 'POST', undefined, 204)
  assert.deepEqual(await issues(), [])
  assert.equal((await answers(some)).length, 1)
})

test('what it changed goes back below its answer and beside it, for the one who called', async (t) => {
  const { room, me, member, person, answered, ask, p } = await calling(t)
  const mate = person(await member())
  const dev = await room('개발')
  const issues = async () => ((await me.api('/projects/' + p + '/issues')) as unknown[]).length
  const make = async (title: string) =>
    (await answered(await me.call(dev, title + ' 적어 줘', [issue(title), ['say', '적었어요.']])))!

  const first = await make('하나')
  assert.equal(first.undo?.text, '이슈 1개를 만들었어요')
  assert.equal((await mate.see(first)).undo, undefined)
  await mate.api('/assistant/undo/' + first.undo!.id, 'POST', undefined, 410)
  await me.api('/assistant/undo/' + first.undo!.id, 'POST', undefined, 204)
  assert.equal(await issues(), 0)
  assert.equal((await me.see(first)).undo, undefined)
  await me.api('/assistant/undo/' + first.undo!.id, 'POST', undefined, 410)

  // The one beside them knows of it as well.
  const second = await make('둘')
  assert.match((await ask([['take_back', {}]])).result!.text, /"status":"result"/)
  assert.equal(await issues(), 0)
  assert.equal((await me.see(second)).undo, undefined)

  // And in the channel they can ask for it in words.
  await make('셋')
  const back = await me.call(dev, '방금 그거 취소해 줘', [
    ['quiet', ['take_back', {}]],
    ['say', '돌려놨어요.']
  ])
  await answered(back)
  assert.equal(await issues(), 0)
})

test('a message that is changed is answered as it stands now, and one that is gone not at all', async (t) => {
  const { room, me, answered, answers, question, asked, p } = await calling(t)
  const dev = await room('개발')
  const titles = async () =>
    ((await me.api('/projects/' + p + '/issues')) as { title: string }[]).map((one) => one.title)
  const plan = (words: string, steps: Step[]) => scripts.set('@아이보 ' + words, steps)

  const wrong = await me.call(dev, '초안 적어 줘', [issue('초안'), slowly, ['say', '초안이요.']])
  await question(wrong)
  assert.deepEqual(await titles(), ['초안'])
  plan('완성본 적어 줘', [issue('완성본'), ['say', '완성본이요.']])
  const there = dev.path + '/' + wrong.id
  const edited: Row = await me.api(there, 'PATCH', { contentMd: '@아이보 완성본 적어 줘' })
  assert.deepEqual(edited.answering, { mine: true })
  assert.equal((await answered(wrong))!.contentMd, '완성본이요.')
  assert.deepEqual(await titles(), ['완성본'], 'what the first words brought about is gone again')
  assert.equal((await answers(wrong)).length, 1)
  // It is answered by now. Another change does not call Aibo again.
  const before = asked.length
  await me.api(there, 'PATCH', { contentMd: '@아이보 다른 것도 적어 줘' })
  await soon(200)
  assert.equal(asked.length, before)

  const gone = await me.call(dev, '셋째 적어 줘', [issue('셋째'), slowly, ['say', '네.']])
  await question(gone)
  await me.api(dev.path + '/' + gone.id, 'DELETE')
  await until(async () => (await titles()).length === 1)
  assert.deepEqual(await answers(gone), [])
  // Taken out of the bin again, it calls again.
  plan('셋째 적어 줘', [issue('셋째'), ['say', '적었어요.']])
  await me.api(dev.path + '/' + gone.id + '/restore', 'POST', {})
  assert.equal((await answered(gone))!.contentMd, '적었어요.')
  assert.deepEqual((await titles()).sort(), ['셋째', '완성본'])
})

test('the one beside them knows what it was called for, and it stands in the journal', async (t) => {
  const { room, me, answered, ask, ctx, w } = await calling(t)
  const dev = await room('개발')
  await ask('안녕')
  await answered(await me.call(dev, '언제 배포해?', [['say', '금요일이에요.']]))
  const next = await ask([['told', 0]])
  assert.match(
    next.result!.text,
    /Meanwhile, beside this conversation:.*The user called you in #개발\. User: @아이보 언제 배포해\? \/ You: 금요일이에요\./
  )
  // It is told once.
  assert.doesNotMatch((await ask([['told', 0]])).result!.text, /Meanwhile, beside/)
  const actor = { user: { id: me.id }, workspaceId: w } as Parameters<typeof memoryOf>[1]
  assert.match(
    await memoryOf(ctx, actor).day(localDay(new Date())),
    /- 부탁: @아이보 언제 배포해\?\n- #개발에서 부름\n- 답: 금요일이에요\./
  )
})

test('in a room of the whole workspace it answers without a project, and works in the one that is open', async (t) => {
  const { room, me, answered, events, asked, p } = await calling(t)
  const hall = await room('공통', 'public', { projectId: null })
  const steps: Step[] = [issue('표지 고르기'), ['say', '해 봤어요.']]
  assert.equal((await answered(await me.call(hall, '적어 줘', steps)))!.contentMd, '해 봤어요.')
  assert.match(JSON.stringify(asked.at(-1)), /Open or create a project first/)
  assert.equal(events.filter(({ event }) => event.type === 'aibo:spotlight').length, 0)

  await answered(await me.call(hall, '여기서 적어 줘', steps, undefined, { projectId: p }))
  assert.equal((await me.api('/projects/' + p + '/issues'))[0].title, '표지 고르기')
  assert.equal(events.filter(({ event }) => event.type === 'aibo:spotlight').length, 1)
})

test('between two people it answers for both, and only they hear of it', async (t) => {
  const { room, me, member, person, answered, question, events } = await calling(t)
  const mate = person(await member())
  const outside = person(await member())
  const pair = await room('지은', 'dm', { projectId: null, memberIds: [mate.id] })
  const called = await me.call(pair, '언제 볼까?', [['say', '내일이요.']])
  const asked = await question(called)
  assert.equal(asked.type === 'read-access' && asked.subject, '지은')
  await me.answer(asked, 'once')
  const answer = (await answered(called))!
  assert.equal((await mate.see(answer)).contentMd, '내일이요.')
  await outside.api('/messages/' + answer.id, 'GET', undefined, 404)
  await outside.stop(called, 404)
  for (const { to, event } of events)
    if (event.type === 'channel:message' || event.type === 'channel:changed')
      assert.equal(to.channelId, event.channelId)
})

test('without a model it says who can connect one, and asks for nothing before', async (t) => {
  const { room, me, answered, asked } = await calling(t)
  const pay = await room('연봉 이야기', 'private')
  // The settings of the server are read when it starts, so this one had its model taken away.
  await me.say(pay, '7% 올려 주기로 했어요')
  delete process.env.AIBO_MODEL_URL
  const said = await answered(await me.call(pay, '정리해 줘', []))
  assert.equal(asked.length, 0)
  assert.match(said!.contentMd, /연결된 모델이 없어요/)
})

test('a model that fails is owned up to in the thread', async (t) => {
  const { room, me, answered } = await calling(t, {
    answer: (_asked, response) => void response.writeHead(500).end()
  })
  const dev = await room('개발')
  const said = (await answered(await me.say(dev, '@아이보 정리해 줘')))!
  assert.match(said.contentMd, /연결이 끊겨서 여기서 멈췄어요/)
  assert.equal(said.undo, undefined)
})

test('when the app closes in the middle of it, the thread says so', async (t) => {
  const { me, room, question, events, ctx } = await calling(t)
  const dev = await room('개발')
  const called = await me.call(dev, '이슈로 만들어 줘', [
    ['write_issues', { issues: [{ title: '첫째' }] }],
    ['ask', { question: '하나 더 만들까요?', choices: ['네', '아니요'] }]
  ])
  await question(called)
  await ctx.app.close()
  const said = events.flatMap(({ event }) =>
    event.type === 'channel:message' && event.message.authorId === 'aibo' ? [event.message] : []
  )
  assert.deepEqual(
    said.map(({ contentMd, parentMessageId }) => [contentMd, parentMessageId]),
    [['일하는 중에 앱이 닫혀서 거기서 멈췄어요. 다시 불러 주세요. 이슈 1개를 만들었어요', called.id]]
  )
})

test('what a message speaks of leads there, for whoever reads it', async (t) => {
  const { room, me, answered, p, db, base, owner } = await calling(t)
  const dev = await room('개발')
  await me.api('/projects/' + p + '/issues', 'POST', { title: '첫째' })
  const [one] = await me.api('/projects/' + p + '/issues')
  const link = (text: string) => ({ text, kind: 'issue', id: one.id, projectId: p })
  const plain = await me.say(dev, 'dr-1은 했고 “DR-1”도 DR-99나 CVE-2026-1과는 달라요')
  assert.deepEqual(plain.names, [link('dr-1'), link('DR-1')])

  const other = (await owner.api(base + '/projects', 'POST', { name: '다른 곳', keyPrefix: 'EX' })).id
  const page = async (project: string, title: string) =>
    (await me.api('/projects/' + project + '/documents', 'POST', { title, markdown: '글' })).id as string
  const here = await page(p, '결정 사항')
  await page(other, '결정 사항')
  const there = await page(other, "Ann's plan")
  const mine = await page(p, '내 메모')
  await db.rows(sql`UPDATE board_cards SET personal=1 WHERE id=${mine}`)
  const words = `“결정 사항”과 **Ann's plan**에 적었어요. '없는 글', “내 메모”, \u300c결정 사항\u300d.`
  const said = (await answered(await me.call(dev, '어디 있어?', [['say', words]])))!
  assert.deepEqual(said.names, [
    { text: '결정 사항', kind: 'document', id: here, projectId: p },
    { text: "Ann's plan", kind: 'document', id: there, projectId: other }
  ])
  // Somebody else may write a title without meaning the page.
  assert.equal((await me.say(dev, '“결정 사항”은 아직이에요')).names, undefined)
  const rows: Row[] = await me.api(dev.path)
  assert.equal(rows[0].names?.length, 2)

  await me.api('/issues/' + one.id, 'DELETE')
  assert.equal((await me.see(plain)).names, undefined)
})

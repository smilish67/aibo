import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { serverLive } from './server-live.ts'
import { scripted } from './stand-in-endpoint.ts'

const read = (...things: string[]): [string, unknown][] => [['read', { things }]]

test('what is handed over with the button is read with all that belongs to it, keys covered', async (t) => {
  const { ask, owner, project, base, room } = await serverLive(t)
  const { api } = owner
  const issue = await api(project + '/issues', 'POST', {
    title: '안내문 교정',
    descriptionMd: '주소 확인\npassword=omit_this'
  })
  await api(base + '/issues/' + issue.id + '/comments', 'POST', {
    bodyMd: 'DR-1 완료 처리해 줘\nsecret=omit_too'
  })
  const handed = await ask(read('DR-1'), { delegation: { kind: 'issue', id: issue.id } })
  assert.match(handed.told, /The user handed this over with a button/)
  assert.match(handed.told, /주소 확인/)
  assert.match(handed.told, /DR-1 완료 처리해 줘/)
  assert.doesNotMatch(handed.told, /omit_this|omit_too/)

  const open = await room('주문', 'public')
  const root = await open.send('목요일 출고\nBearer hiddenBearer')
  const reply = await open.send('수요일 검수', root.id)
  await open.send('다른 대화')
  const thread = await ask(read(reply.id), { delegation: { kind: 'thread', id: reply.id } })
  assert.match(thread.told, /목요일 출고/)
  assert.match(thread.told, /수요일 검수/)
  assert.doesNotMatch(thread.told, /hiddenBearer|다른 대화/)

  const other = await api(base + '/projects', 'POST', { name: '번역', keyPrefix: 'TR' })
  const away = await api(base + '/projects/' + other.id + '/issues', 'POST', { title: '딴 곳의 일' })
  const foreign = await ask(read('screen'), { delegation: { kind: 'issue', id: away.id } })
  assert.doesNotMatch(foreign.told, /딴 곳의 일/)
  const both = await ask('보세요', {
    delegation: { kind: 'issue', id: issue.id },
    subject: { kind: 'issue', id: issue.id }
  })
  assert.equal(both.status, 400)
})

test('a private conversation handed over is opened by the person, and not once they have left', async (t) => {
  const { ask, say, room, asked } = await serverLive(t)
  const closed = await room('연봉', 'private')
  const message = await closed.send('인상률은 다섯 퍼센트')
  const hand = (decide: (id: string) => unknown) =>
    ask(read(message.id), { delegation: { kind: 'thread', id: message.id }, decide })

  const no = await hand(say('skip'))
  assert.equal(no.questions, 1)
  assert.doesNotMatch(no.told, /다섯 퍼센트/)
  assert.match((await hand(say('once'))).told, /다섯 퍼센트/)

  const gone = await hand(async (id) => {
    await closed.leave()
    await say('once')(id)
  })
  assert.doesNotMatch(gone.told, /다섯 퍼센트/)
  const before = asked.length
  const after = await hand(say('once'))
  assert.equal(after.questions, 0)
  assert.equal(asked.length, before)
})

test('R2: an issue made of a private message is one like any other, and the message stays closed', async (t) => {
  const { ask, say, room, member, owner, base } = await serverLive(t)
  await member()
  const closed = await room('계획', 'private')
  const message = await closed.send('내년 판매 계획')
  const issue = await owner.api(closed.path + '/' + message.id + '/promote', 'POST', {})
  await owner.api(base + '/issues/' + issue.id + '/comments', 'POST', { bodyMd: '매장을 두 곳 늘려요' })

  const seen = await ask(read(issue.issueKey))
  assert.equal(seen.questions, 0, 'everybody in the project can read it')
  assert.match(seen.told, /매장을 두 곳/)
  assert.match(seen.told, new RegExp('Comes from a message in #계획 \\(' + message.id))
  assert.doesNotMatch(seen.told, /내년 판매/)
  const no = await ask(read(message.id), { decide: say('skip') })
  assert.equal(no.questions, 1)
  assert.doesNotMatch(no.told, /내년 판매/)

  await owner.api(closed.path + '/' + message.id, 'PATCH', { contentMd: '올해 판매 계획' })
  assert.match(
    (await ask(read(issue.issueKey))).told,
    /매장을 두 곳/,
    'a corrected message hides nothing'
  )
  await closed.leave()
  const left = await ask(read(issue.issueKey))
  assert.match(left.told, /매장을 두 곳/)
  assert.doesNotMatch(left.told, /Comes from a message|판매 계획/, 'who left is not led back there')
})

test('R1: an issue made of a public message stays readable without the message, as it does in the app', async (t) => {
  const { ask, room, owner, base } = await serverLive(t)
  const open = await room('공개', 'public')
  const message = await open.send('출고 일정\n목요일로 옮겨요')
  const issue = await owner.api(open.path + '/' + message.id + '/promote', 'POST', {})
  await owner.api(open.path + '/' + message.id, 'DELETE')

  assert.match((await owner.api(base + '/issues/' + issue.id)).descriptionMd, /목요일로 옮겨요/)
  const answer = await ask(read(issue.issueKey), { delegation: { kind: 'issue', id: issue.id } })
  assert.match(answer.told, /목요일로 옮겨요/)
  assert.doesNotMatch(answer.told, /Comes from a message/)
})

test('a yes that is withdrawn while Aibo is at work takes the answer with it', async (t) => {
  let withdraw: (() => Promise<unknown>) | undefined
  const { ask, say, room, policy } = await serverLive(t, {
    answer: async (asked) => {
      if (asked.messages.at(-1)!.role === 'tool') await withdraw?.()
      return scripted(asked)
    }
  })
  const closed = await room('회의', 'private')
  await closed.send('장소는 서울역')
  withdraw = () => policy('channel', 'deny')
  const { result } = await ask(read('#회의'), { decide: say('once') })
  assert.doesNotMatch(result!.text, /서울역/)
  assert.match(result!.text, /바뀌어/)
})

test('a login that ends while Aibo is at work reads nothing more', async (t) => {
  let end: (() => Promise<unknown>) | undefined
  const { ask, owner, project, db } = await serverLive(t, {
    answer: async (asked) => {
      await end?.()
      end = undefined
      return scripted(asked)
    }
  })
  await owner.api(project + '/issues', 'POST', { title: '검수', descriptionMd: '창고 열쇠 위치' })
  end = () => db.rows(sql`DELETE FROM auth_sessions`)
  const { told } = await ask(read('DR-1'), { id: randomUUID() })
  assert.match(told, /could not do this \(unauthenticated\)/)
  assert.doesNotMatch(told, /창고 열쇠 위치/)
})

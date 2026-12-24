import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Message } from '@aibo/protocol'
import { serverLive } from './server-live.ts'

const refusal = '비공개 대화라 읽지 않았어요. 제가 읽어도 되는지는 아이보 설정에서 정할 수 있어요.'

async function called(t: TestContext) {
  const app = await serverLive(t, { stream: false, answer: () => ({ text: '정리했어요.' }) })
  const { owner, base, asked } = app
  /** What the model was given to read, for each answer it wrote. */
  const read = () =>
    asked.map(({ messages }) => {
      const [line] = messages.flatMap(({ content }) => /^\{"request":.*$/m.exec(content!) ?? [])
      return JSON.parse(JSON.parse(line).references[0])
    })
  async function room(kind: 'public' | 'private') {
    const { id } = await owner.api(base + '/channels', 'POST', { name: '연봉 이야기', kind })
    const path = base + '/channels/' + id + '/messages'
    const write = (contentMd: string, more: object = {}): Promise<Message> =>
      owner.api(path, 'POST', { clientMsgId: randomUUID(), contentMd, ...more })
    /** Calls Aibo there, and what it answers. */
    async function call(contentMd: string, more: object = {}) {
      const { id, parentMessageId } = await write(contentMd, more)
      const rows: Message[] = await owner.api(path + '?parentMessageId=' + (parentMessageId ?? id))
      return rows.find((row) => row.authorType === 'aibo' && row.clientMsgId === id)?.contentMd
    }
    return { write, call }
  }
  return { ...app, room, read }
}

test('[R2] called in a private channel, nothing is read without a yes, and a yes for once is for once', async (t) => {
  const { room, read, asked } = await called(t)
  const { write, call } = await room('private')
  const root = await write('내년에는 7% 올려 주기로 했어요')
  await write('3월에 다시 이야기해요', { parentMessageId: root.id })
  const thread = { parentMessageId: root.id }

  assert.equal(await call('@아이보 정리해 줘', thread), refusal)
  assert.equal(await call('@아이보 이건 보지 마', { ...thread, reading: 'skip' }), undefined)
  assert.equal(asked.length, 0)

  assert.equal(await call('@아이보 정리해 줘', { ...thread, reading: 'once' }), '정리했어요.')
  assert.equal(asked.length, 1)
  assert.deepEqual(read()[0].thread.messages.slice(0, 2), [
    { root: true, text: '내년에는 7% 올려 주기로 했어요' },
    { text: '3월에 다시 이야기해요' }
  ])

  assert.equal(await call('@아이보 하나 더', thread), refusal)
  assert.equal(asked.length, 1)
})

test('[R2] what was set for good counts in channels as well, and a block outweighs a yes', async (t) => {
  const { room, policy, asked } = await called(t)
  const { write, call } = await room('private')
  await write('7% 올려 주기로 했어요')
  await policy('channel', 'allow')
  assert.equal(await call('@아이보 정리해 줘'), '정리했어요.')
  await policy('channel', 'deny')
  assert.equal(await call('@아이보 정리해 줘'), refusal)
  assert.equal(await call('@아이보 정리해 줘', { reading: 'once' }), refusal)
  assert.equal(asked.length, 1)
})

test('[C5] a yes taken back while Aibo looks for what it needs ends there', async (t) => {
  // In a project it is asked first what it needs, and then with that.
  const { owner, asked, policy, room } = await serverLive(t, {
    stream: false,
    async answer() {
      await policy('channel', 'deny')
      return { text: JSON.stringify({ scope: 'thread' }) }
    }
  })
  await policy('channel', 'allow')
  const { path, send } = await room('연봉 이야기', 'private')
  await send('7% 올려 주기로 했어요')
  const { id } = await send('@아이보 정리해 줘')
  const [answer] = await owner.api(path + '?parentMessageId=' + id)
  assert.equal(answer.contentMd, refusal)
  assert.equal(asked.length, 1)
  assert.doesNotMatch(JSON.stringify(asked), /7%/)
})

test('[P1] called at the top of a channel it knows what was said there, in a thread what it said before', async (t) => {
  const { room, read, asked } = await called(t)
  const { write, call } = await room('public')
  const root = await write('첫 화면은 캔버스로 할까요?')
  await write('저는 좋아요', { parentMessageId: root.id })
  await write('배포는 금요일이에요')
  assert.equal(await call('@Aibo sum this up'), '정리했어요.')
  assert.deepEqual(read()[0].channel.messages, [
    { text: '첫 화면은 캔버스로 할까요?' },
    { text: '배포는 금요일이에요' }
  ])
  // The language is a setting, whatever somebody writes in.
  assert.match(JSON.stringify(asked[0].messages), /Write in Korean, whatever language/)

  await call('@아이보 이 이야기만 정리해 줘', { parentMessageId: root.id })
  await call('@아이보 더 짧게', { parentMessageId: root.id })
  assert.deepEqual(read()[2].thread.messages, [
    { root: true, text: '첫 화면은 캔버스로 할까요?' },
    { text: '저는 좋아요' },
    { to: 'you', text: '이 이야기만 정리해 줘' },
    { from: 'you', text: '정리했어요.' }
  ])
})

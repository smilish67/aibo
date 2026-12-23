import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serverLive } from './server-live.ts'

const answer = '# 협상 정리\n\n' + '상한선은 칠천만 원이에요. 먼저 말하지 않기로 했어요. '.repeat(40)

test('R7: a long answer out of a private room is not put where the others can read it', async (t) => {
  const { ask, say, room, member, project } = await serverLive(t, {
    answer: ({ messages }) =>
      messages.at(-1)!.role === 'tool'
        ? { text: answer }
        : { calls: [{ name: 'read', args: { things: ['#협상'] } }] }
  })
  const closed = await room('협상', 'private')
  await closed.send('상한선은 칠천만 원')
  const { get } = await member()
  await ask('거기서 정한 것 정리해 줘', { decide: say('once') })

  const documents: { id: string }[] = await get(project + '/documents')
  const texts = await Promise.all(documents.map((page) => get(project + '/documents/' + page.id)))
  assert.doesNotMatch(JSON.stringify([documents, texts]), /칠천만/)
})

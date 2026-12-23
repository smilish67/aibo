import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { AssistantSubject } from '@aibo/protocol'
import { serverLive } from './server-live.ts'

/** What Aibo was told the person looks at. */
function lookingAt(told: string) {
  const [{ content }] = JSON.parse(told).at(-1)
  return JSON.parse(/^Now: (.*)$/m.exec(content)![1]).looking_at
}

test('what the person looks at is named, and nothing else ever stands in for it', async (t) => {
  const { ask, owner, project, base, room } = await serverLive(t)
  const { api } = owner
  const look = async (subject: AssistantSubject) =>
    lookingAt((await ask('이거 뭐예요?', { subject })).told)
  const issue = await api(project + '/issues', 'POST', { title: '편집 검토' })
  await api(project + '/issues', 'POST', { title: '편집 검토' })
  assert.deepEqual(await look({ kind: 'issue', id: issue.id }), { issue: 'DR-1 편집 검토' })

  const open = await room('공개', 'public')
  const message = await open.send('회의는 언제예요?')
  assert.deepEqual(await look({ kind: 'thread', id: message.id, joinedAt: null }), {
    thread_in_channel: '공개',
    message: message.id
  })

  const other = await api(base + '/projects', 'POST', { name: '번역', keyPrefix: 'TR' })
  const elsewhere = base + '/projects/' + other.id
  const away = await api(elsewhere + '/issues', 'POST', { title: '딴 곳의 일' })
  const page = await api(elsewhere + '/documents', 'POST', { title: '딴 곳의 문서' })
  const closed = await room('비밀방', 'private')
  const hidden = await closed.send('안녕')
  await closed.leave()
  for (const subject of [
    { kind: 'issue', id: away.id },
    { kind: 'issue', id: randomUUID() },
    { kind: 'document', id: page.id },
    { kind: 'document', id: randomUUID() },
    { kind: 'channel', id: closed.id, joinedAt: null },
    { kind: 'thread', id: hidden.id, joinedAt: null }
  ] as const)
    assert.doesNotMatch(JSON.stringify(await look(subject)), /편집 검토|딴 곳|비밀방|공개/)
})

test('the open document is told apart from another one of the same title', async (t) => {
  const { ask, owner, project } = await serverLive(t)
  const open = await owner.api(project + '/documents', 'POST', {
    title: '방향',
    initialText: '첫 번째 자료'
  })
  await owner.api(project + '/documents', 'POST', { title: '방향', initialText: '두 번째 자료' })
  const { told } = await ask([['read', { things: ['screen'] }]], {
    subject: { kind: 'document', id: open.id }
  })
  assert.ok(told.includes(open.id) || told.includes('첫 번째 자료'), 'nothing says which one is open')
})

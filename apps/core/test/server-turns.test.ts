import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { serverLive } from './server-live.ts'

test('a request that failed halfway is not done a second time', async (t) => {
  const issues = [{ title: '인쇄소 견적 받기' }]
  const { ask, asked, owner, project } = await serverLive(t, {
    answer: ({ messages }, response) => {
      if (messages.at(-1)!.role !== 'tool')
        return { calls: [{ name: 'write_issues', args: { issues } }] }
      response.writeHead(503).end()
    }
  })
  const id = randomUUID()
  const first = await ask('견적도 할 일로 적어 두자', { id })
  assert.match(first.result!.text, /연결이 끊겨/)
  const calls = asked.length
  const again = await ask('견적도 할 일로 적어 두자', { id })
  assert.equal(again.result!.text, first.result!.text)
  assert.equal(asked.length, calls)
  assert.equal((await owner.api(project + '/issues')).length, 1)
})

test('a follow-up is told what was made, and no link to what is gone stays in the conversation', async (t) => {
  const { ask, owner, project, db } = await serverLive(t)
  const [issue] = (await ask([['write_issues', { issues: [{ title: '볼륨 조절' }] }]])).result!.links!
  const next = await ask('그거 언제까지예요?')
  assert.match(next.told, /last_made_or_opened\\":\\"DR-1/)
  const [page] = (await ask([['write_document', { title: '작업 일지', text: '첫 줄' }]])).result!.links!

  const linked = async () =>
    (await owner.api(project + '/conversation')).flatMap((turn: { links?: { id: string }[] }) =>
      (turn.links ?? []).map((link) => link.id)
    )
  assert.deepEqual(await linked(), [issue.id, page.id])
  await db.rows(sql`UPDATE board_cards SET removed_at='removed' WHERE id=${page.id}`)
  await db.rows(sql`INSERT INTO issue_details(issue_id,archived_at) VALUES(${issue.id},'archived')
    ON CONFLICT(issue_id) DO UPDATE SET archived_at='archived'`)
  assert.deepEqual(await linked(), [])
})

test('an answer about private conversations holds for as long as it was given for', async (t) => {
  const { ask, say, policy, room, owner, access, project } = await serverLive(t)
  const closed = await room('교정팀', 'private')
  await closed.send('여백은 한 칸만 남겨요\n비밀번호: test-hidden-secret')
  const read = () => ask([['read', { things: ['#교정팀'] }]], { decide })
  let decide = say('once')

  const once = await read()
  assert.equal(once.questions, 1)
  assert.match(once.told, /여백은 한 칸/)
  assert.doesNotMatch(once.told, /test-hidden-secret/)

  const before = await owner.api(access)
  assert.equal(before.controls.channel, 'ask')
  decide = say('allow')
  assert.equal((await read()).questions, 1)
  assert.equal((await read()).questions, 0)
  const stale = { binding: before.binding, category: 'channel', policy: 'deny' }
  await owner.api(access, 'PUT', stale, 409)

  await policy('channel', 'deny')
  const denied = await read()
  assert.equal(denied.questions, 0)
  assert.doesNotMatch(denied.told, /여백은 한 칸/)
  assert.doesNotMatch(JSON.stringify(await owner.api(project + '/conversation')), /여백은 한 칸/)
})

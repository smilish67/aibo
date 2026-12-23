import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

test('a request is carried out once, and another one under its id is refused', async (t) => {
  await standIn(t)
  const { owner, project, base, p, db } = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installAssistant
  ])
  const request = {
    id: randomUUID(),
    projectId: p,
    blockIds: [],
    prompt: JSON.stringify([['set_up', { things: [{ kind: 'channel', name: '연구' }] }]])
  }
  const first = await owner.api(project + '/instructions', 'POST', request)
  assert.deepEqual(await owner.api(project + '/instructions', 'POST', request), first)
  await owner.api(project + '/instructions', 'POST', { ...request, prompt: '다른 요청' }, 409)
  const channels = await owner.api(base + '/channels')
  assert.deepEqual(
    channels.map((c: { name: string; kind: string }) => [c.name, c.kind]),
    [['연구', 'private']]
  )
  // What can be taken back is made without asking.
  assert.deepEqual(await db.rows(sql`SELECT id FROM approvals`), [])
})

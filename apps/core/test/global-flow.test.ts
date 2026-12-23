import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { sql } from '../db/connect.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { runDreaming } from '../src/arcadia/memory.ts'
import { fixture } from './fixture.ts'

process.env.AIBO_TIMEZONE = 'Asia/Seoul'

test('Arcadia excludes archived project evidence from reads, decisions and regenerated context without losing history', async (t) => {
  const { ctx, actor, db, app, base, data, w, u, p } = await fixture(t, [installArcadia])
  const path = base + '/arcadia/'
  const read = async (part: string) => (await app.inject(path + part)).json()
  const vote = (id: string) =>
    app.inject({ method: 'POST', url: path + 'questions/' + id, payload: { decision: 'accept' } })
  const night = (day: number) => runDreaming(ctx, new Date(Date.UTC(2037, 4, day, 18)))
  const rule = '항상 요약을 먼저 보여 줘'
  for (const [topic, text] of [
    ['summary', rule],
    ['summary', rule],
    ['language', '앞으로 한국어로 알려 줘'],
    ['language', '앞으로 한국어로 알려 줘']
  ] as const)
    await ctx.hooks.transcript!(actor, 'local', {
      projectId: p,
      role: 'user',
      text,
      bindCandidate: (offer: import('../src/arcadia/files.ts').Nominate) => offer(topic)
    })
  await night(1)
  const [first] = await read('questions')
  assert.equal((await vote(first.id)).statusCode, 200)
  await night(2)
  const [second] = await read('questions')
  assert.equal(second.status, 'pending')
  const saved = '- [project ' + p + '] ' + rule
  assert.equal(await ctx.hooks.context!(actor), saved)

  await db.rows(sql`UPDATE projects SET archived_at='2037-05-04' WHERE id=${p}`)
  assert.equal(await ctx.hooks.context!(actor), '')
  assert.deepEqual(await read('notes'), [])
  assert.deepEqual(await read('questions'), [])
  assert.equal((await vote(second.id)).statusCode, 404)
  await night(3)
  assert.equal(await readFile(join(data, 'arcadia', w, u, '_index.md'), 'utf8'), '')

  await db.rows(sql`UPDATE projects SET archived_at=NULL WHERE id=${p}`)
  assert.equal((await read('notes')).length, 4)
  assert.equal((await read('questions'))[0].status, 'pending')
  assert.deepEqual(await read('index'), { contentMd: saved })
})

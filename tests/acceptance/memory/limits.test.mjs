import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runDreaming } from '../../../apps/core/src/arcadia/memory.ts'
import { fixture } from './fixture.mjs'

// Exercise the real file writer past both limits. Advance only the scheduler date
// so the test account's short-lived session stays valid throughout the run.
test('T6.1 · 승인한 규칙이 25,000바이트와 200줄을 넘으면 온전한 최신 줄만 유지', async (t) => {
  const { api, root, project, projectId, home, ctx, at } = await fixture(
    t,
    Array.from({ length: 440 }, (_, i) => ({
      name: 'remember',
      args: { topic: 'item_' + Math.floor(i / 2) }
    }))
  )
  const questions = root + '/arcadia/questions'
  const night = at('03:00')
  const short = (i) => '항상 항목' + i + ' 요약'
  const long = (i) => short(i) + '한'.repeat(450)
  const line = (rule) => '- [project ' + projectId + '] ' + rule
  async function approve(rule) {
    for (let i = 0; i < 2; i++) {
      const response = await api(project + '/instructions', 'POST', {
        id: randomUUID(),
        projectId,
        prompt: rule
      })
      assert.ok(response.text)
    }
    assert.equal(await runDreaming(ctx, night), true)
    night.setUTCDate(night.getUTCDate() + 1)
    const [q] = await api(questions)
    assert.equal(q.status, 'pending')
    assert.equal(q.proposedRuleMd, rule)
    assert.equal((await api(questions + '/' + q.id, 'POST', { decision: 'accept' })).status, 'accepted')
    const text = await readFile(join(home, '_index.md'), 'utf8')
    assert.ok(Buffer.byteLength(text) <= 25000)
    const lines = text.split('\n')
    assert.ok(lines.length <= 200)
    assert.equal(lines[0], line(rule))
    return lines
  }
  let lines
  for (let i = 0; i < 19; i++) lines = await approve(long(i))
  assert.ok(lines.length < 19 && Buffer.byteLength(lines.join('\n') + '\n' + line(long(0))) > 25000)
  assert.deepEqual(
    lines,
    Array.from({ length: lines.length }, (_, i) => line(long(18 - i)))
  )
  t.diagnostic(
    'UTF-8 limit reached with ' +
      lines.length +
      ' whole rules, ' +
      Buffer.byteLength(lines.join('\n')) +
      ' bytes'
  )
  for (let i = 0; i < 201; i++) lines = await approve(short(i + 19))
  assert.deepEqual(
    lines,
    Array.from({ length: 200 }, (_, i) => line(short(219 - i)))
  )
  assert.equal((await api(root + '/arcadia/index')).contentMd, lines.join('\n'))
})

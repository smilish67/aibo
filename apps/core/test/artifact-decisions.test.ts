import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { insertCard } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { installApps } from '../src/apps/index.ts'
import { runScheduledApps } from '../src/apps/runtime.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Arguments, Decision } from '../src/assistant/toolkit.ts'
import { fixture } from './fixture.ts'

test('artifact decisions isolate personal sources, query current issues and reject invalid drafts', async (t) => {
  const script: Decision[] = []
  let syntheses = 0
  const companion = assistant(
    {},
    async (_actor, input) => {
      syntheses++
      assert.equal(input.purpose, 'artifact')
      assert.equal(input.history.length, 0)
      assert.equal(input.context, '')
      return null
    },
    async () => script.shift()
  )
  const { app, actor, db, p, base, ctx } = await fixture(t, [
    installDesk,
    installWork,
    companion,
    installApps
  ])
  const root = base + '/projects/' + p
  async function api(url: string, payload?: object) {
    const result = await app.inject({ method: payload ? 'POST' : 'GET', url, payload })
    assert.equal(result.statusCode, 200)
    return result.json()
  }
  function ask(args: Arguments<'artifact'>, blockIds: string[] = []) {
    script.push({ name: 'artifact', args })
    return api(root + '/instructions', {
      id: randomUUID(),
      projectId: p,
      prompt: '이번 결과',
      blockIds
    })
  }
  for (const cron of [undefined, 'invalid', '*/7 * * * *']) {
    const result = await ask({ kind: 'tool', metric: 'progress', title: '진행률', cron })
    assert.match(result.text, /주기/)
  }
  await ask({ kind: 'tool', title: '미지정', cron: '0 9 * * *' })
  await ask({ kind: 'subtitle', title: '자막', body: '00:00:01,000 -->' })
  assert.deepEqual(await api(root + '/board'), [])

  const issue = await api(root + '/issues', { title: '인쇄 확인', dueDate: '2040-06-01' })
  const output = { kind: 'document', title: '현황' } as const
  await ask({ ...output, source: 'issues' })
  const [report] = await api(root + '/board')
  assert.ok(report.payload.text.includes(issue.issueKey + ' · 인쇄 확인'))
  assert.ok(report.payload.text.includes(issue.dueDate))
  assert.equal(report.personal, undefined)
  const privateCard = await insertCard(db, actor, p, {
    cardType: 'material',
    personal: true,
    payload: { title: '개인 메모', text: '공유 제외' }
  })
  const selection = [report.id, privateCard.id]
  const reply = await ask({ ...output, source: 'selection' }, selection)
  const derived = (await api(root + '/board')).find((c: { id: string }) => c.id === reply.links[0].id)
  assert.equal(derived.personal, true)
  assert.ok(derived.payload.text.includes('공유 제외'))
  assert.equal(syntheses, 1)

  await ask({ kind: 'tool', title: '진행률', metric: 'progress', cron: '*/15 * * * *' })
  const [tool] = await api(base + '/apps/catalog')
  assert.equal(tool.schedule, '*/15 * * * *')
  assert.deepEqual(await api(base + '/apps'), [])
  const card = (await api(root + '/board')).find(
    (c: { payload: { manifest?: unknown } }) => c.payload.manifest
  )
  const { id } = (await ctx.hooks.promote!(actor, p, card.id)) as { id: string }
  const at = new Date('2040-06-01T09:15:03Z')
  assert.equal(await runScheduledApps(ctx, at), 1)
  assert.equal(await runScheduledApps(ctx, at), 0)
  assert.deepEqual(await api(base + '/apps/' + id + '/kv'), { progress_ratio: 0 })
  const completed = (await api(root + '/states')).find(
    (s: { stateGroup: string }) => s.stateGroup === 'completed'
  )
  await api(root + '/issues', { title: '출력', stateId: completed.id })
  assert.equal(await runScheduledApps(ctx, new Date(at.getTime() + 900000)), 1)
  assert.deepEqual(await api(base + '/apps/' + id + '/kv'), { progress_ratio: 1 / 2 })
})

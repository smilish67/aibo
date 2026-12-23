import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkDefinition } from '../src/apps/checks.ts'
import { installApps } from '../src/apps/index.ts'
import { runScheduledApps } from '../src/apps/runtime.ts'
import { insertCard } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { membership } from '../src/security/identity.ts'
import { live } from './live.ts'

test('a stored check keeps its name and schedule and counts the current issues of its own project', async (t) => {
  const { owner, db, p, w, base, ctx } = await live(t, [installDesk, installWork, installApps])
  const actor = await membership(db, await owner.api('/api/auth/me'), w, true, p)
  const api = (url: string, body?: object) => owner.api(base + url, body ? 'POST' : 'GET', body)
  async function promoted(metric: 'progress' | 'deadline', name: string, schedule: string) {
    const { manifest } = checkDefinition(metric, name, schedule)
    const card = await insertCard(db, actor, p, { cardType: 'artifact', payload: { manifest } })
    const { id } = (await ctx.hooks.promote!(actor, p, card.id)) as { id: string }
    return { id, values: () => api('/apps/' + id + '/kv') }
  }
  const path = '/projects/' + p
  const states = await api(path + '/states')
  const state = (group: string) => states.find((s: { stateGroup: string }) => s.stateGroup === group).id
  await api(path + '/issues', { title: '출력 확인', stateId: state('completed') })
  await api(path + '/issues', { title: '그만둔 일', stateId: state('cancelled') })
  await api(path + '/issues', { title: '지난 마감', dueDate: '2022-04-06' })
  await api(path + '/issues', { title: '남은 마감', dueDate: '2070-03-06' })
  const other = await api('/projects', { name: '다른 곳', keyPrefix: 'ABC' })
  await api('/projects/' + other.id + '/issues', { title: '남의 일' })

  const progress = await promoted('progress', '작업 현황', '*/15 * * * *')
  const evening = await promoted('deadline', '저녁 점검', '15 18 * * *')
  const listed: { manifest: { name: string; schedule: string } }[] = await api('/apps')
  assert.deepEqual(listed.map(({ manifest }) => manifest.name + ' ' + manifest.schedule).sort(), [
    '작업 현황 */15 * * * *',
    '저녁 점검 15 18 * * *'
  ])
  const previous = process.env.AIBO_TIMEZONE
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_TIMEZONE
    else process.env.AIBO_TIMEZONE = previous
  })
  const at = new Date('2040-06-01T09:15:03Z')
  assert.equal(await runScheduledApps(ctx, at), 2)
  assert.equal(await runScheduledApps(ctx, at), 0)
  assert.deepEqual(await progress.values(), { progress_ratio: 1 / 3 })
  assert.deepEqual(await evening.values(), { deadline_ratio: 1 / 2 })
  await api(path + '/issues', { title: '초안', stateId: state('completed') })
  assert.equal(await runScheduledApps(ctx, new Date(at.getTime() + 900000)), 1)
  assert.deepEqual(await progress.values(), { progress_ratio: 1 / 2 })
})

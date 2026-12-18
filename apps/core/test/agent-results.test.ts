import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.ts'
import { assistant } from '../src/assistant/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installApps } from '../src/apps/index.ts'
import { installWork } from '../src/work/index.ts'
import { runScheduledApps } from '../src/apps/runtime.ts'

async function workspace(t: TestContext) {
  const f = await fixture(t, [installDesk, installWork, assistant({}, async () => null), installApps])
  const api = async (path: string, body?: object) => {
    const res = await f.app.inject({ url: f.base + path, method: body ? 'POST' : 'GET', payload: body })
    assert.equal(res.statusCode, 200, path + ' ' + res.body.slice(0, 64))
    return res.json()
  }
  const path = '/projects/' + f.p
  const ask = (prompt: string, id = randomUUID()) =>
    api(path + '/instructions', { prompt, id, projectId: f.p })
  const board = () => api(path + '/board')
  return { ...f, ask, api, path, board }
}
test('no template catalog or accidental shared output; actual requests are idempotent', async (t) => {
  const { api, ask, board } = await workspace(t)
  assert.deepEqual(await api('/apps/catalog'), [])
  for (const request of [
    '이 문서 정리해 줘',
    '회의록 만드는 방법이 뭐야?',
    '7분마다 이슈를 점검하는 앱을 만들어 줘',
    '지출 확인 도구를 만들어 줘',
    '알림을 보내는 앱을 만들어 줘',
    '자막을 만들어 줘\n내용만'
  ])
    await ask(request)
  assert.deepEqual(await board(), [])
  const id = randomUUID()
  const request = '“다음 회의”라는 회의록을 보드에 저장해 줘\n오늘 결정한 안을 적용한다.'
  await ask(request, id)
  await ask(request, id)
  await ask('“수정본” 자막을 저장해 줘\n1\n00:00:00,000 --> 00:00:03,000\n첫 줄')
  const rows = await board()
  assert.equal(rows.length, 2)
  const card = rows.find((c: { payload: { title: string } }) => c.payload.title === '다음 회의')
  assert.equal(card.cardType, 'artifact')
  assert.equal(card.payload.artifactType, 'document')
  assert.equal(card.payload.text, '오늘 결정한 안을 적용한다.')
  assert.equal(rows.find((c: { id: string }) => c.id !== card.id).payload.artifactType, 'subtitle')
  assert.deepEqual(await api('/apps/catalog'), [])
})
test('user schedule and name survive promotion; jobs compute live ratios from this project', async (t) => {
  const { api, path, ask, ctx, p, actor, board } = await workspace(t)
  const states = await api(path + '/states')
  const state = (key: string) => states.find((v: { stateGroup: string }) => v.stateGroup === key).id
  await api(path + '/issues', { title: '출력 확인', stateId: state('completed') })
  await api(path + '/issues', { title: '보관 자료', stateId: state('cancelled') })
  await api(path + '/issues', { title: '마감', dueDate: '2022-04-06' })
  await api(path + '/issues', { title: '점검', dueDate: '2070-03-06' })
  await ask('매일 오후 6시 15분에 “저녁 점검”이라는 이름으로 이슈 마감 상황을 보는 앱을 만들어 줘')
  await ask('“작업 현황”으로 15분마다 이슈 완료율을 확인하는 도구를 만들어 줘')
  const cards = await board()
  assert.equal(cards.length, 2)
  const apps = new Map()
  for (const card of cards) {
    const app = await ctx.hooks.promote!(actor, p, card.id)
    apps.set(card.payload.title, app)
  }
  const evening = apps.get('저녁 점검')
  const progress = apps.get('작업 현황')
  assert.equal(evening.manifest.schedule, '15 18 * * *')
  assert.equal(progress.manifest.schedule, '*/15 * * * *')
  const at = new Date('2040-06-01T09:15:03Z')
  const previous = process.env.AIBO_TIMEZONE
  process.env.AIBO_TIMEZONE = 'Asia/Seoul'
  t.after(() => {
    if (previous) process.env.AIBO_TIMEZONE = previous
    else delete process.env.AIBO_TIMEZONE
  })
  assert.equal(await runScheduledApps(ctx, at), 2)
  assert.equal(await runScheduledApps(ctx, at), 0)
  assert.deepEqual(await api('/apps/' + progress.id + '/kv'), { progress_ratio: 1 / 3 })
  assert.deepEqual(await api('/apps/' + evening.id + '/kv'), { deadline_ratio: 1 / 2 })
  await api(path + '/issues', { title: '초안', stateId: state('completed') })
  assert.equal(await runScheduledApps(ctx, new Date(at.getTime() + 900000)), 1)
  assert.deepEqual(await api('/apps/' + progress.id + '/kv'), { progress_ratio: 1 / 2 })
})

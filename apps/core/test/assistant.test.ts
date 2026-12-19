import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.ts'
import { assistant } from '../src/assistant/index.ts'
import { installWork } from '../src/work/index.ts'
import { installDesk } from '../src/desk/index.ts'

const modules = [installWork, installDesk, assistant({}, async () => null)]
test('personal lookups stay out of channels, even with Google unconfigured', async (t) => {
  const { app, p, base } = await fixture(t, modules)
  const ask = await app.inject({
    method: 'POST',
    url: base + '/projects/' + p + '/instructions',
    payload: { id: randomUUID(), projectId: p, prompt: '오늘 일정 확인해 줘' }
  })
  assert.match(ask.json().text, /Google 연결/)
  const channel = (
    await app.inject({
      method: 'POST',
      url: base + '/channels',
      payload: { name: '팀원', projectId: p }
    })
  ).json()
  const url = base + '/channels/' + channel.id + '/messages'
  const msg = (
    await app.inject({
      method: 'POST',
      url,
      payload: { client_msg_id: randomUUID(), contentMd: '@아마데우스 오늘 일정 확인해 줘' }
    })
  ).json()
  const replies = (await app.inject({ url: url + '?parentMessageId=' + msg.id })).json()
  assert.equal(replies.length, 1)
  assert.doesNotMatch(replies[0].contentMd, /Google|연결|캘린더|Drive/i)
})
test('offline replay creates one item, conflicting reuse is rejected, guests cannot submit', async (t) => {
  const { app, base, p, actor, events } = await fixture(t, modules)
  const url = base + '/projects/' + p
  const input = { id: randomUUID(), projectId: p, prompt: '메모: 자막 검수' }
  const send = (payload: object) => app.inject({ url: url + '/instructions', method: 'POST', payload })
  const [a, b] = await Promise.all([send(input), send(input)])
  assert.equal(a.statusCode, 200)
  assert.deepEqual(a.json(), b.json())
  assert.equal((await send({ ...input, prompt: '다른 내용' })).statusCode, 409)
  assert.equal((await send({ ...input, projectId: 'other' })).statusCode, 400)
  assert.equal((await send({ ...input, prompt: '012345' })).statusCode, 400)
  const cards = (await app.inject({ url: url + '/board' })).json()
  assert.equal(cards.length, 1)
  assert.equal(cards[0].payload.text, '자막 검수')
  assert.equal(events.filter((e) => e.type === 'aibo:reply').length, 1)
  actor.role = 'guest'
  assert.equal((await send(input)).statusCode, 403)
})

test('three canvas hooks resolve trusted selections and 2500 ms targets, only artifacts can promote', async (t) => {
  const model: any[] = []
  const { app, ctx, p, base, actor, events } = await fixture(t, [
    installDesk,
    assistant({}, async (_a, q) => {
      model.push(q)
      return '두 번째 원고를 먼저 읽어볼게요.'
    })
  ])
  const url = base + '/projects/' + p + '/board'
  const add = async (title: string, cardType = 'material') =>
    (await app.inject({ url, method: 'POST', payload: { cardType, payload: { title } } })).json().id
  const blockIds = [await add('첫 초안'), await add('두 번째 원고')]
  const send = ctx.hooks.canvas!
  let promoted = ''
  ctx.hooks.promote = async (_a, pid, id) => {
    assert.equal(pid, p)
    promoted = id
  }
  ctx.hooks.context = async () => '확인된 규칙'
  const log: unknown[] = []
  ctx.hooks.transcript = async (_a, _id, event) => {
    log.push(event)
  }
  await send(actor, {
    type: 'canvas:selection_changed',
    projectId: p,
    blockIds,
    summaries: ['forged', 'forged']
  })
  await send(actor, { type: 'canvas:ask_amadeus', projectId: p, blockIds })
  assert.deepEqual(model[0].references, ['첫 초안', '두 번째 원고'])
  assert.equal(model[0].context, '확인된 규칙')
  assert.equal(log.length, 3)
  assert.deepEqual(events.at(-1), {
    type: 'aibo:spotlight',
    areaId: 'main',
    projectId: p,
    tabId: 'board',
    blockId: blockIds[1],
    durationMs: 2500
  })
  await assert.rejects(
    send(actor, { type: 'canvas:ask_amadeus', projectId: p, blockIds: ['foreign'] }),
    /unknown_card/
  )
  await assert.rejects(
    send(actor, { type: 'canvas:promote_artifact', projectId: p, blockId: blockIds[0] }),
    /artifact_required/
  )
  const rejected = await app.inject({
    url,
    method: 'POST',
    payload: { cardType: 'artifact', payload: { title: '임의 생성' } }
  })
  assert.equal(rejected.statusCode, 400)
  await send(actor, {
    type: 'canvas:ask_amadeus',
    projectId: p,
    blockIds: [],
    prompt: '5분마다 API 비용을 확인하는 도구를 만들어 줘'
  })
  const artifact = (await app.inject({ url }))
    .json()
    .find((c: { cardType: string }) => c.cardType === 'artifact').id
  await send(actor, { type: 'canvas:promote_artifact', projectId: p, blockId: artifact })
  assert.equal(promoted, artifact)
})

test('channel mention replies in the correct thread only once without personal memory', async (t) => {
  const { app, ctx, p, base, events } = await fixture(t, modules)
  ctx.hooks.context = async () => {
    throw Error('personal data not allowed in channels')
  }
  const post = async (path: string, payload: object) => {
    const result = await app.inject({ url: base + path, method: 'POST', payload })
    assert.equal(result.statusCode, 200, path)
    return result.json()
  }
  const issue = await post('/projects/' + p + '/issues', { title: '목소리 선택' })
  const channel = await post('/channels', { name: '목소리', kind: 'private', projectId: p })
  const path = '/channels/' + channel.id + '/messages'
  const payload = {
    client_msg_id: randomUUID(),
    contentMd: '@아마데우스 ' + issue.issueKey + ' 확인해 줘'
  }
  const m = await post(path, payload)
  await post(path, payload)
  const replies = (await app.inject({ url: base + path + '?parentMessageId=' + m.id })).json()
  assert.equal(replies.length, 1)
  assert.equal(replies[0].authorType, 'aibo')
  assert.match(replies[0].contentMd, /목소리 선택/)
  assert.ok(
    events.some(
      (e) =>
        e.type === 'aibo:spotlight' &&
        e.tabId === 'channels' &&
        e.channelId === channel.id &&
        e.blockId === replies[0].id
    )
  )
})

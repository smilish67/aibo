import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.ts'
import { assistant } from '../src/assistant/index.ts'
import { installWork } from '../src/work/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installApps } from '../src/apps/index.ts'
import { sql } from '../db/connect.ts'
import type { Decision } from '../src/assistant/toolkit.ts'
import type { Planner } from '../src/assistant/brain-tools.ts'
import type { Dialogue } from '../src/assistant/model.ts'

function script(t: TestContext, ...decisions: Decision[]): Planner {
  let count = 0
  t.after(() => assert.equal(count, decisions.length, 'Unexpected planner call count'))
  return async () => {
    const next = decisions[count++]
    assert.ok(next, 'Unexpected planner call')
    return next
  }
}

test('personal lookups stay out of channels, even with Google unconfigured', async (t) => {
  const responses = [JSON.stringify({ scope: 'none' }), '개인 일정은 개인 대화에서 확인해 주세요.']
  const synthesis: Dialogue[] = []
  const { app, p, base } = await fixture(t, [
    installWork,
    installDesk,
    assistant(
      {},
      async (_a, d) => {
        synthesis.push(d)
        return responses.shift() ?? null
      },
      script(t, { name: 'calendar', args: { range: 'today' } })
    )
  ])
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
  assert.equal(replies[0].contentMd, '개인 일정은 개인 대화에서 확인해 주세요.')
  assert.equal(synthesis.length, 2)
  assert.ok(synthesis.every((d) => !d.references.length && !d.history.length))
  assert.ok(!JSON.stringify(synthesis).includes(ask.json().text))
})

test('offline replay creates one item, conflicting reuse is rejected, guests cannot submit', async (t) => {
  const { app, base, p, actor, events } = await fixture(t, [
    installWork,
    installDesk,
    assistant(
      {},
      async () => null,
      script(t, { name: 'create', args: { resource: 'memo', content: '자막 검수' } })
    )
  ])
  const url = base + '/projects/' + p
  const input = { id: randomUUID(), projectId: p, prompt: '메모: 자막 검수' }
  const send = (payload: object) => app.inject({ url: url + '/instructions', method: 'POST', payload })
  const [a, b] = await Promise.all([send(input), send(input)])
  assert.equal(a.statusCode, 200)
  assert.equal(b.statusCode, 200)
  assert.deepEqual(a.json(), b.json())
  assert.deepEqual((await send(input)).json(), a.json())
  const turns = (await app.inject({ url: url + '/conversation' })).json()
  assert.deepEqual(turns, [{ id: input.id, restricted: true }])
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

test('canvas hooks resolve trusted selections and 2500 ms targets', async (t) => {
  const model: Dialogue[] = []
  const { app, ctx, p, base, actor, events } = await fixture(t, [
    installDesk,
    assistant(
      {},
      async (_a, q) => {
        model.push(q)
        return '두 번째 원고를 먼저 읽어볼게요.'
      },
      async (_actor, turn) => {
        assert.equal(turn.selected, 2)
        assert.ok(turn.execute)
        const reading = await turn.execute({ name: 'review', args: { source: 'selection' } })
        assert.deepEqual(reading.evidence?.excerpts, ['첫 초안', '두 번째 원고'])
        // Point at the second reviewed item explicitly. Prose carries no instructions.
        await turn.execute({ name: 'show', args: { index: 2 } })
        return { name: 'reply', text: '두 번째 원고를 먼저 읽어볼게요.' }
      }
    )
  ])
  const url = base + '/projects/' + p + '/board'
  const add = async (title: string, cardType = 'material') =>
    (await app.inject({ url, method: 'POST', payload: { cardType, payload: { title } } })).json().id
  const blockIds = [await add('첫 초안'), await add('두 번째 원고')]
  const send = ctx.hooks.canvas!
  ctx.hooks.context = async () => '확인된 규칙'
  const log: Record<string, unknown>[] = []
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
  assert.equal(model.length, 0, 'Evidence stays with the planner, not a one-shot explainer')
  await assert.rejects(
    send(actor, { type: 'canvas:ask_amadeus', projectId: p, blockIds: ['foreign'] }),
    /unknown_card/
  )
  assert.equal(log[1].text, '아이보 도구 · review')
  assert.equal(log[2].text, '아이보 도구 · show')
  assert.ok(events.some((e) => e.type === 'aibo:reply' && e.text === '두 번째 원고를 먼저 읽어볼게요.'))
  assert.deepEqual(events.at(-1), {
    type: 'aibo:spotlight',
    areaId: 'main',
    projectId: p,
    tabId: 'board',
    blockId: blockIds[1],
    durationMs: 2500
  })
  assert.deepEqual(
    log.map((entry) => entry.role),
    ['user', 'tool', 'tool', 'tool', 'assistant']
  )
})

test('only an assistant artifact can be promoted and the app points back to it', async (t) => {
  const { app, base, p, ctx, actor, db } = await fixture(t, [
    installDesk,
    installApps,
    assistant(
      {},
      async () => null,
      script(t, {
        name: 'artifact',
        args: {
          title: '지출 확인',
          kind: 'tool',
          metric: 'spend',
          cron: '*/5 * * * *'
        }
      })
    )
  ])
  const send = ctx.hooks.canvas!
  const url = base + '/projects/' + p + '/board'
  const material = await app.inject({
    url,
    method: 'POST',
    payload: { cardType: 'material', payload: { title: '첫 초안' } }
  })
  assert.equal(material.statusCode, 200)
  await assert.rejects(
    send(actor, { type: 'canvas:promote_artifact', projectId: p, blockId: material.json().id }),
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
  const apps = await db.rows<{ source_artifact_id: string; cron_expr: string }>(
    sql`SELECT source_artifact_id,cron_expr FROM global_apps WHERE workspace_id=${actor.workspaceId}`
  )
  assert.deepEqual(
    apps.map((row) => [row.source_artifact_id, row.cron_expr]),
    [[artifact, '*/5 * * * *']]
  )
})

for (const kind of ['private', 'public'])
  test(
    kind + ' channel mention replies in the correct thread only once without personal memory',
    async (t) => {
      const answers = [JSON.stringify({ scope: 'issues', key: 'DR-1' }), 'DR-1 · 목소리 선택']
      const requests: Dialogue[] = []
      const { app, ctx, p, base, events } = await fixture(t, [
        installWork,
        installDesk,
        assistant(
          {},
          async (_actor, request) => {
            requests.push(request)
            return answers.shift() ?? null
          },
          script(t)
        )
      ])
      ctx.hooks.context = async () => {
        throw Error('personal data not allowed in channels')
      }
      const post = async (path: string, payload: object) => {
        const result = await app.inject({ url: base + path, method: 'POST', payload })
        assert.equal(result.statusCode, 200, path)
        return result.json()
      }
      const issue = await post('/projects/' + p + '/issues', { title: '목소리 선택' })
      assert.equal(issue.issueKey, 'DR-1')
      const channel = await post('/channels', { name: '목소리', kind, projectId: p })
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
      if (kind === 'private') assert.equal(requests.length, 0)
      else {
        assert.equal(requests.length, 2)
        assert.ok(requests.every((d) => !d.history.length))
        const evidence = JSON.parse(requests[1].references[0]).issues
        assert.equal(evidence.length, 1)
        assert.equal(evidence[0].key, issue.issueKey)
        assert.equal(evidence[0].title, issue.title)
      }
      assert.ok(
        events.some(
          (e) =>
            e.type === 'aibo:spotlight' &&
            e.tabId === 'channels' &&
            e.channelId === channel.id &&
            e.blockId === replies[0].id
        )
      )
      if (kind === 'private') {
        // A mention in a private room has no consent for sharing its text.
        // Without a model we must not guess the intent or disclose a title.
        assert.doesNotMatch(replies[0].contentMd, /목소리 선택|DR-1/)
        assert.match(replies[0].contentMd, /비공개.*직접/)
      } else assert.match(replies[0].contentMd, /목소리 선택/)
    }
  )

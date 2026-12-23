import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import type { ServerEvent } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { checkDefinition } from '../src/apps/checks.ts'
import { installApps } from '../src/apps/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { fixture } from './fixture.ts'
import { serverLive } from './server-live.ts'
import { scripted } from './stand-in-endpoint.ts'

test('a personal lookup asked for in a channel gets no personal material', async (t) => {
  const answers = [JSON.stringify({ scope: 'none' }), '개인 일정은 개인 대화에서 확인해 주세요.']
  const { asked, room, owner } = await serverLive(t, {
    stream: false,
    answer: () => ({ text: answers.shift() })
  })
  const open = await room('팀원', 'public')
  const message = await open.send('@아마데우스 오늘 일정 확인해 줘')
  const replies = await owner.api(open.path + '?parentMessageId=' + message.id)
  assert.equal(replies.length, 1)
  assert.equal(replies[0].contentMd, '개인 일정은 개인 대화에서 확인해 주세요.')
  assert.equal(asked.length, 2)
  assert.ok(asked.every((request) => !request.tools && request.messages.length <= 2))
})

test('the same request twice creates once, is answered where it was asked, and guests cannot send it', async (t) => {
  const { ask, ctx, owner, project, w, db } = await serverLive(t)
  const publish = ctx.security.publish
  const events: [Parameters<typeof publish>[0], ServerEvent][] = []
  ctx.security.publish = async (audience, event) => {
    events.push([audience, event])
    await publish(audience, event)
  }
  const id = randomUUID()
  const steps: [string, unknown][] = [['write_issues', { issues: [{ title: '자막 검수' }] }]]
  const [a, b] = await Promise.all([ask(steps, { id }), ask(steps, { id })])
  assert.equal(a.status, 200)
  assert.deepEqual(a.result, b.result)
  assert.deepEqual((await ask(steps, { id })).result, a.result)
  assert.equal((await owner.api(project + '/issues')).length, 1)
  const replies = events.filter(([, event]) => event.type === 'aibo:reply')
  assert.deepEqual(
    replies.map(([audience]) => 'deviceId' in audience && audience.deviceId),
    [owner.deviceId]
  )
  assert.equal((await ask('다른 내용', { id })).status, 409)
  assert.equal((await ask(steps, { id, projectId: 'other' })).status, 400)
  assert.equal((await ask('012345')).status, 400)
  await db.rows(
    sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${owner.userId}`
  )
  assert.equal((await ask(steps, { id })).status, 403)
})

test('what is asked on the canvas goes by the cards that are really there', async (t) => {
  const { asked, ctx, owner, project, p, w } = await serverLive(t, { answer: scripted })
  const card = async (title: string) =>
    (await owner.api(project + '/board', 'POST', { cardType: 'material', payload: { title } })).id
  const blockIds = [await card('첫 초안'), await card('두 번째 원고')]
  const actor = {
    user: { id: owner.userId, name: '아이보', email: 'owner@example.invalid' },
    deviceId: owner.deviceId,
    role: 'owner' as const,
    workspaceId: w
  }
  const send = ctx.hooks.canvas!
  await send(actor, {
    type: 'canvas:selection_changed',
    projectId: p,
    blockIds,
    summaries: ['forged', 'forged']
  })
  assert.equal(asked.length, 0)
  await send(actor, {
    type: 'canvas:ask_amadeus',
    projectId: p,
    blockIds,
    prompt: JSON.stringify([['read', { things: ['screen'] }]])
  })
  const told = JSON.stringify(asked.at(-1)!.messages)
  assert.match(told, /첫 초안/)
  assert.match(told, /두 번째 원고/)
  assert.doesNotMatch(told, /forged/)
  await assert.rejects(
    send(actor, { type: 'canvas:ask_amadeus', projectId: p, blockIds: ['foreign'] }),
    /unknown_card/
  )
})

test('only an assistant artifact can be promoted and the app points back to it', async (t) => {
  const { app, base, p, ctx, actor, db, u } = await fixture(t, [
    installDesk,
    installApps,
    installAssistant
  ])
  const url = base + '/projects/' + p + '/board'
  const material = await app.inject({
    url,
    method: 'POST',
    payload: { cardType: 'material', payload: { title: '첫 초안' } }
  })
  const promote = (blockId: string) =>
    ctx.hooks.canvas!(actor, { type: 'canvas:promote_artifact', projectId: p, blockId })
  await assert.rejects(promote(material.json().id), /artifact_required/)
  const rejected = await app.inject({
    url,
    method: 'POST',
    payload: { cardType: 'artifact', payload: { title: '임의 생성' } }
  })
  assert.equal(rejected.statusCode, 400)
  const { manifest } = checkDefinition('spend', '지출 확인', '*/5 * * * *')
  await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by)
    VALUES('spending',${p},'artifact',${JSON.stringify({ manifest })},0,0,${u})`)
  await promote('spending')
  const apps = await db.rows<{ source_artifact_id: string; cron_expr: string }>(
    sql`SELECT source_artifact_id,cron_expr FROM global_apps WHERE workspace_id=${actor.workspaceId}`
  )
  assert.deepEqual(
    apps.map((row) => [row.source_artifact_id, row.cron_expr]),
    [['spending', '*/5 * * * *']]
  )
})

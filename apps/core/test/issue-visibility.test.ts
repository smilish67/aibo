import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { AssistantSubject, BoardCard, Issue } from '@aibo/protocol'
import { addIssue } from '../src/assistant/actions.ts'
import type { Observation } from '../src/assistant/brain-tools.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Call } from '../src/assistant/toolkit.ts'
import { installDesk } from '../src/desk/index.ts'
import { membership } from '../src/security/identity.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'

const firstLine = '모임에서만 논의한 문구'
const secondLine = '공유하지 않을 설명'
const ordinary = '표지 색상 검토'
const contentMd = firstLine + '\n' + secondLine

// Use boolean assertions so even a failed check never prints a request or response.
function safe(value: unknown) {
  const serialized = JSON.stringify(value)
  assert.ok(
    !serialized.includes(firstLine) && !serialized.includes(secondLine),
    'conversation text escaped'
  )
}

async function setup(t: TestContext) {
  const steps: Call[] = []
  const observations: Observation[] = []
  const references: string[] = []
  const plannerHistory: string[] = []
  const module = assistant(
    {},
    async (_actor, input) => {
      safe(input)
      references.push(...input.references)
      return '업무 목록을 정리했어요.'
    },
    async (_actor, turn) => {
      safe(turn.history)
      plannerHistory.push(...turn.history.map((entry) => entry.content))
      while (steps.length > 1) {
        const result = await turn.execute!(steps.shift()!)
        safe(result)
        observations.push(result)
      }
      return steps.shift()
    }
  )
  const app = await live(t, [installWork, installDesk, module])
  const {
    owner: { api },
    project,
    p,
    base
  } = app
  const room = await api(base + '/channels', 'POST', { name: '모임', projectId: p, kind: 'public' })
  const path = base + '/channels/' + room.id + '/messages'
  const message = await api(path, 'POST', { contentMd, client_msg_id: randomUUID() })
  const origin = path + '/' + message.id
  const linked: Issue = await api(origin + '/promote', 'POST', {})
  assert.ok(linked.title === firstLine && linked.descriptionMd === contentMd)
  async function ask(
    call: Call,
    subject?: AssistantSubject,
    before: Call[] = [],
    blockIds: string[] = []
  ) {
    steps.push(...before, call)
    const reply = await api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt: '작업 요청',
      blockIds,
      subject
    })
    assert.equal(steps.length, 0)
    safe(reply)
    return reply
  }
  return { ...app, api, ask, message, origin, linked, observations, references, plannerHistory }
}

test('T2.1 · a promoted issue remains navigable and editable after its message is deleted', async (t) => {
  const { api, ask, message, origin, linked, project, base, db, w, p, ctx, plannerHistory } =
    await setup(t)
  const key = linked.issueKey
  const promotion = await ask(
    { name: 'promote', args: {} },
    { kind: 'thread', id: message.id, joinedAt: null }
  )
  assert.equal(promotion.links[0].label, key)
  const list = await ask({ name: 'find', args: { resource: 'issue' } })
  assert.equal(list.links[0].label, key)
  assert.ok(list.text.includes(key))
  await api(origin, 'DELETE')
  const found = await ask({ name: 'find', args: { resource: 'issue', name: firstLine, open: true } })
  assert.equal(found.links[0].label, key)
  assert.equal(found.links[0].id, linked.id)
  assert.equal(found.reveal, true)
  assert.equal((await ask({ name: 'navigate', args: { view: 'recent' } })).links[0].label, key)
  const move: Call = { name: 'update', args: { target: key, state: 'started' } }
  for (let n = 0; n < 2; n++) assert.equal((await ask(move)).links[0].label, key)
  const actor = await membership(db, await api('/api/auth/me'), w, true, p)
  const replay = await addIssue(ctx, actor, p, linked.id, firstLine)
  safe(replay)
  assert.equal(replay.links?.[0].label, key)
  const saved = await api(base + '/issues/' + linked.id)
  assert.notEqual(saved.stateId, linked.stateId)
  assert.ok(saved.title === firstLine && saved.descriptionMd === contentMd)
  assert.ok(plannerHistory.some((entry) => entry.includes(key)))
  const history = await api(project + '/conversation')
  safe(history)
  assert.ok(JSON.stringify(history).includes(key))
})

test('Mixed briefings and presentations keep counts, ordinary titles and key-only promotion links', async (t) => {
  const { api, ask, project, linked, origin, observations, references } = await setup(t)
  await api(origin, 'DELETE')
  const other: Issue = await api(project + '/issues', 'POST', { title: ordinary })
  const key = linked.issueKey
  const result = await ask({ name: 'briefing', args: { format: 'report' } }, undefined, [
    { name: 'find', args: { resource: 'issue' } },
    { name: 'find', args: { resource: 'issue', name: '모임', open: true } },
    { name: 'update', args: { target: key, state: 'started' } },
    { name: 'briefing', args: { format: 'count' } }
  ])
  const [list, found, moved, count] = observations
  assert.ok(JSON.stringify(list.data).includes(ordinary))
  assert.ok(JSON.stringify(list.data).includes(key))
  assert.equal((list.data as { issues: { title: string }[] }).issues[0].title, '연결된 이슈')
  assert.equal(list.items?.[0].label, key)
  assert.equal(found.items?.[0].label, key)
  assert.equal(moved.items?.[0].label, key)
  assert.equal((count.data as { total: number }).total, 2)
  const report = { kind: 'report' as const, id: result.links[0].id }
  const opened = await ask({ name: 'position', args: { index: 1 } }, report)
  assert.equal(opened.links[0].label, key)
  assert.equal(opened.links[0].id, linked.id)
  const next = await ask({ name: 'position', args: { index: 2 } }, report)
  assert.ok(next.links[0].label.includes(ordinary))
  const edited = await ask({ name: 'update', args: { target: other.issueKey, state: 'started' } })
  assert.ok(edited.links[0].label.includes(ordinary))
  const presentation = await ask(
    { name: 'present', args: { title: '검토 일정', markdown: other.issueKey + ' · ' + ordinary } },
    undefined,
    [{ name: 'find', args: { resource: 'issue', name: ordinary } }]
  )
  assert.ok(observations.at(-1)?.items?.[0].label.includes(ordinary))
  await ask({ name: 'artifact', args: { kind: 'document', source: 'issues', title: '준비 목록' } })
  assert.ok(references.some((line) => line.includes(key)))
  assert.ok(references.some((line) => line.includes(ordinary)))
  const cards: BoardCard[] = await api(project + '/board')
  safe(cards)
  const presented = cards.find((card) => card.id === presentation.links[0].id)!.payload
  assert.ok(String(presented.text).includes(ordinary))
  assert.ok((presented.sources as { title: string }[])[0].title.includes(ordinary))
  const payload = cards.find((card) => card.id === report.id)!.payload
  assert.ok(String(payload.text).includes(ordinary))
  assert.equal((payload.sources as { title: string }[])[0].title, key)
  safe(await api(project + '/conversation'))
})

test('Promoted live cards keep their original on the board but not in reviews or shared artifact synthesis', async (t) => {
  const { api, project, ask, linked, origin, references } = await setup(t)
  const item = await api(project + '/board', 'POST', {
    cardType: 'live_ref',
    payload: { refType: 'issue', refId: linked.id }
  })
  await api(origin, 'DELETE')
  assert.ok(
    (await api(project + '/board')).some(
      (c: BoardCard) => c.id === item.id && String(c.payload.title).includes(firstLine)
    )
  )
  await ask({ name: 'review', args: { source: 'selection' } }, undefined, [], [item.id])
  await ask(
    { name: 'artifact', args: { source: 'selection', title: '중간 정리', kind: 'document' } },
    undefined,
    [],
    [item.id]
  )
  assert.ok(references.length >= 2)
  assert.ok(references.every((line) => line.includes(linked.issueKey)))
  safe(references)
  const cards: BoardCard[] = await api(project + '/board')
  safe(cards.filter((c) => c.cardType === 'artifact'))
  assert.ok(cards.some((c) => c.id === item.id && String(c.payload.title).includes(firstLine)))
})

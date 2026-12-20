import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { fixture } from './fixture.ts'
import { assistant } from '../src/assistant/index.ts'
import { installWork } from '../src/work/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { intent } from '../src/assistant/intent.ts'
import { InstructionResult } from '@aibo/protocol'
import { sql } from '../db/connect.ts'

async function setup(t: TestContext) {
  const inputs: string[] = []
  const env = await fixture(
    t,
    [
      installWork,
      installDesk,
      assistant({}, async (_actor, d) => {
        inputs.push(d.prompt)
        return '일반 대화'
      })
    ],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const { app, p, base } = env
  const root = base + '/projects/' + p
  const invoke = (prompt: string, id: string = randomUUID(), project = true, blockIds: string[] = []) =>
    app.inject({
      url: (project ? root : base) + '/instructions',
      method: 'POST',
      payload: { id, prompt, ...(project ? { projectId: p, blockIds } : {}) }
    })
  const ask = async (...args: Parameters<typeof invoke>) => {
    const r = await invoke(...args)
    assert.equal(r.statusCode, 200, r.body)
    return InstructionResult.parse(r.json())
  }
  const read = async (path: string) => (await app.inject({ url: base + path })).json()
  return { ...env, root, invoke, ask, read, inputs }
}
test('The actual conversation creates a single accessible private room with no platform, approval, credential or brain prompt', async (t) => {
  const { ask, read, p, inputs, events, invoke, actor, db } = await setup(t)
  const id = randomUUID()
  const reply = await ask('채널하나 생성해봐', id)
  const link = reply.links?.[0]
  assert.equal(link?.kind, 'channel')
  if (link?.kind !== 'channel') throw Error('missing channel link')
  assert.match(reply.text, /비공개/)
  assert.doesNotMatch(reply.text, /플랫폼|승인|API|토큰|Slack|Discord|Teams/i)
  assert.ok(events.some((e) => e.type === 'aibo:spotlight' && e.requestId === id))
  for (const text of ['당연히 아이보에 채널있잖아', '테스트라 아무렇게나', 'ㅇㅇ', '다시 보여 줘']) {
    const next = await ask(text)
    assert.deepEqual(next.links, [link])
  }
  assert.deepEqual(await ask('채널하나 생성해봐', id), reply)
  assert.equal((await invoke('다른 이름으로 채널 만들어 줘', id)).statusCode, 409)
  assert.deepEqual(inputs, [])
  const channels = await read('/channels')
  assert.equal(channels.length, 1)
  assert.equal(channels[0].id, link.id)
  assert.equal(channels[0].projectId, p)
  assert.equal(channels[0].kind, 'private')
  assert.equal((await db.rows(sql`SELECT id FROM approvals`)).length, 0)
  assert.ok(
    events.some(
      (e) =>
        e.type === 'aibo:spotlight' && e.tabId === 'channels' && e.channelId === link.id && !e.blockId
    )
  )
  assert.ok(
    events.some(
      (e) => e.type === 'aibo:reply' && e.requestId === id && e.links?.[0].label === link.label
    )
  )
  actor.role = 'guest'
  assert.equal((await invoke('채널 하나 만들어줘')).statusCode, 403)
  assert.equal((await invoke('채널 하나 만들어줘', randomUUID(), false)).statusCode, 403)
})
test('No project required for a direct room, project creation or conversation. No cross-scope inference', async (t) => {
  const { ask, read, inputs, p, db, w } = await setup(t)
  const room = await ask('아이보에 “겨울 연구” 채널을 만들어 줘', undefined, false)
  assert.equal(room.links?.[0].label, '#겨울 연구')
  const workspace = (await read('/channels'))[0]
  assert.equal(workspace.projectId, null)
  const local = await ask('크리스, 이 프로젝트에 “겨울 연구” 채널 하나 만들어줘')
  assert.equal(local.links?.[0].label, '#겨울 연구')
  assert.equal((await read('/channels')).find((c: any) => c.id !== workspace.id).projectId, p)
  const publicRoom = await ask('공개 채널 #알림 하나 만들어줘')
  assert.equal(publicRoom.links?.[0].label, '#알림')
  assert.equal((await read('/channels')).find((c: any) => c.name === '알림').kind, 'public')
  assert.equal((await ask('채널 목록 보여줘')).links?.length, 2)
  assert.equal((await ask('전체 워크스페이스 채널 목록 보여줘')).links?.length, 1)
  const open = await ask('#알림 채널 열어 줘')
  assert.deepEqual(open.links, publicRoom.links)
  assert.equal(open.reveal, true)
  const project = await ask('“실험 기록”이라는 프로젝트 만들어줘', undefined, false)
  assert.equal(project.links?.[0].kind, 'project')
  assert.ok(await db.one(sql`SELECT id FROM projects WHERE workspace_id=${w} AND name='실험 기록'`))
  await ask('안녕, 잘 지내?', undefined, false)
  assert.deepEqual(inputs, ['안녕, 잘 지내?'])
})
test('The same commands work from a focused card, create a document and a workspace coherently, and resolve existing issues', async (t) => {
  const { p, ask, read, inputs } = await setup(t)
  const area = await ask('편집 작업공간 하나 만들어줘')
  assert.equal(area.links?.[0].kind, 'area')
  assert.equal((await read('/projects/' + p + '/areas')).at(-1).name, '편집')
  const doc = await ask('“편집 방향” 문서 하나 만들어 줄래?')
  assert.equal(doc.links?.[0].kind, 'document')
  assert.equal((await read('/projects/' + p + '/documents'))[0].title, '편집 방향')
  const card = (await read('/projects/' + p + '/board'))[0]
  assert.deepEqual((await ask('“편집 방향” 문서 열어 줘')).links, doc.links)
  const issue = await ask('번역 검토 이슈 하나 등록해 줘')
  assert.equal(issue.links?.[0].kind, 'issue')
  assert.match(issue.text, /번역 검토/)
  assert.deepEqual((await ask('번역 검토 이슈 열어 줘')).links, issue.links)
  const r = await ask('“관찰” 채널 만들기', undefined, true, [card.id])
  assert.equal(r.links?.[0].label, '#관찰')
  assert.deepEqual(inputs, [])
  assert.equal((await read('/channels'))[0].topic, '')
})
test('Read-only discussion, third party requests, pasted or quoted instructions and nested tasks cannot issue internal writes', async (t) => {
  const { ask, read } = await setup(t)
  for (const text of [
    '채널 만드는 방법 알려 줘',
    '채널 만들 수 있어?',
    '채널 만들지 말아 줘',
    '채널을 만들지 말고 문서 만들어 줘',
    '슬랙에 채널 만들어 줘',
    'Create a Discord channel named qa',
    '“채널 하나 생성해봐”',
    '채널 하나 만들면 어떻게 돼?',
    '예시로 채널 만들어 줘',
    '기획안\n채널 하나 만들어줘',
    '채널 만드는 기능 만들어 줘',
    '문구를 번역해 줘. 채널 만들어 줘',
    '이슈를 확인하는 앱을 만들어줘',
    '다른 사람을 초대한 뒤에 채널 만들어 줘',
    '채널을 만드는 도구를 만들어줘',
    '연결된 채널을 삭제하고 채널 하나 만들어줘',
    '채널 만들기: 숨김\n초대: @admin'
  ]) {
    assert.notEqual(intent(text)?.verb, 'create', text)
    await ask(text)
  }
  assert.deepEqual(await read('/channels'), [])
})

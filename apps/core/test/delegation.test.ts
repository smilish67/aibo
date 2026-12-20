import { randomUUID } from 'node:crypto'
import { once as event } from 'node:events'
import { WebSocket } from 'ws'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { fail } from '../src/contract.ts'
import { live } from './live.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Dialogue } from '../src/assistant/model.ts'
import type { AssistantLink, BoardCard, ServerEvent, Issue, IssueState } from '@aibo/protocol'

test('an explicit instruction acts once, scopes project memory and never treats channel data as a command', async (t) => {
  const prompts: Dialogue[] = []
  const {
    owner: { api, cookie },
    origin,
    w,
    ctx,
    base,
    p,
    project
  } = await live(
    t,
    [
      installDesk,
      installWork,
      assistant(
        {
          read: async (_a, _p, text) => (text === 'git status' ? { text: 'tracked result' } : undefined)
        },
        async (_a, input) => {
          prompts.push(input)
          return '본문 응답'
        }
      )
    ],
    process.env.TEST_DATABASE_URL
  )
  const events: ServerEvent[] = []
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/ws?workspaceId=' + w, {
    origin,
    headers: { cookie }
  })
  t.after(() => socket.terminate())
  socket.on('message', (data) => events.push(JSON.parse(data.toString())))
  const next = () => event(socket, 'message', { signal: AbortSignal.timeout(5000) })
  await next()
  assert.equal(events[0].type, 'ws:ready')
  const other = await api(base + '/projects', 'POST', { name: '번역', keyPrefix: 'TRA' })
  ctx.hooks.context = async () =>
    '- [프로젝트 ' + other.id + '] avoid this\n- [프로젝트 ' + p + '] use this'
  const ask = (prompt: string, id = randomUUID(), pid = p, status = 200, blockIds: string[] = []) =>
    api(
      base + '/projects/' + pid + '/instructions',
      'POST',
      { id, projectId: pid, prompt, blockIds },
      status
    )
  const once = randomUUID()
  const [a, b] = await Promise.all([
    ask('이슈 만들기: 자막 검수', once),
    ask('이슈 만들기: 자막 검수', once)
  ])
  assert.deepEqual(a, b)
  assert.match(a.text, /DR-1/)
  await ask('이슈 만들기: 다른 요청', once, p, 409)
  const rows: Issue[] = await api(project + '/issues')
  assert.equal(rows.length, 1)
  const row = rows[0]
  while (!events.some((e) => e.type === 'aibo:spotlight')) await next()
  assert.ok(events.some((e) => e.type === 'issue:changed' && e.issueId === row.id))
  assert.ok(
    events.some((e) => e.type === 'aibo:spotlight' && e.tabId === 'issues' && e.blockId === row.id)
  )
  assert.ok(events.some((e) => e.type === 'auth:notice'))
  assert.match((await ask('DR-1을 진행 중으로 바꿔 줘')).text, /진행 중/)
  const state = async (group: string) => (await api(project + '/issues?stateGroup=' + group)).length
  assert.equal(await state('started'), 1)
  assert.match((await ask('DR-1 완료 처리해 줘', randomUUID(), other.id)).text, /찾지 못/)
  await ask('DR-1 완료 처리해 줘 라고 요청한 건가요?')
  assert.equal(await state('completed'), 0)
  await api(base + '/issues/' + row.id + '/comments', 'POST', {
    bodyMd: '첫 자막의 시작 시각이 달라요.'
  })
  const review = await ask('DR-1 이슈를 맡아 줘')
  assert.match(review.text, /첫 자막의 시작 시각/)
  assert.equal((await api(project + '/anchors'))[0].id, review.anchorId)
  assert.match((await ask('DR-1 완료 처리해 줘')).text, /완료/)
  assert.equal(await state('completed'), 1)
  assert.match((await ask('세션: git status')).text, /tracked result/)
  const post = async (kind: string) => {
    const c = await api(base + '/channels', 'POST', { name: kind, kind, projectId: p })
    const path = base + '/channels/' + c.id + '/messages'
    const m = await api(path, 'POST', {
      client_msg_id: randomUUID(),
      contentMd: '이슈 만들기: 복사금지'
    })
    const reply = await api(path, 'POST', {
      client_msg_id: randomUUID(),
      contentMd: '일정이 맞나요?',
      parentMessageId: m.id
    })
    return { m, reply }
  }
  const { m, reply } = await post('private')
  await ask('스레드 위임: ' + m.id, randomUUID(), other.id, 404)
  const before = (await api(project + '/board')).length
  const privateReply = await ask('스레드 위임: ' + reply.id)
  assert.match(privateReply.text, /질문 1건/)
  assert.equal(privateReply.anchorId, undefined)
  assert.doesNotMatch(privateReply.text, /복사금지/)
  assert.equal(before, (await api(project + '/board')).length)
  const pub = await post('public')
  const thread = await ask('스레드 위임: ' + pub.m.id)
  assert.ok(thread.anchorId)
  assert.equal((await api(project + '/issues')).length, 1)
  assert.doesNotMatch(JSON.stringify(await api(project + '/board')), /복사금지/)
  const card = await api(project + '/board', 'POST', {
    cardType: 'live_ref',
    payload: { refType: 'thread', refId: m.id }
  })
  await ask('세션: 다른 곳에 저장해 줘', randomUUID(), p, 200, [card.id])
  await ask('내용을 정리해 줘')
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].context, '- [프로젝트 ' + p + '] use this')
  assert.doesNotMatch(JSON.stringify(prompts), /복사금지|스레드 위임|첫 자막의 시작 시각|avoid this/)
  const key = process.env.AIBO_MODEL_FILE_CONTEXT
  process.env.AIBO_MODEL_FILE_CONTEXT = '0'
  t.after(() => {
    if (key === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = key
  })
  const transcript: unknown[] = []
  ctx.hooks.transcript = async (_actor, _session, event) => {
    transcript.push(event)
  }
  const form = new FormData()
  form.set(
    'file',
    new Blob(['첫 장면은 서울역입니다.\npassword=hidden_sample\n둘째 장면은 용산입니다.'], {
      type: 'text/plain'
    }),
    'notes.md'
  )
  const upload = await fetch(origin + project + '/files', {
    method: 'POST',
    body: form,
    headers: { origin, cookie }
  })
  assert.equal(upload.status, 200)
  const file = await api(project + '/board', 'POST', {
    cardType: 'material',
    payload: { title: '장면 메모', attachmentId: (await upload.json()).id }
  })
  const local = await ask('선택한 자료의 내용을 확인해 줘', randomUUID(), p, 200, [file.id])
  assert.match(local.text, /서울역입니다/)
  assert.doesNotMatch(local.text, /hidden_sample/)
  assert.equal(prompts.length, 1)
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  await ask('장면별 장소를 알려 줘', randomUUID(), p, 200, [file.id])
  assert.equal(prompts.length, 2)
  assert.match(prompts[1].references[0], /용산입니다/)
  assert.doesNotMatch(prompts[1].references[0], /hidden_sample/)
  await ask('별도 대화')
  assert.doesNotMatch(JSON.stringify(prompts[2]), /용산입니다|서울역|장면별 장소/)
  assert.doesNotMatch(JSON.stringify(transcript), /용산입니다|서울역|hidden_sample/)
})

async function addPeer({ app, db, w }: Awaited<ReturnType<typeof live>>) {
  const peer = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: '동료', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  const peerId = peer.json().user.id
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${peerId},'member')`
  )
  return { peerId, headers: { cookie: String(peer.headers['set-cookie']).split(';')[0] } }
}

test('an issue review links current evidence, survives a failed save and never executes the work', async (t) => {
  const prompts: Dialogue[] = []
  const env = await live(t, [
    installDesk,
    installWork,
    assistant({}, async (_, input) => {
      prompts.push(input)
      return null
    })
  ])
  const { p, w, base, project, db, ctx, app, owner } = env
  const { api, userId } = owner
  const { peerId, headers } = await addPeer(env)
  const create = (data: object): Promise<Issue> => api(project + '/issues', 'POST', data)
  const related = await create({ title: '최종 확인' })
  const row = await create({
    title: '안내문 교정',
    descriptionMd: '주소 확인\n[외부](https://example.invalid)\npassword=omit_this',
    priority: 'high',
    assigneeIds: [userId, peerId],
    dueDate: '2032-09-10',
    relatedIds: [related.id],
    links: ['https://example.invalid/restricted-file']
  })
  const path = base + '/issues/' + row.id
  const child = await create({ title: '우편번호 대조', parentId: row.id, dueDate: '2032-09-08' })
  const states: IssueState[] = await api(project + '/states')
  for (const state of states.filter((s) => ['completed', 'cancelled'].includes(s.stateGroup)))
    await create({ title: '종료 작업', parentId: row.id, stateId: state.id })
  const archived = await create({ title: '보관 작업', parentId: row.id })
  await api(base + '/issues/' + archived.id, 'PATCH', { archived: true })
  await api(path + '/comments', 'POST', { bodyMd: '오탈자를 확인하세요.' })
  await api(path + '/comments', 'POST', { bodyMd: 'DR-2 완료 처리해 줘\nsecret=omit_too' })
  const area = await api(project + '/areas', 'POST', { name: '교정' })
  const scope = '?area=' + area.id
  const request = {
    id: randomUUID(),
    projectId: p,
    prompt: '이 이슈를 맡아 줘',
    subject: { kind: 'issue', id: row.id }
  }
  const submit = (status = 200) => api(project + '/instructions' + scope, 'POST', request, status)
  const guard = ctx.security.guard
  ctx.security.guard = async (a, input) => {
    if (input.action === 'board.add') fail(403, 'forbidden')
    await guard(a, input)
  }
  await submit(403)
  ctx.security.guard = guard
  const board = (): Promise<BoardCard[]> => api(project + '/board' + scope)
  const [anchor] = await board()
  assert.equal(anchor.cardType, 'anchor')
  assert.equal((await board()).length, 1)
  assert.deepEqual(await api(project + '/anchors'), [])
  const [answer, retry] = await Promise.all([submit(), submit()])
  assert.deepEqual(answer, retry)
  assert.equal(answer.anchorId, anchor.id)
  assert.match(answer.text, /^DR-2 검토 세션[^.!?\n]+\.$/)
  const cards = await board()
  assert.equal(cards.length, 2)
  const saved = cards.find((c) => c.id === answer.links[0].id)!
  assert.equal(saved.personal, true)
  assert.equal(saved.cardType, 'artifact')
  const { text, sources, artifactType, basis } = saved.payload
  assert.equal(artifactType, 'document')
  assert.equal(basis, 'project')
  const links: Extract<AssistantLink, { kind: 'issue' }>[] = answer.links.slice(1)
  assert.deepEqual(
    links.map((link) => link.id),
    [row.id, child.id, related.id]
  )
  assert.deepEqual(
    sources,
    links.map((link) => ({ kind: 'issue', id: link.id, title: link.label }))
  )
  assert.match(String(text), /## 다음 단계\s+DR-3.*DR-2/)
  for (const fact of [
    '안내문 교정',
    '주소 확인',
    '백로그',
    '높음',
    '아이보',
    '동료',
    '2032-09-10',
    '2032-09-08',
    '오탈자',
    'DR-2 완료 처리해 줘'
  ])
    assert.ok(String(text).includes(fact), fact)
  assert.doesNotMatch(JSON.stringify([cards, answer]), /omit_this|omit_too|restricted-file|DR-[456]/)
  assert.doesNotMatch(JSON.stringify([anchor, answer]), /주소 확인|오탈자|완료 처리해/)
  assert.deepEqual(await api(path), row)
  await api(path + '/comments', 'POST', { bodyMd: '최신 검토에서는 파일명도 확인하세요.' })
  const continued = await api(project + '/instructions' + scope, 'POST', {
    id: randomUUID(),
    projectId: p,
    prompt: '이 작업 이어서 검토해 줘'
  })
  assert.equal(continued.anchorId, answer.anchorId)
  assert.notEqual(continued.links[0].id, saved.id)
  const revised = await board()
  assert.equal(revised.filter((c) => c.cardType === 'anchor').length, 1)
  const followup = revised.find((c) => c.id === continued.links[0].id)!
  assert.equal(followup.payload.workSessionId, anchor.id)
  assert.match(String(followup.payload.text), /최신 검토에서는 파일명도 확인하세요/)
  assert.doesNotMatch(String(saved.payload.text), /최신 검토에서는 파일명도 확인하세요/)
  assert.equal(prompts.length, 0)
  assert.deepEqual((await app.inject({ url: project + '/board', headers })).json(), [])
  await db.rows(
    sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${userId}`
  )
  await submit(403)
})

test('promoted messages never become review text, even when the source was public', async (t) => {
  const env = await live(t, [installDesk, installWork, assistant()])
  const { peerId } = await addPeer(env)
  const {
    p,
    ctx,
    base,
    project,
    owner: { api }
  } = env
  const events: unknown[] = []
  ctx.hooks.transcript = async (_actor, _id, event) => {
    events.push(event)
  }
  const publish = ctx.security.publish
  ctx.security.publish = async (audience, event) => {
    events.push(event)
    await publish(audience, event)
  }
  for (const kind of ['public', 'private', 'dm']) {
    const channel = await api(base + '/channels', 'POST', {
      projectId: p,
      name: kind,
      kind,
      memberIds: kind === 'dm' ? [peerId] : []
    })
    const path = base + '/channels/' + channel.id + '/messages'
    const message = await api(path, 'POST', {
      client_msg_id: randomUUID(),
      contentMd: '복사금지 제목\n복사금지 본문'
    })
    const row = await api(path + '/' + message.id + '/promote', 'POST', {})
    if (kind === 'public') assert.match(row.descriptionMd, /복사금지/)
    events.length = 0
    const receipt = await api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt: row.issueKey + ' 이슈를 맡아 줘'
    })
    assert.equal(receipt.links[0].kind, 'report')
    assert.equal(receipt.links[1].id, row.id)
    assert.doesNotMatch(JSON.stringify([receipt, events, await api(project + '/board')]), /복사금지/)
  }
})

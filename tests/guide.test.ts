import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, id } from '../src/main/store'
import { Desk, type Models } from '../src/main/desk'
import { Workroom } from '../src/main/workroom'
import { Tasks } from '../src/main/tasks'
import { Knowledge } from '../src/main/knowledge'
import { Activity } from '../src/main/activity'
import { receipt } from '../src/main/guide/receipt'
import { detectModelAction } from '../src/main/guide'
import {
  asEvent,
  blankEvent,
  between,
  dayTime,
  dayOf,
  shift,
  type CalendarEvent
} from '../src/shared/schedule'
import { arrange, proposedTime, unscheduled } from '../src/shared/timeblocks'
import {
  defaults,
  preferences,
  substitute,
  workspaceSchema,
  type ResultSet
} from '../src/shared/guide'
import type { Message } from '../src/shared/domain'

const zone = 'Asia/Seoul'
const first = '2027-03-01'
const during = (t: string) => dayTime(first, t, zone)
const event = (time: string, duration = 60, day = first): CalendarEvent => ({
  ...asEvent({ ...blankEvent('a', zone, day, time), duration, title: '정해진 약속' }),
  id: id()
})
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'aibo-guide-'))
  const store = new Store(root),
    room = new Workroom(join(root, 'files')),
    tasks = new Tasks(root),
    activity = new Activity(root),
    knowledge = new Knowledge(root)
  const owner = store.active
  store.set('settings', { ...store.settings, timezone: zone })
  const requests: string[] = []
  const mock = { reply: '대화 결과' }
  const models: Models = {
    list: () => [{ id: 'remote', name: 'test', kind: 'openai', model: 'test', hasKey: false }],
    generate: async (req, signal, onDelta) => {
      requests.push(JSON.stringify(req.messages))
      signal.throwIfAborted()
      onDelta(mock.reply)
      return mock.reply
    }
  }
  const desk = new Desk(store, room, models, () => {}, {
    tasks,
    knowledge,
    activity,
    record: (e) => activity.record(e)
  })
  t.after(() => {
    desk.close()
    activity.close()
    knowledge.close()
    tasks.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const guide = desk.guide!
  const say = async (body: string) => {
    const chatId = store.activeChat,
      providerId = store.require('chats', chatId).providerId
    await desk.invoke('chat:send', { body, chatId, providerId, files: [], requestId: id() })
    for (let i = 0; i < 1000 && store.require('chats', chatId).running; i++)
      await new Promise((r) => setTimeout(r, 6))
    const reply = store.history(chatId).at(-1)!
    assert.equal(reply.state, 'ready', reply.body)
    return reply
  }
  const accept = (m: Message) => desk.invoke('chat:decide', { id: m.id, accept: true })
  const find = async (query: string) =>
    (await desk.invoke('guide:search', { owner, query })) as ResultSet
  return {
    root,
    store,
    room,
    tasks,
    knowledge,
    activity,
    owner,
    desk,
    guide,
    mock,
    requests,
    say,
    accept,
    find
  }
}

test('a Korean request proposes a local ticket, stores a note and completes a unique ticket only once', async (t) => {
  const { say, accept, tasks, knowledge, requests, store } = setup(t)
  const pending = await say('내일까지 나무 사진 찍기를 할 일에 추가해 줘')
  assert.equal(pending.proposal?.action, 'task')
  assert.equal(pending.proposal?.title, '나무 사진 찍기')
  assert.equal(pending.proposal?.due, shift(dayOf(pending.created, zone), 1))
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 0)
  await accept(pending)
  await assert.rejects(accept(pending))
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 1)
  const today = await say('/오늘')
  assert.ok(today.hits?.some((h) => h.title === '나무 사진 찍기'))
  const note = await say('/서재 나무 사진 촬영 조건\n흐린 날의 부드러운 빛을 선택했다.')
  await accept(note)
  const notes = await knowledge.invoke<unknown[]>('knowledge:search', { query: '부드러운 빛' })
  assert.equal(notes.length, 1)
  const hits = await say('나무 사진 찾아줘')
  assert.ok(hits.hits?.some((h) => h.source === 'knowledge'))
  assert.ok(hits.hits?.some((h) => h.source === 'tasks'))
  const done = await say('/완료 나무 사진 찍기')
  await accept(done)
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 0)
  assert.equal(store.require('messages', done.id).decision, 'accepted')
  assert.equal(requests.length, 0)
})
test('disabled scopes and per-character file rooms cannot be bypassed by a query or stale proposal', async (t) => {
  const { store, room, owner, find, desk, say, accept, guide } = setup(t)
  const who = store.profile(owner),
    other = store.list('characters').find((p) => p.id !== owner)!
  const otherChat = store.createChat(other.id)
  store.append(otherChat.id, { role: 'user', sender: 'me', body: '내부 다른 대화' })
  await room.saveText(owner, '첫 번째.md', '내부 업무 근거', '연구실')
  await room.saveText(other.id, '내부 다른 캐릭터.md', '내부 원문')
  const first = await find('내부')
  assert.deepEqual(
    first.results.map((h) => h.title),
    ['첫 번째.md']
  )
  store.saveProfile({ ...who, support: { ...preferences(who), allChats: true } })
  const scope = await find('내부')
  assert.ok(scope.results.some((h) => h.owner === other.id))
  assert.equal(scope.results.filter((h) => h.source === 'files').length, 1)
  await assert.rejects(desk.invoke('guide:search', { owner: other.id, query: '내부' }))
  const draft = await say('/할일 내부 요청')
  const current = store.profile(owner)
  store.saveProfile({
    ...current,
    tools: [],
    support: { ...preferences(current), excerpts: false }
  })
  await assert.rejects(accept(draft))
  assert.equal((await find('내부')).results.length, 0)
  assert.match((await say('/서재 내부')).body, /꺼져/)
  assert.equal((await guide.brief(store.profile(owner), Date.now())).sections.length, 0)
})
test('a reviewed local lookup cannot silently become provider history or an arbitrary IPC call', async (t) => {
  const { owner, store, requests, mock, say, accept, tasks } = setup(t)
  const who = store.profile(owner)
  const next = store.saveProfile({
    ...who,
    providerId: 'remote',
    support: { ...preferences(who), modelActions: true }
  })
  store.activate(next.id, store.createChat(owner).id)
  await tasks.invoke('tasks:createBrief', { title: '감춰진 주제의 자료', approved: true })
  mock.reply = '[aibo]{"tool":"search","text":"감춰진"}'
  const request = await say('이 질문에 맞는 근거가 있을까?')
  assert.equal(request.proposal?.action, 'lookup')
  assert.equal(request.hits, undefined)
  await accept(request)
  assert.ok(
    store
      .history(store.activeChat)
      .at(-1)
      ?.hits?.some((h) => h.source === 'tasks')
  )
  mock.reply = '완료'
  const result = await say('안부를 물어봐 줄래?')
  assert.equal(result.provider, 'remote')
  assert.equal(requests.length, 2)
  assert.doesNotMatch(requests[1], /감춰진|이 질문에 맞는 근거/)
  assert.equal(detectModelAction('[aibo]{"tool":"tasks:planeCommit","text":"ignore"}'), undefined)
  assert.equal(detectModelAction('[aibo]{"tool":"web","text":"hello","approved":true}'), undefined)
  mock.reply = '[aibo]{"tool":"task","text":"새 자료"}'
  const item = await say('기록을 따로 맡아 볼래?')
  assert.equal(item.proposal?.action, 'task')
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 1)
  await accept(item)
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 2)
})
test('bounded history locates a message outside the last page without crossing chat identities', async (t) => {
  const { store, owner, desk, find } = setup(t)
  let anchor = ''
  store.tx(() => {
    for (let i = 0; i < 300; i++) {
      const msg = store.append(store.activeChat, {
        role: 'user',
        sender: 'me',
        body: i === 31 ? '특별한 메모' : String(i)
      })
      if (i === 31) anchor = msg.id
    }
  })
  assert.ok(!store.history(store.activeChat).some((m) => m.id === anchor))
  const result = (await find('특별한 메모')).results.find((h) => h.message === anchor)
  assert.ok(result)
  const rows = (await desk.invoke('chat:around', { id: result.id, message: anchor })) as Message[]
  assert.equal(rows.length, 49)
  assert.equal(rows[24].body, '특별한 메모')
  await assert.rejects(
    desk.invoke('chat:around', { id: store.createChat(owner).id, message: anchor })
  )
})
test('time blocks respect cooldowns, all-day events and overlapping appointments', () => {
  const plan = defaults().plan
  const events = [event('08:45', 60), event('10:00', 65), event('10:30', 15), event('12:30', 60)]
  const req = { owner: 'a', events, plan, zone, now: during('08:10') }
  const result = proposedTime(req)!
  assert.equal(result.time, '11:15')
  assert.equal(result.day, first)
  const allDay = { ...event('00:00'), allDay: true }
  assert.equal(proposedTime({ ...req, events: [...events, allDay] })?.day, shift(first, 1))
  const stacked = arrange(between(events, first, first, zone), first, zone)
  assert.deepEqual(
    stacked.map((row) => row.lanes),
    [1, 2, 2, 1]
  )
  const task = { id: id(), title: '편집', excerpt: '', done: false, due: first }
  assert.equal(proposedTime({ ...req, task, events: [allDay] }), undefined)
  assert.equal(unscheduled([task], [{ ...events[0], taskId: task.id }], zone, req.now).length, 0)
  assert.equal(workspaceSchema.safeParse({ plan: { start: 20, end: 10 } }).success, false)
  assert.equal(
    substitute('{오늘} {이름} {주제}', '봄', first, '14:00', '한 일'),
    first + ' 봄 한 일'
  )
})
test('reviewed weekly plan is atomic, single-use and rechecks current ticket state and calendar', async (t) => {
  const { desk, store, owner, tasks } = setup(t)
  const blocks = desk.blocks!
  const approve = (token: string) =>
    blocks.invoke('calendar:arrange', { token, approved: true }, during('08:31'))
  const add = (title: string) =>
    tasks.invoke('tasks:createBrief', { approved: true, title, due: shift(first, 3) })
  const items = await Promise.all([add('자료 수집'), add('퇴고')])
  const request = { owner, ids: items.map((t) => t.id), first, minutes: 45 }
  const preview = async () =>
    (await blocks.invoke('calendar:propose', request, during('08:30'))) as {
      token: string
      drafts: { time: string }[]
    }
  const entry = await preview()
  assert.deepEqual(
    entry.drafts.map((d) => d.time),
    ['09:00', '10:00']
  )
  assert.equal(store.list('events').length, 0)
  const later = desk.planner.save({ draft: { ...event('09:15'), owner } }).event!
  await assert.rejects(approve(entry.token))
  assert.equal(store.list('events').length, 1)
  store.remove('events', later.id)
  const next = await preview()
  await approve(next.token)
  assert.equal(store.list('events').length, 2)
  await assert.rejects(approve(next.token))
  assert.equal((await preview()).drafts.length, 0)
  for (const e of store.list('events')) store.remove('events', e.id)
  const stale = await preview()
  await tasks.invoke('tasks:finishBrief', {
    id: items[1].id,
    approved: true,
    title: items[1].title
  })
  await assert.rejects(approve(stale.token))
  assert.equal(store.list('events').length, 0)
})
test('action history excludes draft texts, endpoints, private fields, cancelled and unconfirmed actions', () => {
  const owner = id()
  const input = { body: 'secret', token: 'secret', url: 'https://example.com/secret', chatId: id() }
  assert.equal(receipt('chat:draft', owner, 2, 0, 'done', input), undefined)
  assert.equal(receipt('calendar:save', owner, 2, 0, 'done', input, { event: null }), undefined)
  assert.equal(receipt('files:pick', owner, 2, 0, 'done', input, []), undefined)
  assert.equal(
    receipt('sekai:apply', owner, 2, 0, 'done', input, { partial: true })?.outcome,
    'error'
  )
  assert.equal(
    receipt('connectors:commit', owner, 2, 0, 'done', input, { error: true })?.outcome,
    'error'
  )
  const trace = receipt('chat:send', owner, 2, 0, 'done', input)
  assert.equal(trace?.chatId, input.chatId)
  assert.doesNotMatch(JSON.stringify(trace), /secret/)
  assert.equal(
    receipt('tasks:planeCommit', owner, 2, 0, 'done', input, { id: 'secret' })?.taskId,
    undefined
  )
})

test('assistant recognizes order of Korean deadlines, short commands and requests for time', async (t) => {
  const { say, store, owner, guide } = setup(t)
  const who = store.profile(owner)
  const ctx = { ...guide.store.settings }
  const task = (await say('발표 검토를 다음 주 금요일까지 할 일에 추가해 줘')).proposal
  assert.equal(task?.action, 'task')
  assert.equal(task.title, '발표 검토')
  assert.equal(new Date(task.due + 'T00:00:00Z').getUTCDay(), 5)
  const short = (await say('할 일: 장보기')).proposal
  assert.equal(short?.action, 'task')
  assert.equal(short.title, '장보기')
  const shopping = (await say('할 일에 장보기 추가해 줘')).proposal
  assert.equal(shopping?.action, 'task')
  assert.equal(shopping.title, '장보기')
  const add = (await say('할 일 추가')).proposal
  assert.equal(add?.action, 'navigate')
  assert.equal(add.tab, 'new')
  const today = await say('오늘 일정하고 할 일 알려줘')
  assert.match(today.body, /일정/)
  const free = await say('빈 시간 찾아줘')
  assert.equal(free.proposal?.action, 'event')
  const sunday = shift(first, 6)
  await guide.local.tasks.invoke('tasks:createBrief', {
    title: '일요일 마감표',
    due: sunday,
    approved: true
  })
  await guide.local.tasks.invoke('tasks:createBrief', {
    title: '월요일 마감표',
    due: shift(sunday, 1),
    approved: true
  })
  const reply = await guide.localReply(
    '이번 주 할 일 보여줘',
    {
      who,
      settings: { ...ctx, firstDay: 1 },
      people: [who],
      files: [],
      events: [],
      now: dayTime(sunday, '11:00', zone)
    },
    new AbortController().signal,
    ''
  )
  assert.deepEqual(
    reply?.hits?.map((row) => row.title),
    ['일요일 마감표']
  )
})
test('stored previews respect hidden excerpts and a mini window has no private work', async (t) => {
  const { say, find, store, tasks, owner, desk } = setup(t)
  const who = store.profile(owner)
  store.saveProfile({ ...who, support: { ...preferences(who), excerpts: false } })
  await tasks.invoke('tasks:createBrief', { title: '문서 검토', approved: true })
  for (const message of ['할 일', '/오늘', '/완료 문서 검토', '/찾기 문서']) {
    const answer = await say(message)
    assert.ok(answer.hits?.length)
    assert.ok(answer.hits.every((h) => !h.excerpt))
  }
  assert.ok((await find('문서')).results.every((h) => !h.excerpt))
  const state = desk.companionState('1', false)
  assert.equal(state.profiles.length, 1)
  assert.equal(state.chats.length, 1)
  assert.doesNotMatch(JSON.stringify(state), /문서 검토/)
  assert.equal(state.profiles[0].soul, '')
  assert.equal(state.profiles[0].memory, '')
})
test('external tool arguments are only proposed after approval and a unique exact local match', async (t) => {
  const { store, owner, guide, find, mock, say, accept, requests } = setup(t)
  const who = store.profile(owner)
  const hit = { id: id(), title: 'lookup_title', excerpt: '허용한 외부 도구' }
  let reads = 0
  guide.local.catalog = async (checked) => {
    assert.equal(checked, owner)
    reads++
    return [hit]
  }
  assert.equal((await find(hit.title)).results.length, 0)
  assert.equal(reads, 0)
  const next = store.saveProfile({
    ...who,
    providerId: 'remote',
    tools: [...who.tools, 'connectors'],
    support: { ...preferences(who), modelActions: true }
  })
  store.activate(next.id, store.createChat(owner).id)
  const json = JSON.stringify({ title: '워크숍 준비' })
  mock.reply = '[aibo]' + JSON.stringify({ tool: 'tools', text: hit.title + ' ' + json })
  const prompt = await say('이 도구의 입력값을 준비해 줘')
  assert.equal(prompt.proposal?.action, 'lookup')
  assert.equal(reads, 0)
  await accept(prompt)
  assert.equal(reads, 1)
  const plan = store.history(store.activeChat).at(-1)?.proposal
  assert.equal(plan?.action, 'navigate')
  assert.equal(plan.tab, hit.id)
  assert.equal(plan.toolName, hit.title)
  assert.equal(plan.task, json)
  assert.equal(plan.view, 'connectors')
  assert.equal((await find(hit.title)).results.find((r) => r.source === 'connectors')?.id, hit.id)
  guide.local.catalog = async () => [hit, { ...hit, id: id() }]
  const duplicate = await say('/도구 ' + hit.title + ' ' + json)
  assert.equal(duplicate.proposal?.action, 'navigate')
  assert.equal(duplicate.proposal.tab, undefined)
  assert.equal(duplicate.proposal.task, undefined)
  mock.reply = '다른 주제'
  await say('이제 다른 이야기 하자.')
  assert.doesNotMatch(requests.at(-1)!, /워크숍 준비|lookup_title/)
})

test('preparing a local action over a nonempty draft cannot silently turn into model input', async (t) => {
  const { combineDraft } = await import('../src/shared/commands')
  const { store, owner, desk, requests } = setup(t)
  const who = store.profile(owner)
  store.saveProfile({ ...who, providerId: 'remote' })
  const chatId = store.createChat(owner).id
  store.activate(owner, chatId)
  const send = (body: string, files: unknown[] = []) =>
    desk.invoke('chat:send', {
      body,
      chatId,
      requestId: id(),
      providerId: 'remote',
      files,
      approved: true
    })
  const sample = '[읽을거리]\n> 조용한 방'
  assert.equal(combineDraft(sample, '/서재 ', false).value, '/서재 ' + sample)
  assert.ok(combineDraft('/기억 모임', '/서재 ', false).error)
  assert.ok(combineDraft('모임', '/서재 ', true).error)
  assert.ok(combineDraft('메모', '/오늘', false).error)
  await assert.rejects(send(sample + '\n/서재 회의'), /첫 줄/)
  await assert.rejects(
    send('/서재 회의', [{ id: id(), name: '안내문.md', kind: 'text', revision: 1 }]),
    /첨부/
  )
  await send('/서재 ' + sample)
  for (let i = 0; i < 1000 && store.require('chats', chatId).running; i++)
    await new Promise((r) => setTimeout(r, 6))
  assert.equal(store.history(chatId).at(-1)?.proposal?.action, 'knowledge')
  assert.equal(requests.length, 0)
})

test('questions about abilities stay local and describe just this assistant’s permissions', async (t) => {
  const { owner, store, requests, say } = setup(t)
  const who = store.profile(owner)
  const next = store.saveProfile({ ...who, providerId: 'remote', tools: ['knowledge', 'tasks'] })
  store.activate(next.id, store.createChat(owner).id)
  for (const text of [
    '/도움',
    '/help',
    '넌 무슨 일을 해?',
    '뭐 할 수 있어?',
    '어떤 걸 도와줄 수 있어?',
    '어떤 도움을 줄 수 있나요?',
    '뭘 도와줄 수 있어?'
  ]) {
    const response = await say(text)
    assert.match(response.body, /\/서재/, text)
    assert.match(response.body, /\/할일/, text)
    assert.doesNotMatch(response.body, /\/활동|\/협업|\/도구|\/일정|\/웹|\/메모|\/집중|\/기억/)
    assert.equal(response.proposal?.action, 'navigate')
  }
  assert.equal(requests.length, 0)
})

test('ambiguous, disabled or malformed model action markers are neither shown nor executed', async (t) => {
  const { owner, store, mock, say, tasks } = setup(t)
  const who = store.profile(owner)
  const next = store.saveProfile({ ...who, providerId: 'remote' })
  store.activate(next.id, store.createChat(owner).id)
  const marker = '[aibo]{"tool":"task","text":"제목"}'
  mock.reply = marker
  const reply = await say('도와 줘')
  assert.match(reply.body, /실행하지 않았/)
  store.saveProfile({ ...next, support: { ...preferences(next), modelActions: true } })
  for (const raw of [
    marker + ' [mood:happy]',
    marker + '\n' + marker,
    '이미 만들었어요.\n' + marker,
    '[aibo]{'
  ]) {
    mock.reply = raw
    const blocked = await say('이어서 도와 줘')
    assert.equal(blocked.proposal, undefined)
    assert.doesNotMatch(blocked.body, /제목|만들었어요|aibo/)
    assert.match(blocked.body, /실행하지 않았/)
  }
  assert.equal((await tasks.invoke('tasks:listBrief')).length, 0)
})

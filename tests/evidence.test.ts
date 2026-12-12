import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Activity } from '../src/main/activity'
import { Desk } from '../src/main/desk'
import { Knowledge } from '../src/main/knowledge'
import { Tasks } from '../src/main/tasks'
import { Workroom } from '../src/main/workroom'
import { Store, id } from '../src/main/store'
import { WorkIndex } from '../src/main/guide/search'
import { Evidence } from '../src/main/guide/evidence'
import { asEvent, blankEvent } from '../src/shared/schedule'
import { newDraft, type LocalNote } from '../src/shared/knowledge'
import {
  canCite,
  type EvidenceItem,
  type EvidencePreview,
  type EvidenceResult
} from '../src/shared/evidence'
import { preferences, sources, type Hit, type Source } from '../src/shared/guide'
import type { TaskWorkspace } from '../src/shared/tasks'
import type { ActivityHit } from '../src/shared/activity'

test('Desk keeps source links local to the exact owner and file version, and requires explicit attachment consent', async (t) => {
  const f = fixture(t)
  const { items } = await records(f)
  const { store, owner, room, guide } = f
  const prompts: string[] = []
  const desk = new Desk(
    store,
    room,
    {
      list: () => [{ id: 'mock', name: 'test', kind: 'openai', model: 'test', hasKey: false }],
      generate: async ({ messages }) => {
        prompts.push(JSON.stringify(messages))
        return '합성 답변'
      }
    },
    () => {},
    guide.local
  )
  try {
    store.saveProfile({ ...store.profile(owner), providerId: 'mock' })
    const chatId = store.activate(owner, store.createChat(owner).id).id
    const p = (await desk.invoke('evidence:prepare', {
      owner,
      items: [items[2], items[3], items[5]]
    })) as EvidencePreview
    const { file, hits } = (await desk.invoke('evidence:save', {
      owner,
      approved: true,
      token: p.token
    })) as EvidenceResult
    assert.equal(prompts.length, 0)
    const expected = hits.map((hit) => ({ ...hit, excerpt: '' }))
    assert.deepEqual(store.links(owner, [file]), expected)
    assert.deepEqual(store.links(owner, [file, file]), expected)
    assert.equal(store.links(id(), [file]), undefined)
    assert.equal(store.links(owner, [{ ...file, revision: 2 }]), undefined)
    const submit = {
      chatId,
      requestId: id(),
      files: [file],
      providerId: 'mock',
      body: '자료의 근거를 정리해 줘'
    }
    await assert.rejects(desk.invoke('chat:send', submit), /공유/)
    assert.equal(prompts.length, 0)
    const input = (await desk.invoke('chat:send', { ...submit, approved: true })) as string
    for (let i = 0; i < 500 && store.require('chats', chatId).running; i++)
      await new Promise((resolve) => setTimeout(resolve, 5))
    const saved = store.require('messages', input)
    assert.deepEqual(saved.references, expected)
    assert.equal(prompts.length, 1)
    assert.match(prompts[0], /마이크 대신 가까이/)
    assert.doesNotMatch(prompts[0], /끝의 비공개|주변 대화|감춘 개인 메모/)
    for (const hit of hits) assert.ok(!prompts[0].includes(hit.id))
  } finally {
    desk.close()
  }
})

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'aibo-evidence-'))
  const store = new Store(':memory:'),
    room = new Workroom(join(root, 'files'))
  const tasks = new Tasks(':memory:'),
    knowledge = new Knowledge(root),
    activity = new Activity(root)
  const calls: string[] = []
  const restrict = (
    name: string,
    source: { invoke: (op: string, data: unknown) => Promise<unknown> }
  ) => ({
    invoke(op: string, data: unknown) {
      calls.push(op)
      assert.equal(op, name + ':search', 'only public local search projections are allowed')
      return source.invoke(op, data)
    }
  })
  const guide = new WorkIndex(store, room, {
    tasks: restrict('tasks', tasks),
    knowledge: restrict('knowledge', knowledge),
    activity: restrict('activity', activity),
    catalog: async () => {
      calls.push('forbidden')
      throw Error('no connectors')
    }
  })
  const evidence = new Evidence(guide)
  const owner = store.active
  const chatId = store.activeChat
  const prepare = (...items: EvidenceItem[]) =>
    evidence.invoke<EvidencePreview>('evidence:prepare', { owner, items })
  const save = (p: EvidencePreview) =>
    evidence.invoke<EvidenceResult>('evidence:save', { owner, approved: true, token: p.token })
  const support = (excerpts = true, allChats = false) => {
    const who = store.profile(owner)
    store.saveProfile({ ...who, support: { ...preferences(who), excerpts, allChats } })
  }
  t.after(() => {
    evidence.close()
    activity.close()
    tasks.close()
    knowledge.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    root,
    owner,
    chatId,
    store,
    room,
    tasks,
    knowledge,
    activity,
    guide,
    evidence,
    prepare,
    save,
    support,
    calls
  }
}
const item = (source: Source, ident: string, query = '', message?: string): EvidenceItem => ({
  id: ident,
  source,
  query,
  message
})
async function records(f: ReturnType<typeof fixture>) {
  const { owner, chatId, store, activity, room, knowledge, tasks } = f
  const now = Date.now()
  const message = store.append(chatId, {
    sender: 'me',
    role: 'user',
    body: '선택 메시지에만 포함한 문구'
  })
  store.append(chatId, { sender: owner, role: 'assistant', body: '주변 대화 감추기' })
  const visible = {
    ...newDraft(),
    title: '관객 결정',
    body: '마이크 대신 가까이 앉아요. '.repeat(35) + '끝의 비공개 문단'
  }
  const note = await knowledge.invoke<LocalNote>('knowledge:save', { draft: visible })
  const hidden = await knowledge.invoke<LocalNote>('knowledge:save', {
    draft: { ...visible, private: true, body: '검색에서 감춘 개인 메모' }
  })
  const file = await room.saveText(
    owner,
    '무대.md',
    '초록색 피아노 <script> ![그림](fake)\n## 나머지' + '가'.repeat(350) + '끝 문장'
  )
  const task = await tasks.invoke('tasks:createBrief', { title: '리허설 예약', approved: true })
  const meeting = store.put('events', {
    ...asEvent({
      ...blankEvent(owner, 'Asia/Seoul', '2028-09-01', '12:00'),
      title: '회의',
      notes: '리허설 준비'
    }),
    id: id(),
    rev: 1
  })
  const focus = store.put('focus', {
    id: id(),
    owner,
    title: '개인 연습',
    minutes: 15,
    started: now,
    until: now + 900000
  })
  const job = store.put('jobs', {
    id: id(),
    owner,
    chatId,
    members: [owner],
    brief: '여름 전시 홍보',
    mode: 'relay',
    files: [],
    consent: false,
    created: now,
    updated: now,
    run: 1,
    state: 'done',
    steps: [
      {
        id: id(),
        characterId: owner,
        providerId: 'local',
        name: '보리',
        role: '기획',
        body: '공연 전 조명 점검',
        state: 'done'
      }
    ]
  })
  activity.record({
    op: 'tasks:save',
    owner,
    at: now,
    duration: 30,
    outcome: 'done',
    taskId: task.id
  })
  const [entry] = (await activity.invoke('activity:search', {
    query: '',
    limit: 1
  })) as ActivityHit[]
  const items = [
    item('team', job.id, '조명'),
    item('files', file.id, '무대'),
    item('knowledge', note.id, '관객'),
    item('chats', chatId, '선택 메시지', message.id),
    item('schedule', meeting.id, '회의'),
    item('tasks', task.id, '리허설'),
    item('activity', entry.id),
    item('focus', focus.id, '연습')
  ]
  return { items, message, note, visible, hidden, file, task, meeting, job, entry, focus }
}
test('eight selected local results produce a bounded exact preview and one approved copy in the same order', async (t) => {
  const f = fixture(t),
    { items, file } = await records(f)
  const p = await f.prepare(...items)
  assert.ok(p.expires > Date.now())
  assert.equal(p.hits.length, 8)
  assert.ok(p.body.length < 5000)
  assert.deepEqual(await f.room.list(f.owner), [file])
  for (const [i, hit] of p.hits.entries()) {
    assert.ok(canCite(hit))
    const selected = items[i]
    const raw = await f.guide.search(f.store.profile(f.owner), selected.query, selected.source, 50)
    assert.deepEqual(
      hit,
      raw.results.find((row) => row.id === selected.id)
    )
    assert.ok(p.body.includes('## [' + (i + 1) + '] ' + sources[hit.source]))
    assert.ok(!p.body.includes(selected.id))
  }
  assert.match(p.body, /초록색 피아노/)
  assert.match(p.body, /공연 전 조명 점검/)
  assert.doesNotMatch(p.body, /주변 대화|끝 문장|감춘 개인 메모|끝의 비공개|<script>|!\[그림\]/)
  const expected = structuredClone(p)
  p.body = 'forged'
  p.hits[0].title = 'forged'
  const result = await f.save(p)
  assert.deepEqual(result.hits, expected.hits)
  assert.equal(await f.room.readText(f.owner, result.file.id, result.file.revision), expected.body)
  const saved = (await f.room.list(f.owner)).find((x) => x.id === result.file.id)!
  assert.equal(saved.group, '참고 자료')
  assert.equal(saved.kind, 'text')
  assert.match(saved.name, /\.md$/)
  await assert.rejects(f.save(p))
  assert.equal((await f.room.list(f.owner)).length, 2)
  assert.ok(f.calls.every((op) => /^(tasks|knowledge|activity):search$/.test(op)))
})

test('no excerpts means titles only, no additional file read and no private card or adjacent message', async (t) => {
  const f = fixture(t),
    { items, hidden, message } = await records(f)
  f.support(false)
  const read = t.mock.method(f.room, 'readText', async () => {
    throw Error('forbidden')
  })
  const p = await f.prepare(...items)
  assert.ok(p.hits.every((hit) => hit.excerpt === ''))
  assert.doesNotMatch(p.body, /^>|초록색|공연 전 조명|마이크 대신|주변 대화|감춘 개인 메모/m)
  await f.save(p)
  assert.equal(read.mock.callCount(), 0)
  await assert.rejects(f.prepare(item('knowledge', hidden.id, '관객')))
  await assert.rejects(f.prepare(item('chats', f.chatId, '주변 대화', message.id)))
  await assert.rejects(f.prepare(item('chats', f.chatId, '선택 메시지')))
  await assert.rejects(f.prepare(item('files', items[1].id, '초록색')))
})

test('a same-looking excerpt cannot cover a new revision, hidden entry or a replacement at the original path', async (t) => {
  const f = fixture(t),
    { items, visible, note, job, meeting, message, file, entry, focus } = await records(f)
  const first = await f.prepare(items[1], items[2])
  const updated = await f.knowledge.invoke<LocalNote>('knowledge:save', {
    id: note.id,
    revision: note.revision,
    draft: { ...visible, body: visible.body + ' 바뀐 마지막 문단' }
  })
  await assert.rejects(f.save(first), /출처/)
  const next = await f.prepare(items[2])
  assert.equal(next.hits[0].excerpt, first.hits[1].excerpt)
  await f.knowledge.invoke('knowledge:save', {
    id: note.id,
    revision: updated.revision,
    draft: { ...visible, private: true }
  })
  await assert.rejects(f.save(next))
  const schedule = await f.prepare(items[4])
  f.store.put('events', { ...meeting, rev: 2, duration: 120 })
  await assert.rejects(f.save(schedule))
  const team = await f.prepare(items[0])
  f.store.put('jobs', { ...job, run: 2 })
  await assert.rejects(f.save(team))
  const selected = await f.prepare(items[3])
  f.store.put('messages', { ...message, state: 'stopped' })
  await assert.rejects(f.save(selected))
  const taskOffer = await f.prepare(items[5])
  const item = ((await f.tasks.invoke('tasks:get')) as TaskWorkspace).tasks[0]
  await f.tasks.invoke('tasks:move', { id: item.id, rev: item.rev, column: item.column })
  await assert.rejects(f.save(taskOffer))
  const activity = await f.prepare(items[6])
  await f.activity.invoke('activity:hide', { id: entry.id, hidden: true })
  await assert.rejects(f.save(activity))
  const focused = await f.prepare(items[7])
  f.store.put('focus', { ...focus, finished: Date.now() })
  await assert.rejects(f.save(focused))
  const quote = await f.prepare(items[1])
  await f.room.invoke('files:trash', {
    id: file.id,
    revision: file.revision,
    characterId: f.owner,
    confirmed: true
  })
  const replacement = await f.room.saveText(f.owner, file.name, '다른 문서')
  await assert.rejects(f.save(quote))
  assert.deepEqual(await f.room.list(f.owner), [replacement])
})

test('owner, active thread, all-chat scope, source permissions, expiry and release are verified again before a write', async (t) => {
  const f = fixture(t),
    { items } = await records(f)
  const second = f.store.list('characters').find((c) => c.id !== f.owner)!
  const other = f.store.createChat(second.id)
  const message = f.store.append(other.id, { role: 'user', body: '별도 캐릭터 질문', sender: 'me' })
  const foreign = item('chats', other.id, '별도 캐릭터', message.id)
  await assert.rejects(f.prepare(foreign))
  f.support(true, true)
  const cross = await f.prepare(foreign)
  f.support(true, false)
  await assert.rejects(f.save(cross))
  const staleOwner = await f.prepare(items[0])
  f.store.activate(second.id, other.id)
  await assert.rejects(f.save(staleOwner))
  await assert.rejects(f.prepare(items[0]))
  f.store.activate(f.owner, f.chatId)
  const staleThread = await f.prepare(items[0])
  f.store.activate(f.owner, f.store.createChat(f.owner).id)
  await assert.rejects(f.save(staleThread))
  const expired = await f.prepare(items[0])
  const clock = t.mock.method(Date, 'now', () => expired.expires)
  await assert.rejects(f.save(expired))
  clock.mock.restore()
  const revoked = await f.prepare(items[0])
  const profile = f.store.profile(f.owner)
  f.store.saveProfile({ ...profile, tools: profile.tools.filter((tool) => tool !== 'team') })
  await assert.rejects(f.save(revoked))
  await assert.rejects(f.prepare(items[0]))
  const previous = await f.prepare(items[2])
  const last = await f.prepare(items[1])
  await assert.rejects(f.save(previous))
  f.evidence.release()
  await assert.rejects(f.save(last))
  f.store.saveProfile({ ...profile, tools: profile.tools.filter((tool) => tool !== 'files') })
  await assert.rejects(f.prepare(items[2]), /보관함/)
  assert.equal((await f.room.list(f.owner)).length, 1)
})

test('only exact, unmodified locators and explicit one-use consent can write a packet', async (t) => {
  const f = fixture(t),
    { items } = await records(f)
  const { owner, evidence } = f
  await assert.rejects(f.prepare())
  await assert.rejects(f.prepare(...items, items[0]))
  await assert.rejects(f.prepare(items[0], { ...items[0], query: '전시' }))
  await assert.rejects(f.prepare({ ...items[1], message: id() }))
  await assert.rejects(f.prepare({ ...items[3], query: '없던 말' }))
  await assert.rejects(
    evidence.invoke('evidence:prepare', {
      owner,
      items: [{ ...items[2], excerpt: '내가 넣은 글' }]
    })
  )
  for (const source of ['connectors', 'locations', 'memory', 'people'] as Source[]) {
    const loc = item(source, id())
    assert.ok(!canCite({ ...loc, title: '예시', excerpt: '' }))
    await assert.rejects(f.prepare(loc))
  }
  assert.ok(!f.calls.includes('forbidden'))
  const p = await f.prepare(items[0])
  const request = { owner, approved: true, token: p.token }
  for (const changed of [
    { approved: false },
    { body: '가짜' },
    { token: id() },
    { owner: id() },
    { items: [items[0]] }
  ]) {
    await assert.rejects(evidence.invoke('evidence:save', { ...request, ...changed }))
  }
  assert.equal((await f.room.list(f.owner)).length, 1)
  const concurrent = await Promise.allSettled([f.save(p), f.save(p)])
  assert.deepEqual(concurrent.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
  assert.equal((await f.room.list(f.owner)).length, 2)
  evidence.close()
  await assert.rejects(f.prepare(items[0]))
})

test('image and overlong file bodies never enter the packet, cancellation while reading a selected file is honored', async (t) => {
  const f = fixture(t),
    { items } = await records(f)
  const paths = ['가짜.png', '긴 문서.txt'].map((name) => join(f.root, name))
  writeFileSync(paths[0], Buffer.from('fake image data'))
  writeFileSync(paths[1], '가'.repeat(37000))
  const [image, long] = await f.room.importPaths(f.owner, paths)
  const imageHit: Hit = {
    id: image.id,
    source: 'files',
    file: image,
    title: image.name,
    excerpt: ''
  }
  assert.equal(canCite(imageHit), false)
  await assert.rejects(f.prepare(item('files', image.id, '가짜')))
  await assert.rejects(f.prepare(item('files', long.id, '긴 문서')), /본문/)
  const saved = await f.prepare(items[1])
  const original = f.room.readText.bind(f.room)
  t.mock.method(f.room, 'readText', async (owner: string, key: string, version: number) => {
    f.evidence.release()
    return original(owner, key, version)
  })
  await assert.rejects(f.save(saved))
  assert.equal((await f.room.list(f.owner)).length, 3)
})

test('search, evidence and the desk snapshot respect the owner of a delegated job even with cross-chat search', async (t) => {
  const f = fixture(t)
  const { store, guide, room, owner } = f
  const { items, job } = await records(f)
  const desk = new Desk(
    store,
    room,
    {
      list: () => [],
      generate: async () => {
        throw Error('no model')
      }
    },
    () => {},
    guide.local
  )
  try {
    const other = store.list('characters').find((c) => c.id !== owner)!
    const active = store.saveProfile({
      ...other,
      tools: ['team', 'files', 'chats'],
      support: { ...preferences(other), allChats: true }
    })
    assert.ok(
      (await guide.search(store.profile(owner), '조명', 'team')).results.some(
        (row) => row.id === job.id
      )
    )
    store.activate(active.id)
    const jobs = desk.snapshot('test', false, false).jobs
    assert.equal(jobs.length, 1)
    assert.doesNotMatch(JSON.stringify(jobs), /여름 전시|조명/)
    for (const q of ['조명', '여름 전시', '']) {
      assert.deepEqual((await guide.search(active, q, 'team')).results, [])
    }
    await assert.rejects(
      f.evidence.invoke('evidence:prepare', { owner: active.id, items: [items[0]] })
    )
    store.activate(owner)
    assert.match(JSON.stringify(desk.snapshot('test', false, false).jobs), /조명/)
  } finally {
    desk.close()
  }
})

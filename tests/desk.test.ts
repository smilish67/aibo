import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, id } from '../src/main/store'
import { Desk, asFile, type Models } from '../src/main/desk'
import { Workroom } from '../src/main/workroom'
import { command, parseSchedule, simpleMath } from '../src/main/assistant'
import { addressedMembers } from '../src/shared/bots/bot-group-mentions'
import { parseBotMemoryFacts } from '../src/shared/bot-memory-lines'
import { type AppEvent } from '../src/shared/domain'
import { blankEvent, conflictKey, dayTime } from '../src/shared/schedule'
const wait = async (check: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.fail('timed out')
}
function setup(t: { after: (f: () => void) => void }, generate?: Models['generate']) {
  const root = mkdtempSync(join(tmpdir(), 'aibo-test-'))
  const store = new Store(root),
    room = new Workroom(join(root, 'files'))
  const events: AppEvent[] = []
  const desk = new Desk(
    store,
    room,
    {
      list: () => [{ id: 'test', name: 'mock', kind: 'openai', model: 'mock', hasKey: false }],
      generate:
        generate ??
        (async () => {
          throw Error('unexpected network')
        })
    },
    (e) => events.push(e)
  )
  t.after(() => {
    desk.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const owner = store.active,
    chatId = store.activeChat
  const request = (body: string) => ({
    chatId,
    body,
    files: [],
    requestId: id(),
    providerId: 'local'
  })
  const send = async (body: string) => {
    await desk.invoke('chat:send', request(body))
    await wait(() => !store.require('chats', chatId).running)
    return store.history(chatId).at(-1)!
  }
  return { root, store, room, desk, owner, chatId, events, request, send }
}
test('Korean date proposals, expressions and quoted collaboration addresses', (t) => {
  const { desk, store, owner } = setup(t)
  const ctx = desk.context(store.profile(owner), [])
  ctx.now = Date.parse('2026-12-12T14:00:00Z')
  ctx.settings.timezone = 'Asia/Seoul'
  const e = parseSchedule('/일정 내일 오후 3시 반 자료 검토', ctx)
  assert.deepEqual([e.day, e.time, e.title], ['2026-12-13', '15:30', '자료 검토'])
  assert.equal(parseSchedule('30분 뒤 알려줘', ctx).time, '23:30')
  assert.equal(command('/일정 2026-02-30 12:30 회의', ctx)?.proposal, undefined)
  assert.equal(simpleMath('계산 (2400+600) × 15%'), 450)
  assert.equal(simpleMath('1 / 0'), undefined)
  assert.equal(simpleMath('x()'), undefined)
  assert.deepEqual(addressedMembers('"@everyone" > \`@루루\` @모리 @모리', ctx.people), [owner])
  assert.equal(addressedMembers('@everyone 모여', ctx.people).length, 3)
})
test('one submission and decision, recoverable memory, branch and persistent drafts', async (t) => {
  const { desk, store, owner, chatId, request } = setup(t)
  const r = request('/기억 제 최애 음료는 딸기 우유')
  const [one, two] = await Promise.all([desk.invoke('chat:send', r), desk.invoke('chat:send', r)])
  assert.equal(one, two)
  await wait(() => store.history(chatId).at(-1)?.state === 'ready')
  const all = store.history(chatId)
  assert.equal(all.length, 2)
  assert.equal(store.profile(owner).memory, '')
  const m = all.at(-1)!
  await desk.invoke('chat:decide', { id: m.id, accept: true })
  await assert.rejects(desk.invoke('chat:decide', { id: m.id, accept: true }), /이미/)
  const p = store.profile(owner)
  const fact = parseBotMemoryFacts(p.memory)[0]
  assert.equal(fact.text, '제 최애 음료는 딸기 우유')
  await desk.invoke('character:memory', { id: p.id, rev: p.rev, line: fact.line, action: 'forget' })
  assert.equal(parseBotMemoryFacts(store.profile(owner).memory).length, 0)
  await desk.invoke('chat:draft', { id: chatId, body: '나중에', files: [] })
  await desk.invoke('chat:branch', { id: m.id })
  assert.equal(store.history(store.activeChat).at(-1)?.proposal, undefined)
  assert.equal(store.require('chats', chatId).draft, '나중에')
  assert.equal(store.search('딸기').length, 2)
})
test('conflicting proposals require latest confirmation, stale revisions and repeated night reminders', async (t) => {
  const { desk, store, owner, events } = setup(t)
  const zone = 'Asia/Seoul'
  const now = dayTime('2026-12-22', '23:30', zone)
  const draft = { ...blankEvent(owner, zone, '2026-12-22', '23:40'), title: '준비' }
  const a = desk.planner.save({ draft }).event!
  const conflict = desk.planner.save({ draft })
  assert.ok(!conflict.event && conflict.conflicts.length)
  desk.planner.save({ draft: { ...draft, title: '변경' }, rev: a.rev, id: a.id })
  assert.equal(desk.planner.save({ draft, conflicts: conflictKey(conflict.conflicts) }).event, null)
  assert.throws(
    () => desk.planner.change('calendar:toggle', { id: a.id, rev: a.rev, day: a.day }),
    /바뀌었/
  )
  desk.planner.call = true
  desk.planner.tick(now)
  assert.equal(events.filter((e) => e.kind === 'alert').length, 0)
  desk.planner.call = false
  desk.planner.tick(now + 5000)
  desk.planner.tick(now + 10000)
  assert.equal(events.filter((e) => e.kind === 'alert').length, 1)
  const alert = store.list('alerts')[0]
  desk.planner.alerts('alert:snooze', { id: alert.id, minutes: 1 }, now + 10000)
  desk.planner.tick(now + 70000)
  desk.planner.tick(now + 80000)
  assert.equal(events.filter((e) => e.kind === 'alert').length, 2)
})
test('idle timer pause, finish once and defer once', (t) => {
  const { desk, owner, store } = setup(t)
  const clock = desk.planner,
    now = Date.now()
  const f = clock.start({ title: '원고', owner, minutes: 3 }, now)
  clock.focusAction('focus:pause', f, now + 10000)
  clock.tick(now + 500000)
  assert.equal(store.timer?.remaining, 170000)
  clock.focusAction('focus:resume', f, now + 500000)
  clock.tick(now + 670000)
  clock.tick(now + 670500)
  assert.equal(store.timer, null)
  assert.equal(store.list('alerts').length, 1)
})
test('review handoff uses edited text exactly once and saves a real output', async (t) => {
  const { desk, owner, room, store, chatId } = setup(t)
  const file = await room.saveText(owner, '준비.md', '종이 두 장\n연필 한 자루')
  const draft = {
    brief: '연필, 그림, 초안',
    members: store
      .list('characters')
      .reverse()
      .map((p) => p.id)
      .slice(0, 2),
    owner,
    mode: 'review',
    files: [asFile(file)]
  }
  const j = desk.team.start(draft)
  const read = () => store.require('jobs', j.id)
  await wait(() => read().state === 'review')
  assert.match(read().steps[0].body, /종이 두 장/)
  const first = { id: j.id, run: 1, stepId: read().steps[0].id, body: '바뀐 결과' }
  await desk.invoke('team:approve', first)
  await assert.rejects(desk.invoke('team:approve', first))
  await wait(() => read().state === 'review')
  assert.match(read().steps[1].body, /바뀐 결과/)
  await desk.invoke('team:approve', { id: j.id, run: 2, stepId: read().steps[1].id })
  await wait(() => read().state === 'done')
  const artifact = read().artifact!
  assert.match(await room.readText(owner, artifact.id, artifact.revision), /바뀐 결과/)
  assert.ok(store.history(chatId).find((m) => m.files?.[0]?.id === artifact.id))
})
test('model changes isolate chats, late streams are discarded on stop', async (t) => {
  let done: (value: string) => void = () => {}
  let called = false
  const { desk, store, owner, chatId, request } = setup(t, async (req, _signal, onDelta) => {
    assert.ok(!JSON.stringify(req.messages).includes('이전모델비밀'))
    called = true
    onDelta('시작')
    return new Promise((resolve) => {
      done = resolve
    })
  })
  store.append(chatId, { role: 'user', sender: 'me', body: '이전모델비밀' })
  const profile = store.profile(owner)
  await desk.invoke('character:save', {
    id: profile.id,
    rev: profile.rev,
    profile: { ...profile, providerId: 'test' }
  })
  const next = store.activeChat
  assert.notEqual(next, chatId)
  await desk.invoke('chat:send', { ...request('새로운 질문'), chatId: next, providerId: 'test' })
  await wait(() => called)
  await desk.invoke('chat:stop', { id: next })
  done('늦은 응답')
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(store.history(next).at(-1)?.state, 'stopped')
  assert.equal(store.history(next).at(-1)?.body, '시작')
  assert.equal(store.search('늦은 응답').length, 0)
})
test('draft edits survive view changes, rapid quit, and do not revive after sending', async (t) => {
  const { desk, store, chatId, owner, room, send } = setup(t)
  const file = asFile(await room.saveText(owner, '내일.md', '준비'))
  const edit = (id: string, body: string) =>
    desk.invoke('chat:draft', { id, body, files: [file], defer: true })
  await edit(chatId, '첫 초안')
  await edit(chatId, '업데이트')
  const snap = desk.snapshot('0', false, false).chats.find((c) => c.id === chatId)!
  assert.equal(snap.draft, '업데이트')
  assert.deepEqual(snap.files, [file])
  const data = (await desk.invoke('chat:read', { id: chatId })) as {
    draft: string
    files: unknown[]
  }
  assert.equal(data.draft, '업데이트')
  assert.deepEqual(data.files, [file])
  await send('안녕!')
  const next = store.createChat(owner).id
  await edit(next, '저장 직후 종료')
  desk.close()
  assert.equal(store.require('chats', chatId).draft, '')
  assert.deepEqual(store.require('chats', chatId).files, [])
  assert.equal(store.require('chats', next).draft, '저장 직후 종료')
})
test('only successful model turns can become history for that provider, including after branching', async (t) => {
  const received: string[] = []
  const { desk, store, owner, request } = setup(t, async (req) => {
    const text = JSON.stringify(req.messages)
    received.push(text)
    if (text.includes('실패한 입력')) throw Error('테스트 오류')
    return '외부 모델 응답'
  })
  const p = store.profile(owner)
  await desk.invoke('character:save', {
    id: owner,
    rev: p.rev,
    profile: { ...p, providerId: 'test' }
  })
  const send = async (body: string) => {
    const chatId = store.activeChat
    await desk.invoke('chat:send', { ...request(body), chatId, providerId: 'test' })
    await wait(() => !store.require('chats', chatId).running)
    return store.history(chatId).at(-1)!
  }
  const proposal = await send('/기억 거절한 메모는 개인 자료')
  await desk.invoke('chat:decide', { id: proposal.id, accept: false })
  assert.equal(received.length, 0)
  store.append(store.activeChat, {
    role: 'assistant',
    sender: owner,
    body: '협업 비공개 결과',
    jobId: id()
  })
  await send('실패한 입력')
  const previous = await send('내가 보고 싶은 장소는 지구야')
  assert.equal(previous.state, 'ready')
  store.fork(previous.id)
  await send('어디였지?')
  assert.equal(received.length, 3)
  assert.match(received.at(-1)!, /지구야/)
  assert.match(received.at(-1)!, /외부 모델 응답/)
  assert.doesNotMatch(received[1] + received[2], /거절한 메모|협업 비공개|실패한 입력/)
})

test('Korean schedule questions, actual reminders and regular conversation go to the right place', (t) => {
  const { store, owner, desk } = setup(t)
  const ctx = desk.context(store.profile(owner), [])
  ctx.now = Date.parse('2026-12-12T14:00:00Z')
  ctx.settings.timezone = 'Asia/Seoul'
  const ask = (s: string) => command(s, ctx, true)
  for (const q of [
    '오늘 일정 알려줘',
    '내일 일정 알려 줘',
    '다음 주 일정 알려줘',
    '/일정',
    '모레 스케줄 보여줘',
    '오늘 뭐 있어?'
  ]) {
    assert.equal(ask(q)?.proposal?.action, 'navigate', q)
  }
  assert.deepEqual(ask('다음 주 일정 알려줘')?.proposal, {
    action: 'navigate',
    view: 'calendar',
    day: '2026-12-13',
    tab: 'week'
  })
  ctx.settings.firstDay = 1
  assert.deepEqual(ask('다음 주 일정 알려줘')?.proposal, {
    action: 'navigate',
    view: 'calendar',
    day: '2026-12-14',
    tab: 'week'
  })
  for (const q of ['오늘 뭐 먹을까?', '내일 뭐 입을까?', '즐겁게 사는 방법은?'])
    assert.equal(ask(q), undefined, q)
  for (const q of [
    '내일 아침 7시 깨우기 알려 줘',
    '/일정 내일 오후 3시 팀 회의',
    '다음주 월요일 9시 산책 약속 잡아 줘',
    '10분 뒤 커피 알려줘'
  ])
    assert.equal(ask(q)?.proposal?.action, 'event', q)
  assert.deepEqual(ask('/정리')?.proposal, { action: 'navigate', view: 'files', tab: 'organize' })
  assert.deepEqual(ask('/프로젝트')?.proposal, { action: 'navigate', view: 'project' })
  assert.equal(ask('/PC 계산기')?.proposal?.action, 'browser')
})
test('a late response cannot make a superseded model the default again', async (t) => {
  const { store, owner, desk, chatId } = setup(t)
  const profile = store.profile(owner)
  await desk.invoke('character:save', {
    id: owner,
    rev: profile.rev,
    profile: { ...profile, providerId: 'test' }
  })
  const selected = store.activeChat
  store.put('chats', { ...store.require('chats', chatId), updated: Date.now() + 90000 })
  assert.equal(store.activate(owner).id, selected)
  assert.notEqual(selected, chatId)
  assert.equal(store.activate(owner, chatId).providerId, 'local')
})

test('deleting a file or revoking context in the middle of extraction stops a remote dispatch', async (t) => {
  for (const mutation of ['trash', 'rights', 'forget'] as const) {
    let calls = 0
    const { desk, store, owner, room, request } = setup(t, async () => {
      calls++
      return 'ok'
    })
    const profile = desk.remember(owner, '공유할 수 없는 기억')
    await desk.invoke('character:save', {
      id: owner,
      rev: profile.rev,
      profile: { ...profile, providerId: 'test' }
    })
    const chatId = store.activeChat
    const files = await Promise.all(
      ['첫번째', '두번째'].map((name) =>
        room.saveText(owner, name + '.md', '비공개 텍스트').then(asFile)
      )
    )
    const read = room.readText.bind(room)
    let changed = false
    room.readText = async (o, f, v) => {
      if (f === files[1].id) {
        changed = true
        if (mutation === 'trash')
          await room.invoke('files:trash', {
            characterId: o,
            id: files[0].id,
            revision: files[0].revision,
            confirmed: true
          })
        else {
          const latest = store.profile(o)
          store.saveProfile(
            mutation === 'rights'
              ? { ...latest, tools: latest.tools.filter((t) => t !== 'files') }
              : { ...latest, memory: '' }
          )
        }
      }
      return read(o, f, v)
    }
    await desk.invoke('chat:send', {
      ...request('이 자료를 읽고 비교해줘'),
      chatId,
      files,
      approved: true,
      providerId: 'test'
    })
    await wait(() => !store.require('chats', chatId).running)
    assert.equal(changed, true)
    assert.equal(calls, 0)
    const last = store.history(chatId).at(-1)!
    assert.equal(last.state, 'error')
    assert.match(last.body, /변경|바뀌/)
  }
})
test('a failed approval transaction cannot dispatch collaborators or resurrect a rolled back job', async (t) => {
  let calls = 0
  const { store, owner, chatId, desk, send } = setup(t, async () => {
    calls++
    return '검토 내용'
  })
  const other = store.list('characters').find((p) => p.id !== owner)!
  store.saveProfile({ ...other, providerId: 'test' })
  const m = await send('/협업 발표 준비')
  assert.equal(m.proposal?.action, 'team')
  const draft = {
    owner,
    chatId,
    members: [other.id],
    mode: 'relay',
    brief: '발표 준비',
    files: [],
    consent: true
  }
  store.db.exec(`CREATE TEMP TRIGGER fail_approval BEFORE UPDATE ON records
   WHEN NEW.kind='messages' AND json_extract(NEW.value,'$.decision')='accepted'
   BEGIN SELECT RAISE(ABORT,'fail approval'); END;`)
  await assert.rejects(
    desk.invoke('chat:decide', { id: m.id, accept: true, draft }),
    /fail approval/
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 0)
  assert.equal(store.list('jobs').length, 0)
  assert.equal(store.require('messages', m.id).decision, undefined)
  store.db.exec('DROP TRIGGER fail_approval')
  await desk.invoke('chat:decide', { id: m.id, accept: true, draft })
  await wait(() => store.list('jobs')[0]?.state === 'done')
  assert.equal(calls, 1)
  assert.equal(store.require('messages', m.id).decision, 'accepted')
})
test('a storage failure at reply commit is recoverable with no false completion', async (t) => {
  const { store, chatId, desk, send, request, events } = setup(t)
  store.db.exec(`CREATE TEMP TRIGGER fail_reply BEFORE UPDATE ON records
   WHEN NEW.kind='messages' AND json_extract(NEW.value,'$.state')='ready'
   BEGIN SELECT RAISE(ABORT,'fail reply'); END;`)
  const failed = await send('안녕')
  assert.equal(failed.state, 'error')
  assert.match(failed.body, /저장/)
  store.db.exec('DROP TRIGGER fail_reply')
  assert.equal((await send('안녕')).state, 'ready')
  store.db.exec(`CREATE TEMP TRIGGER fail_all BEFORE UPDATE ON records
   WHEN NEW.kind='messages'
   BEGIN SELECT RAISE(ABORT,'fail all'); END;`)
  await desk.invoke('chat:send', request('안녕'))
  await wait(() => events.some((e) => e.kind === 'draft-error'))
  await assert.rejects(desk.invoke('chat:stop', { id: chatId }), /fail all/)
  store.db.exec('DROP TRIGGER fail_all')
  await desk.invoke('chat:stop', { id: chatId })
  assert.equal(store.require('chats', chatId).running, false)
  assert.equal((await send('안녕')).state, 'ready')
})

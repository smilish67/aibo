import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Desk, asFile, type Models } from '../src/main/desk'
import { Store, id } from '../src/main/store'
import { Workroom } from '../src/main/workroom'
import { RoomStorage } from '../src/main/workroom/storage'
import { jobMarkdown } from '../src/shared/job-markdown'
import { makeDocument } from '../src/main/publish'
import type { Job, JobDraft } from '../src/shared/domain'
import type { RoomFile, RoomPreview } from '../src/shared/workroom'

async function until(check: () => boolean) {
  for (let i = 0; i < 600; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('operation did not reach expected state')
}

async function fixture(t: TestContext, generate?: Models['generate']) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-team-files-'))
  const folder = join(root, 'room')
  const room = new Workroom(folder)
  const models: Models = {
    list: () => [
      { id: 'model', name: '가상 모델', kind: 'openai', model: 'fixture', hasKey: false }
    ],
    generate:
      generate ??
      (async () => {
        throw Error('unexpected model call')
      })
  }
  let store = new Store(root)
  let desk = new Desk(store, room, models, () => {})
  const owner = store.active,
    chatId = store.activeChat
  const member = store.list('characters').find((c) => c.id !== owner)!
  const draft: JobDraft = {
    owner,
    chatId,
    members: [owner],
    mode: 'review',
    brief: '자료 정리',
    files: [],
    consent: false
  }
  const job = (key: string) => store.require('jobs', key)
  const waitFor = (key: string, state: Job['state']) => until(() => job(key).state === state)
  function restart() {
    desk.close()
    store.close()
    store = new Store(root)
    desk = new Desk(store, room, models, () => {})
    return { store, desk }
  }
  t.after(async () => {
    desk.close()
    store.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, folder, store, desk, owner, member, room, draft, chatId, job, waitFor, restart }
}

test('chat attachment to team proposal to reviewer-approved Office document retains the original source ref', async (t) => {
  const { desk, room, root, owner, chatId, job, draft, store, waitFor } = await fixture(t)
  const path = join(root, '원본.docx')
  await writeFile(path, await makeDocument('docx', '자료', '고정된 원본 문서의 내용입니다.'))
  const [source] = await room.importPaths(owner, [path])
  const ref = asFile(source)
  await desk.invoke('chat:send', {
    chatId,
    providerId: 'local',
    requestId: id(),
    body: '/협업 원본 자료 정리',
    files: [ref]
  })
  await until(() => !store.require('chats', chatId).running)
  const response = store.history(chatId).at(-1)!
  const proposal = response.proposal
  assert.ok(proposal?.action === 'team')
  assert.deepEqual(proposal.files, [ref])
  assert.doesNotMatch(JSON.stringify(proposal), /고정된 원본/)
  const action = {
    id: response.id,
    accept: true,
    draft: { ...draft, brief: proposal.brief, files: proposal.files }
  }
  await desk.invoke('chat:decide', action)
  await assert.rejects(desk.invoke('chat:decide', action))
  assert.equal(store.list('jobs').length, 1)
  const key = store.list('jobs')[0].id
  await waitFor(key, 'review')
  assert.match(job(key).steps[0].body, /고정된 원본/)
  const reviewed = '승인한 결과\n\n| 항목 | 금액 |\n| --- | ---: |\n| 연필 | 340 |'
  await desk.invoke('team:approve', {
    id: key,
    stepId: job(key).steps[0].id,
    run: 1,
    body: reviewed
  })
  await waitFor(key, 'done')
  const approved = job(key)
  const body = jobMarkdown(approved)
  assert.deepEqual(approved.files, [ref])
  assert.equal(await room.readText(owner, approved.artifact!.id, 1), body)
  assert.match(body, /원본.docx \(v1\)/)
  assert.ok(body.includes(reviewed))
  const copy = join(root, '결과.xlsx')
  await writeFile(copy, await makeDocument('xlsx', '결과', body))
  const [xlsx] = await room.importPaths(owner, [copy])
  const preview = (await room.invoke('files:preview', xlsx)) as RoomPreview
  assert.deepEqual(preview.table?.totals, [{ column: '금액', count: 1, sum: '340' }])
})

test('a long approved answer is saved in full while chat and editing limits remain strict', async (t) => {
  const { folder, desk, owner, room, draft, waitFor, job } = await fixture(t)
  const request = desk.team.start(draft)
  await waitFor(request.id, 'review')
  const text = '자료'.repeat(23000) + '끝'
  await desk.invoke('team:approve', {
    id: request.id,
    run: 1,
    stepId: request.steps[0].id,
    body: text
  })
  await waitFor(request.id, 'done')
  const done = job(request.id)
  assert.ok(done.artifact)
  const ref = done.artifact
  const actual = await new RoomStorage(folder).run(owner, false, (s) =>
    s.bytes(s.get(ref.id, ref.revision), 2 * 1024 * 1024).toString('utf8')
  )
  assert.equal(actual, jobMarkdown(done))
  assert.ok(actual.includes(text))
  await assert.rejects(room.readText(owner, ref.id, 1), /앞부분/)
  await assert.rejects(room.saveText(owner, '긴 글', text), /36,000/)
})

test('file permission off keeps a completed result in team and saving after enable skips regeneration', async (t) => {
  const { store, desk, owner, room, draft, waitFor, job } = await fixture(t)
  const profile = store.profile(owner)
  const noFiles = store.saveProfile({
    ...profile,
    tools: profile.tools.filter((tool) => tool !== 'files')
  })
  const j = desk.team.start({ ...draft, mode: 'relay' })
  await waitFor(j.id, 'done')
  const first = job(j.id)
  assert.equal(first.artifact, undefined)
  assert.match(first.saveError ?? '', /꺼져/)
  assert.equal((await room.list(owner)).length, 0)
  assert.ok((await makeDocument('docx', '메모', jobMarkdown(first))).length > 0)
  await assert.rejects(desk.invoke('team:save', { id: j.id, run: j.run }), /도구/)
  store.saveProfile({ ...noFiles, tools: profile.tools })
  await desk.invoke('team:save', { id: j.id, run: j.run })
  await waitFor(j.id, 'done')
  assert.ok(job(j.id).artifact)
  assert.equal(job(j.id).saveError, undefined)
  assert.equal(jobMarkdown(job(j.id)), jobMarkdown(first))
  assert.equal((await room.list(owner)).length, 1)
})

test('a failed save stays exportable and a restarted save does not duplicate a committed artifact', async (t) => {
  const { room, desk, draft, owner, job, waitFor, restart, store } = await fixture(t)
  const original = room.saveArtifact.bind(room)
  room.saveArtifact = async () => {
    throw Error('공간 부족')
  }
  const task = desk.team.start({ ...draft, mode: 'parallel' })
  await waitFor(task.id, 'done')
  assert.match(job(task.id).saveError ?? '', /공간 부족/)
  room.saveArtifact = original
  await desk.invoke('team:save', { id: task.id, run: 1 })
  await waitFor(task.id, 'done')
  const first = job(task.id)
  assert.ok(first.artifact)
  // Simulate a power loss between the room transaction and desk receipt.
  store.put('jobs', { ...first, artifact: undefined, state: 'running' })
  const recovered = restart()
  assert.equal(job(task.id).state, 'failed')
  await recovered.desk.invoke('team:retry', { id: task.id, run: first.run })
  await waitFor(task.id, 'done')
  assert.deepEqual(job(task.id).artifact, first.artifact)
  assert.equal((await room.list(owner)).length, 1)
})

test('cancel while a publication is queued prevents a late file and resume saves exactly once', async (t) => {
  const { folder, desk, room, owner, draft, job, waitFor } = await fixture(t)
  const storage = new RoomStorage(folder)
  let unlock!: () => void
  const queue = new Promise<void>((resolve) => {
    unlock = resolve
  })
  const block = storage.run(owner, true, () => queue)
  try {
    const task = desk.team.start({ ...draft, mode: 'relay' })
    await until(() => job(task.id).steps.every((step) => step.state === 'done'))
    await desk.invoke('team:cancel', { id: task.id, run: 1 })
    unlock()
    await block
    assert.deepEqual(await room.list(owner), [])
    await desk.invoke('team:retry', { id: task.id, run: 1 })
    await waitFor(task.id, 'done')
    assert.equal((await room.list(owner)).length, 1)
  } finally {
    unlock()
    await block
  }
})

test('revision uses the edited draft and a pending review can never be skipped after an interruption', async (t) => {
  const prompts: string[] = []
  const { owner, desk, member, store, draft, waitFor, job, restart } = await fixture(
    t,
    async (req) => {
      prompts.push(req.messages.at(-1)!.content)
      return '검토 결과 ' + prompts.length
    }
  )
  store.saveProfile({ ...member, providerId: 'model' })
  const task = desk.team.start({ ...draft, members: [member.id, owner], consent: true })
  await waitFor(task.id, 'review')
  await desk.invoke('team:revise', {
    id: task.id,
    run: 1,
    stepId: task.steps[0].id,
    instruction: '문장을 쉽게',
    body: '직접 고친 문장',
    consent: true
  })
  await waitFor(task.id, 'review')
  assert.match(prompts[1], /직접 고친 문장/)
  assert.match(prompts[1], /문장을 쉽게/)
  assert.match(jobMarkdown(job(task.id)), /검토 의견 · 문장을 쉽게/)
  store.put('jobs', { ...job(task.id), state: 'running' })
  const restored = restart()
  await restored.desk.invoke('team:retry', { id: task.id, run: 2, consent: true })
  await waitFor(task.id, 'review')
  assert.equal(job(task.id).steps[1].state, 'waiting')
  await restored.desk.invoke('team:cancel', { id: task.id, run: 3 })
  await restored.desk.invoke('team:retry', { id: task.id, run: 3, consent: true })
  await waitFor(task.id, 'review')
  assert.equal(job(task.id).steps[1].state, 'waiting')
  assert.equal(prompts.length, 2)
})

test('wrong owner or thread is rejected and stale file retries never switch to a new revision', async (t) => {
  let calls = 0
  const { desk, store, member, room, owner, draft, waitFor, job } = await fixture(t, async () => {
    calls++
    return '참고 결과'
  })
  store.saveProfile({ ...member, providerId: 'model' })
  const source = await room.saveText(owner, '기획', '옛 본문')
  const input: JobDraft = {
    ...draft,
    members: [member.id],
    files: [asFile(source)],
    consent: true,
    mode: 'relay'
  }
  assert.throws(() => desk.team.start({ ...input, owner: member.id }), /담당 캐릭터/)
  assert.throws(
    () => desk.team.start({ ...input, chatId: store.createChat(owner).id }),
    /담당 캐릭터/
  )
  const newer = (await room.invoke('files:edit', { ...source, text: '새 본문' })) as RoomFile
  const task = desk.team.start(input)
  await waitFor(task.id, 'failed')
  assert.equal(calls, 0)
  await desk.invoke('team:retry', { id: task.id, run: 1, consent: true })
  await waitFor(task.id, 'failed')
  assert.equal(calls, 0)
  const fresh = desk.team.start({ ...input, files: [asFile(newer)] })
  await waitFor(fresh.id, 'done')
  assert.equal(calls, 1)
})

test('a relay stops before sharing an attachment moved while the first recipient was working', async (t) => {
  let calls = 0,
    change!: () => Promise<unknown>
  const { desk, store, owner, room, member, draft, job, waitFor } = await fixture(t, async () => {
    calls++
    await change()
    return '완료한 결과'
  })
  store.saveProfile({ ...member, providerId: 'model' })
  store.saveProfile({ ...store.profile(owner), providerId: 'model' })
  const file = await room.saveText(owner, '참고.md', '초기 자료')
  change = () => room.invoke('files:organize', { ...file, group: '사용자가 바꾼 프로젝트' })
  const task = desk.team.start({
    ...draft,
    mode: 'relay',
    members: [member.id, owner],
    consent: true,
    files: [asFile(file)]
  })
  await waitFor(task.id, 'failed')
  assert.equal(calls, 1)
  assert.equal(job(task.id).steps[0].state, 'done')
  assert.match(job(task.id).steps[1].error ?? '', /첨부 파일이 변경/)
  await desk.invoke('team:retry', { id: task.id, run: 1, consent: true })
  await waitFor(task.id, 'failed')
  assert.equal(calls, 1)
})

test('approval requires consent only for a handoff that will actually send to a model', async (t) => {
  let calls = 0
  const { desk, store, owner, member, draft, job, waitFor } = await fixture(t, async () => {
    calls++
    return '마지막 결과'
  })
  store.saveProfile({ ...member, providerId: 'model' })
  const task = desk.team.start({ ...draft, members: [owner, member.id], consent: true })
  await waitFor(task.id, 'review')
  const approve = { id: task.id, run: 1, stepId: task.steps[0].id }
  await assert.rejects(desk.invoke('team:approve', approve), /공유/)
  assert.equal(calls, 0)
  await desk.invoke('team:approve', { ...approve, consent: true })
  await waitFor(task.id, 'review')
  const last = { id: task.id, run: 2, stepId: task.steps[1].id }
  await assert.rejects(desk.invoke('team:revise', { ...last, instruction: '수정 요청' }), /공유/)
  await desk.invoke('team:approve', {
    ...last,
    body: '내가 승인한 원고',
    instruction: '입력칸에 남긴 메모'
  })
  await waitFor(task.id, 'done')
  assert.equal(calls, 1)
  assert.doesNotMatch(jobMarkdown(job(task.id)), /입력칸에 남긴 메모/)
  assert.match(jobMarkdown(job(task.id)), /내가 승인한 원고/)
})

test('an unsupported attachment cannot be presented as a document read by a teammate', async (t) => {
  let calls = 0
  const { desk, store, root, member, owner, room, draft, waitFor, job } = await fixture(
    t,
    async () => {
      calls++
      return 'should not run'
    }
  )
  const file = join(root, '보관 전용.hwp')
  await writeFile(file, '합성 자료')
  const [copy] = await room.importPaths(owner, [file])
  store.saveProfile({ ...member, providerId: 'model' })
  const task = desk.team.start({
    ...draft,
    mode: 'parallel',
    members: [member.id],
    consent: true,
    files: [asFile(copy)]
  })
  await waitFor(task.id, 'failed')
  assert.equal(calls, 0)
  assert.match(job(task.id).steps[0].error ?? '', /본문을 읽을 수 없는/)
})

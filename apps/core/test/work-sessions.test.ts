import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Tab } from '@aibo/protocol'
import type { Actor, Context } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { machines } from '../src/desktop/host.ts'
import { installDesktop } from '../src/desktop/index.ts'
import {
  entries,
  installWorkSessions,
  workSessions,
  type WorkSession
} from '../src/desktop/work-sessions.ts'
import { live } from './live.ts'
import { machine, windowProcess } from './stand-in-pc.ts'

test('agent sessions', { timeout: 60000 }, async (t) => {
  const { home, bin } = await machine(t)
  const pc = windowProcess()
  const { owner, ctx, w, p, base, project, data } = await live(t, [
    async (c) => void c.app.decorate('pcTerminals', pc),
    installDesktop,
    installDesk
  ])
  const actor = {
    user: { id: owner.userId, email: '', name: '' },
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  } as Actor
  const work = workSessions(ctx)!
  const [{ folder }] = (await owner.api(project + '/areas')) as { folder: string }[]
  const board: Tab = { id: 'board', title: '보드', kind: 'board' }
  const tabs = (...more: Tab[]) =>
    owner.api(project + '/tabs', 'PUT', { projectId: p, tabs: [board, ...more], activeTabId: 'board' })
  const terminal = (agent: NonNullable<Tab['launch']>['agent'], model?: string): Tab => ({
    id: randomUUID(),
    title: agent,
    kind: 'terminal',
    launch: { agent, model }
  })
  const launch = (id: string) => owner.api('/api/desktop/terminal/' + p + '/main/' + id)
  const list = () => owner.api(base + '/sessions') as Promise<WorkSession[]>
  const tell = (id: string, change: object) =>
    pc.receive({
      change: {
        target: { projectId: p, areaId: 'main', tabId: id },
        alive: true,
        used: false,
        worked: false,
        ...change
      }
    })
  const written = async (dir: string, row: object) => {
    await mkdir(join(home, dir), { recursive: true })
    await writeFile(join(home, dir, 'history.jsonl'), JSON.stringify(row) + '\n', { flag: 'a' })
  }
  async function until<T>(check: () => Promise<T | undefined | false>) {
    for (;;) {
      const value = await check()
      if (value) return value
      await new Promise((r) => setTimeout(r, 40))
    }
  }

  await t.test(
    'takes its name and state from the agent and its conversation from the agent’s list',
    async () => {
      const tab = terminal('agy', 'gemini-4-neon-high')
      await tabs(tab)
      const first = await launch(tab.id)
      assert.deepEqual([first.file, first.args], [join(bin, 'agy'), ['--model', 'gemini-4-neon-high']])
      await tell(tab.id, {
        state: 'blocked',
        kind: 'permission',
        app: 'antigravity',
        say: 'Trust this folder?'
      })
      let [session] = await list()
      assert.deepEqual(
        [session.title, session.state, session.kind, session.say, session.alive, session.open],
        ['AGY', 'blocked', 'permission', 'Trust this folder?', true, true]
      )
      const id = randomUUID()
      // Another folder, another moment and another person's words must not be mistaken for it.
      const row = { display: '  로그인 화면을\n고쳐 줘 ', timestamp: Date.now(), workspace: folder }
      await written('.gemini/antigravity-cli', {
        ...row,
        workspace: '/elsewhere',
        conversationId: randomUUID()
      })
      await written('.gemini/antigravity-cli', { ...row, timestamp: 1, conversationId: randomUUID() })
      await written('.gemini/antigravity-cli', { ...row, conversationId: id })
      await tell(tab.id, { state: 'working', app: 'antigravity', used: true, worked: true })
      session = await until(async () => (await list()).find((s) => s.title === '로그인 화면을 고쳐 줘'))
      await tell(tab.id, {
        state: 'done',
        title: '로그인 화면 고치기',
        say: '고쳤어요.',
        used: true,
        worked: true
      })
      ;[session] = await list()
      assert.deepEqual(
        [session.title, session.state, session.say],
        ['로그인 화면 고치기', 'done', '고쳤어요.']
      )
      assert.ok(pc.of('news').length)

      // Its tab closes. The session stays, ends, and comes back with the same conversation.
      await tabs()
      ;[session] = await list()
      assert.deepEqual([session.open, session.alive], [false, true])
      await owner.api(base + '/sessions/' + tab.id + '/end', 'POST', {})
      assert.equal(pc.of('end').at(-1)?.target?.tabId, tab.id)
      await tell(tab.id, { alive: false, used: true, worked: true, exitCode: 0 })
      ;[session] = await list()
      assert.deepEqual(
        [session.alive, session.state, session.title],
        [false, undefined, '로그인 화면 고치기']
      )
      await tabs(tab)
      assert.deepEqual((await launch(tab.id)).args, [
        '--conversation',
        id,
        '--model',
        'gemini-4-neon-high'
      ])
      assert.equal(
        (await owner.api(base + '/sessions/' + tab.id, 'PATCH', { name: ' 로그인 ' })).title,
        '로그인'
      )
      assert.equal((await owner.api(base + '/sessions/' + tab.id, 'PATCH', { name: null })).named, false)
      await owner.api(base + '/sessions/' + tab.id, 'PATCH', { hidden: true })
      assert.equal((await list()).length, 0)
      await owner.api(base + '/sessions/' + tab.id, 'PATCH', { hidden: false })
      assert.equal((await list()).length, 1)
    }
  )

  await t.test(
    'gives Claude and OpenCode their conversation number and never repeats a dead one',
    async () => {
      const [claude, open] = [terminal('claude'), terminal('opencode')]
      await tabs(claude, open)
      const { args } = await launch(claude.id)
      assert.equal(args[0], '--session-id')
      assert.match((await launch(open.id)).args.join(' '), /^--session ses_[0-9a-f]{26}$/)
      // Nothing was said yet, so there is no conversation to go back to.
      assert.notDeepEqual((await launch(claude.id)).args, args)
      const { args: used } = await launch(claude.id)
      await tell(claude.id, { state: 'idle', app: 'claude-code', heading: '✳ Claude Code' })
      assert.equal((await list()).find((s) => s.id === claude.id)?.title, 'Claude Code')
      await tell(claude.id, { state: 'working', heading: '⠂ 결제 화면 정리', used: true, worked: true })
      assert.equal((await list()).find((s) => s.id === claude.id)?.title, '결제 화면 정리')
      await tell(claude.id, { alive: false, used: true, worked: true })
      assert.deepEqual((await launch(claude.id)).args, ['--resume', used[1]])
      await tell(claude.id, { alive: false, exitCode: 1 })
      assert.equal((await launch(claude.id)).args[0], '--session-id')
      // An agent nobody talked to leaves no trace.
      await tell(open.id, { state: 'idle', app: 'opencode' })
      await tell(open.id, { alive: false })
      assert.ok(!(await list()).some((s) => s.id === open.id))
    }
  )

  await t.test(
    'follows an agent started by hand in a shell, and ends a shell with its tab',
    async () => {
      const [shell, plain] = [terminal('shell'), terminal('shell')]
      await tabs(shell, plain)
      await launch(shell.id)
      await launch(plain.id)
      await tell(shell.id, {})
      await tell(plain.id, { used: true })
      const seen = async () => (await list()).filter((s) => [shell.id, plain.id].includes(s.id))
      assert.equal((await seen()).length, 0, 'a shell is a tab, not a session')
      const id = randomUUID()
      await written('.codex', {
        ts: Math.floor(Date.now() / 1000),
        session_id: id,
        text: '시험을 돌려 줘'
      })
      await tell(shell.id, { state: 'working', app: 'codex', used: true, worked: true })
      const [found] = await until(async () => {
        const now = await seen()
        return now[0]?.title === '시험을 돌려 줘' && now
      })
      assert.deepEqual([found.agent, found.state], ['codex', 'working'])
      await tell(shell.id, { used: true, worked: true })
      assert.equal((await seen()).length, 0, 'the person left the agent')
      await tell(shell.id, { state: 'working', app: 'codex', used: true, worked: true })
      await until(async () => (await seen())[0]?.title === '시험을 돌려 줘')
      await new Promise((r) => setTimeout(r, 1500))
      // The app was closed in the middle. The shell comes back and picks the agent up again.
      await tell(shell.id, { alive: false, used: true, worked: true })
      const again = await launch(shell.id)
      assert.equal(again.enter, 'codex resume ' + id)
      assert.ok(!again.file.endsWith('codex'))

      const before = pc.of('end').length
      t.mock.timers.enable({ apis: ['setTimeout'] })
      await tabs(shell)
      t.mock.timers.tick(5000)
      await tabs(shell, plain)
      t.mock.timers.tick(20000)
      assert.equal(pc.of('end').length, before, 'undoing the closed tab keeps the same shell')
      await tabs(shell)
      t.mock.timers.tick(20000)
      t.mock.timers.reset()
      await until(async () => pc.of('end').length > before)
      assert.deepEqual(
        pc
          .of('end')
          .slice(before)
          .map((m) => m.target?.tabId),
        [plain.id]
      )
    }
  )

  await t.test('lets Aibo start one, talk to it and read it', async () => {
    const session = await work.start(actor, p, {
      agent: 'codex',
      title: '오류 고치기',
      task: '시험이 실패하는 까닭을 찾아 고쳐 줘.'
    })
    const start = pc.of('start').at(-1)!
    assert.deepEqual(
      [start.spec?.file, start.spec?.args, start.text, start.target],
      [
        join(bin, 'codex'),
        [],
        '시험이 실패하는 까닭을 찾아 고쳐 줘.',
        { projectId: p, areaId: 'main', tabId: session.id }
      ]
    )
    await tell(session.id, {
      state: 'working',
      app: 'codex',
      title: 'Fix tests',
      used: true,
      worked: true
    })
    const now = work.get(actor, session.id)
    assert.deepEqual([now.title, now.by, now.open], ['오류 고치기', 'aibo', false])
    pc.answers = { type: 'sent', read: '화면의 글' }
    assert.equal(await work.tell(actor, session.id, '이어서 해 줘'), 'sent')
    assert.equal(await work.read(actor, session.id), '화면의 글')
    pc.answers.type = Error('busy')
    await assert.rejects(work.tell(actor, session.id, '또'), { code: 'session_busy' })
    // A window can show it although no tab was ever saved for it. A stranger's number shows nothing.
    assert.ok((await launch(session.id)).file)
    await owner.api('/api/desktop/terminal/' + p + '/main/' + randomUUID(), 'GET', undefined, 404)
    pc.answers = { start: Error('failed') }
    const count = (await list()).length
    await assert.rejects(work.start(actor, p, { agent: 'claude', title: '안 되는 것', task: '해 줘' }), {
      code: 'session_unavailable'
    })
    assert.equal((await list()).length, count)
  })

  await t.test('two that begin at the same moment keep their own conversations', async () => {
    pc.answers = { type: 'sent', start: 'waiting' }
    const begin = (task: string) => work.start(actor, p, { agent: 'codex', title: task, task })
    const [first, second] = [await begin('화면을\n고쳐 줘'), await begin('시험을 고쳐 줘')]
    const [one, two] = [randomUUID(), randomUUID()]
    // Codex says nothing about the folder, and here the second one was even quicker.
    const ts = Math.floor(Date.now() / 1000)
    await written('.codex', { ts, session_id: two, text: '시험을 고쳐 줘' })
    await written('.codex', { ts: ts + 1, session_id: one, text: '화면을\n고쳐 줘' })
    const state = { state: 'working', app: 'codex', used: true, worked: true }
    await Promise.all([tell(first.id, state), tell(second.id, state)])
    const args = async (id: string) => {
      await tell(id, { alive: false, used: true, worked: true })
      return (await launch(id)).args
    }
    await new Promise((r) => setTimeout(r, 1600))
    assert.deepEqual(await args(first.id), ['resume', one])
    assert.deepEqual(await args(second.id), ['resume', two])
  })

  await t.test('shows what a phone has started, also a plain terminal without a tab', async () => {
    const add = (agent: string) =>
      owner.api(base + '/sessions', 'POST', { projectId: p, agent }) as Promise<WorkSession>
    const all = () => owner.api(base + '/sessions?shells=1') as Promise<WorkSession[]>
    const has = (rows: WorkSession[], id: string) => rows.some((s) => s.id === id)
    const { id, by, alive } = await add('shell')
    assert.deepEqual([by, alive], ['phone', false])
    assert.equal(has(await list(), id), false, 'nothing runs before somebody looks at it')
    await tell(id, {})
    assert.equal(has(await list(), id), true, 'the PC shows it, as no tab of it does')
    // The PC opens it in a tab. From then on the tab stands for it there.
    const tab: Tab = { id, title: '터미널', kind: 'terminal', launch: { agent: 'shell' } }
    await tabs(tab)
    assert.equal(has(await list(), id), false)
    assert.equal(has(await all(), id), true, 'the phone still finds it')
    // It has no work of its own to report, only a tab.
    const row = (await all()).find((s) => s.id === id)
    assert.deepEqual([row?.plain, (await list()).some((s) => s.plain)], [true, false])
    await tell(id, { alive: false, exitCode: 0 })
    assert.equal(has(await all(), id), false)
    await tabs()
    await assert.rejects(owner.api(base + '/sessions', 'POST', { projectId: p, agent: 'rm' }))
  })

  await t.test('is still there after a restart, and shown to nobody else', async () => {
    const before = await list()
    await work.settled()
    const inert = { hasDecorator: () => true, getDecorator: () => windowProcess() }
    const app = new Proxy(inert, { get: (o, k) => Reflect.get(o, k) ?? (() => {}) })
    const next = { ...ctx, app } as unknown as Context
    await writeFile(join(data, 'sessions', 'cut-short.json'), '{"id":"x"')
    await installWorkSessions(next)
    const after = await workSessions(next)!.list(actor)
    assert.ok(after.length && after.length <= before.length)
    assert.ok(after.every((s) => !s.alive && s.state !== 'working'))
    const stranger = { ...actor, user: { ...actor.user, id: randomUUID() } }
    assert.equal((await work.list(stranger)).length, 0)
    assert.throws(() => work.get(stranger, before[0].id), { code: 'unknown_session' })
    assert.ok((await readdir(join(data, 'sessions'))).every((name) => name.endsWith('.json')))
  })
})

test(
  'L5: a session that ends at its start is told, and only then forgotten',
  { timeout: 60000 },
  async (t) => {
    await machine(t)
    // The programs of the test before are gone with its home.
    await machines(true)
    const pc = windowProcess()
    pc.answers.start = () => 'waiting'
    const { owner, ctx, w, p } = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installDesktop,
      installDesk
    ])
    const actor = {
      user: { id: owner.userId, email: '', name: '' },
      workspaceId: w,
      role: 'owner',
      deviceId: owner.deviceId,
      areaId: 'main'
    } as Actor
    const work = workSessions(ctx)!
    // A wrong login ends with a failure, a program that only prints its help ends without one.
    for (const exitCode of [1, 0]) {
      const s = await work.start(actor, p, { agent: 'claude', title: 'fix', task: 'fix it' })
      const target = { projectId: p, areaId: 'main', tabId: s.id }
      const say = 'Please log in first.'
      await pc.receive({
        change: { target, alive: false, exitCode, used: false, worked: false, say }
      })
      assert.equal((await work.list(actor, p)).length, 1)
      const [told] = await work.news(actor, p)
      assert.deepEqual([told.news, told.say], ['ended', say])
      // It could not be told after all, so it waits.
      await work.again(actor, [s.id])
      assert.equal((await work.news(actor, p)).length, 1)
      work.told(actor, [s.id])
      assert.deepEqual(await work.list(actor, p), [])
    }
  }
)

test('the three lists of requests read as one', () => {
  assert.deepEqual(
    entries(
      [
        '"cut in the middle"}',
        JSON.stringify({
          display: 'a',
          timestamp: 1,
          project: '/p',
          sessionId: 's1',
          pastedContents: {}
        }),
        JSON.stringify({ display: 'b', timestamp: 2, workspace: '/w', conversationId: 's2' }),
        JSON.stringify({ text: 'c', ts: 3, session_id: 's3' }),
        JSON.stringify({ unknown: true }),
        ''
      ].join('\n')
    ),
    [
      { at: 1, id: 's1', text: 'a', folder: '/p' },
      { at: 2, id: 's2', text: 'b', folder: '/w' },
      { at: 3000, id: 's3', text: 'c' }
    ]
  )
})

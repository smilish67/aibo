import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { BoardCard, Tab } from '@aibo/protocol'
import { installDesk } from '../src/desk/index.ts'
import { layoutOf } from '../src/desk/views.ts'
import { installDesktop } from '../src/desktop/index.ts'
import type { WorkSession } from '../src/desktop/work-sessions.ts'
import type { Actor } from '../src/contract.ts'
import { live } from './live.ts'
import { machine, windowProcess } from './stand-in-pc.ts'

test('windows on the canvas', { timeout: 60000 }, async (t) => {
  await machine(t)
  const pc = windowProcess()
  const { owner, ctx, w, p, base, project } = await live(t, [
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
  const board: Tab = { id: 'board', title: '보드', kind: 'board' }
  const tabs = (...more: Tab[]) =>
    owner.api(project + '/tabs', 'PUT', { projectId: p, tabs: [board, ...more], activeTabId: 'board' })
  const terminal = (agent: 'claude' | 'shell', title: string): Tab => ({
    id: randomUUID(),
    title,
    kind: 'terminal',
    launch: { agent }
  })
  const launch = (id: string) => owner.api('/api/desktop/terminal/' + p + '/main/' + id)
  const cards = () => owner.api(project + '/board') as Promise<BoardCard[]>
  const card = async (id: string) => (await cards()).find((c) => c.id === id)!
  const sessions = () => owner.api(base + '/sessions') as Promise<WorkSession[]>
  const takeOut = (body: object, status = 200) =>
    owner.api(project + '/windows', 'POST', body, status) as Promise<{ id: string; fresh: boolean }>
  const tell = (id: string, change: object) =>
    pc.receive({
      change: {
        target: { projectId: p, areaId: 'main', tabId: id },
        alive: true,
        used: true,
        worked: true,
        ...change
      }
    })
  const trash = (c: BoardCard, restore = false) =>
    owner.api(project + '/board/trash', 'POST', {
      items: [{ id: c.id, revision: c.revision }],
      restore
    })

  await t.test('a session shows its own name and state, and exists once', async () => {
    const agent = terminal('claude', 'Claude Code')
    await tabs(agent)
    await launch(agent.id)
    await tell(agent.id, { state: 'working', app: 'claude-code', title: '시험 고치기' })
    const { id, fresh } = await takeOut({ window: 'session', refId: agent.id })
    assert.equal(fresh, true)
    let c = await card(id)
    assert.deepEqual(
      [c.cardType, c.personal, c.payload.title, c.payload.status, c.width, c.height],
      ['live_ref', true, '시험 고치기', '일하는 중', 640, 420]
    )
    await tell(agent.id, { state: 'blocked', kind: 'question', title: '배포 준비' })
    c = await card(id)
    assert.deepEqual([c.payload.title, c.payload.status], ['배포 준비', '질문 있음'])

    // Once more, now with a place: the same window, moved.
    assert.deepEqual(await takeOut({ window: 'session', refId: agent.id }), {
      id,
      title: '배포 준비',
      fresh: false
    })
    await takeOut({ window: 'session', refId: agent.id, x: 900, y: 40 })
    c = await card(id)
    assert.deepEqual([c.x, c.y], [900, 40])
    assert.equal((await cards()).length, 1)

    // Someone who moves the card cannot make it show something else.
    await owner.api(project + '/board/' + id, 'PUT', {
      ...c,
      x: 10,
      width: 500,
      payload: { ...c.payload, refId: randomUUID() }
    })
    c = await card(id)
    assert.deepEqual([c.x, c.width, c.payload.refId], [10, 500, agent.id])

    const [seen] = await layoutOf(ctx, actor, p)
    assert.deepEqual(
      [seen.kind, seen.title, seen.about, seen.session],
      ['session', '배포 준비', '질문 있음', agent.id]
    )
    await takeOut({ window: 'session', refId: randomUUID() }, 404)
    await trash(c)
    assert.equal((await cards()).length, 0)
    assert.equal((await sessions()).length, 1, 'taking the window away ends nothing')
  })

  await t.test('a page keeps where it went, and a file its place in the folder', async () => {
    const refId = randomUUID()
    const { id } = await takeOut({
      window: 'page',
      refId,
      url: 'https://example.org/a',
      title: '첫 화면'
    })
    const before = await card(id)
    await owner.api(project + '/windows/' + id, 'PATCH', {
      url: 'https://example.org/b',
      title: '다음 화면'
    })
    const after = await card(id)
    assert.deepEqual([after.payload.url, after.payload.title], ['https://example.org/b', '다음 화면'])
    assert.equal(after.revision, before.revision, 'nobody loses a card out of the hand for that')
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)'])
      await takeOut({ window: 'page', refId: randomUUID(), url, title: 'x' }, 400)

    const file = await takeOut({ window: 'file', path: 'src/main.ts' })
    assert.equal((await card(file.id)).payload.title, 'main.ts')
    assert.equal((await takeOut({ window: 'file', path: 'src/main.ts' })).id, file.id)
    await owner.api(
      project + '/windows/' + file.id,
      'PATCH',
      { url: 'https://example.org', title: 'x' },
      404
    )
    // The board itself makes no windows: it could not tell what they may show.
    await owner.api(
      project + '/board',
      'POST',
      { cardType: 'live_ref', payload: { refType: 'window', window: 'file', path: '/etc/passwd' } },
      400
    )
    for (const c of await cards()) await trash(c)
  })

  await t.test('a plain terminal lives as long as a tab or a window shows it', async () => {
    const shell = terminal('shell', '서버')
    await tabs(shell)
    await launch(shell.id)
    await tell(shell.id, {})
    const { id } = await takeOut({ window: 'session', refId: shell.id })
    assert.equal((await card(id)).payload.title, '서버')
    const [known] = (await sessions()).filter((s) => s.id === shell.id)
    assert.deepEqual([known.agent, known.alive], ['shell', true])

    const ended = () => pc.of('end').filter((m) => m.target?.tabId === shell.id).length
    const later = async () => {
      t.mock.timers.tick(20000)
      t.mock.timers.reset()
      await new Promise((r) => setTimeout(r, 60))
      t.mock.timers.enable({ apis: ['setTimeout'] })
    }
    t.mock.timers.enable({ apis: ['setTimeout'] })
    await tabs()
    await later()
    assert.equal(ended(), 0, 'its window is still there')
    await trash(await card(id))
    const [gone] = await owner.api(project + '/board/trash')
    assert.equal(gone.title, '서버')
    await trash({ ...gone, id } as BoardCard, true)
    await later()
    assert.equal(ended(), 0, 'and there again after Undo')
    await trash(await card(id))
    await later()
    assert.equal(ended(), 1)
    t.mock.timers.reset()

    // After a restart nothing is known about it but the card.
    await trash({ ...gone, id, revision: (await owner.api(project + '/board/trash'))[0].revision }, true)
    await tell(shell.id, { alive: false, used: false })
    assert.equal((await sessions()).filter((s) => s.id === shell.id).length, 0)
    assert.match((await launch(shell.id)).file, /sh$|wsl/)
    await owner.api('/api/desktop/terminal/' + p + '/main/' + randomUUID(), 'GET', undefined, 404)
  })

  await t.test('nobody else sees them', async () => {
    const mine = (await cards()).length
    assert.ok(mine > 0)
    const guest = {
      ...actor,
      user: { ...actor.user, id: randomUUID() }
    }
    assert.equal((await layoutOf(ctx, guest, p)).length, 0)
  })
})

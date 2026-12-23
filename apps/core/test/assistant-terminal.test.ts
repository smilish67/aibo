import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { orcaHost, pair } from '../../../scripts/orca.ts'
import { sql } from '../db/connect.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import type { OpenTerminal } from '../src/assistant/terminal.ts'
import { installRelay } from '../src/relay/server.ts'
import { live } from './live.ts'

async function setup(t: TestContext, local = false) {
  const keys = ['AIBO_DESKTOP_TOKEN', 'ORCA_CLI_COMMAND', 'ORCA_PAIRING_CODE']
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  })
  delete process.env.AIBO_DESKTOP_TOKEN
  if (local) process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
  let open!: OpenTerminal
  const server = await live(t, [
    installDesk,
    installDesktop,
    async (ctx) => {
      open = (await installRelay(ctx)).terminal
    }
  ])
  process.env.ORCA_CLI_COMMAND = join(server.data, 'unavailable')
  const { owner, w, p, origin, data } = server
  const actor: Actor = {
    user: (await owner.api('/api/auth/me')).user,
    deviceId: owner.deviceId,
    workspaceId: w,
    role: 'owner'
  }
  async function connect(host: Parameters<typeof pair>[3]) {
    const key = (await readFile(join(data, '.secrets', 'relay'), 'utf8')).trim()
    const socket = pair(origin, key, p, host)
    t.after(() => {
      socket.terminate()
    })
    await once(socket, 'open')
  }
  /** The tab that opening led to. */
  async function opened(...args: Parameters<OpenTerminal>) {
    const result = await open(...args)
    assert.ok('tabId' in result, JSON.stringify(result))
    return result
  }
  async function refused(...args: Parameters<OpenTerminal>) {
    const result = await open(...args)
    assert.ok('refused' in result, JSON.stringify(result))
    return result.refused
  }
  return { ...server, actor, open, opened, refused, connect }
}

test('paired owner creates and reattaches only project shells without sending input or returning screen data', async (t) => {
  const { opened, refused, actor, p, owner, project, connect, base } = await setup(t)
  await refused(actor, p)
  const calls: string[] = []
  let exited = false
  const host = await orcaHost('path:/isolated', async (group, op, ...args) => {
    if (group === 'worktree') return { worktree: { id: 'repo::/isolated', path: '/isolated' } }
    calls.push(op)
    if (op === 'create') {
      assert.deepEqual(args.slice(0, 3), ['--worktree', 'id:repo::/isolated', '--title'])
      assert.equal(args.length, 4)
      return { terminal: { handle: 'term_private' + calls.length, worktreeId: 'repo::/isolated' } }
    }
    if (op === 'read')
      return {
        terminal: { handle: args[1], status: exited ? 'exited' : 'running', tail: ['sensitive-screen'] }
      }
    throw Error('rejected')
  })
  await connect(host)
  const both = await Promise.all([opened(actor, p).catch(() => null), refused(actor, p)])
  const first = both[0]!
  assert.match(both[1], /just being opened/)
  assert.equal(first.startShell, false)
  const tabs = await owner.api(project + '/tabs')
  assert.equal(tabs.activeTabId, first.tabId)
  const id = tabs.tabs[1].resourceId
  assert.deepEqual(tabs.tabs, [
    { id: 'board', title: '보드', kind: 'board' },
    { id: first.tabId, kind: 'terminal', title: '터미널', resourceId: id }
  ])
  // A shell that ended is not attached again. The relay keeps a frame for a moment, so this comes
  // before anything has read it.
  exited = true
  await owner.api(project + '/tabs', 'PUT', { projectId: p, tabs: [tabs.tabs[0]], activeTabId: 'board' })
  const before = await owner.api(project + '/tabs')
  await refused(actor, p)
  assert.deepEqual(await owner.api(project + '/tabs'), before)
  exited = false
  const fresh = await opened(actor, p)
  const same = await opened(actor, p)
  assert.equal(same.tabId, fresh.tabId)
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 2)
  assert.doesNotMatch(JSON.stringify([first, fresh, same]), /term_private|sensitive-screen|isolated/)
  await owner.api(project + '/terminal/sessions', 'POST', {})
  assert.match(await refused(actor, p), /several terminals/)
  assert.deepEqual(
    calls.filter((op) => op !== 'read'),
    ['create', 'create', 'create']
  )
  assert.deepEqual(await owner.api(project + '/board'), [])
  assert.deepEqual(await owner.api(base + '/approvals'), [])
})

test('refuses unscoped calls, stale devices, foreign projects and role changes before creating a terminal', async (t) => {
  const { open, refused, actor, p, owner, base, project, connect, db, w } = await setup(t)
  const calls: string[] = []
  await connect(async (job) => {
    calls.push(job.op)
    await db.rows(
      sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w} AND user_id=${owner.userId}`
    )
    return []
  })
  const other = await owner.api(base + '/projects', 'POST', { name: 'Second' })
  await refused(actor, other.id)
  await refused({ ...actor, areaId: randomUUID() }, p)
  for (const a of [
    { ...actor, role: 'member' as const },
    { ...actor, deviceId: randomUUID() },
    { ...actor, workspaceId: randomUUID() }
  ]) {
    await assert.rejects(open(a, p), { statusCode: 403 })
  }
  await assert.rejects(open(actor, p, AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(calls, [])
  await assert.rejects(open(actor, p), { statusCode: 403 })
  assert.deepEqual(calls, ['list'])
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 1)
})

test('local shell tab resolves through native descriptor, stays in its own area and never targets an agent', async (t) => {
  const { opened, refused, actor, p, owner, project, connect, db } = await setup(t, true)
  let relayCalls = 0
  await connect(async () => {
    relayCalls++
    return []
  })
  const area = await owner.api(project + '/areas', 'POST', { name: 'Other' })
  const scoped = { ...actor, areaId: area.id }
  const url = project + '/tabs?area=' + area.id
  const agentId = randomUUID()
  const tabs = await owner.api(url)
  tabs.tabs.push({ id: agentId, kind: 'terminal', title: 'Agent', launch: { agent: 'codex' } })
  await owner.api(url, 'PUT', tabs)
  const made = await opened(scoped, p)
  const id = made.tabId
  assert.notEqual(id, agentId)
  assert.equal(made.startShell, true)
  const saved = await owner.api(url)
  assert.equal(saved.activeTabId, id)
  assert.deepEqual(saved.tabs[2].launch, { agent: 'shell' })
  const launch = await owner.api('/api/desktop/terminal/' + p + '/' + area.id + '/' + id)
  assert.equal(launch.cwd, area.folder)
  assert.deepEqual(launch.args, [])
  assert.deepEqual(await opened(scoped, p), { tabId: id, startShell: false })
  // The main area has its own.
  assert.notEqual((await opened(actor, p)).tabId, id)
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 2)
  await db.rows(sql`UPDATE project_areas SET host='wsl:unavailable' WHERE id=${area.id}`)
  await refused(scoped, p)
  assert.equal(relayCalls, 0)
})

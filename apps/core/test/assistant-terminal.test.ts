import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { orcaHost, pair } from '../../../scripts/orca.ts'
import { sql } from '../db/connect.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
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
  let tools!: Awaited<ReturnType<typeof installRelay>>
  const server = await live(t, [
    installDesk,
    installDesktop,
    async (ctx) => {
      tools = await installRelay(ctx)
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
  return { ...server, actor, tools, connect }
}

test('paired owner creates, selects and reattaches only project shells without sending input or returning screen data', async (t) => {
  const { tools, actor, p, owner, project, connect, base } = await setup(t)
  assert.ok((await tools.terminal(actor, p, { action: 'open' })).refused)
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
  const status = await tools.orca(actor, p, { action: 'workspace' })
  assert.deepEqual(status.facts, { projectKey: 'DR', source: 'relay', orcaVerified: true, count: 0 })
  const first = await tools.terminal(actor, p, { action: 'open' })
  const tabId = first.answer.target!.tabId
  const tabs = await owner.api(project + '/tabs')
  assert.equal(tabs.activeTabId, tabId)
  const id = tabs.tabs[1].resourceId
  assert.deepEqual(tabs.tabs, [
    { id: 'board', title: '보드', kind: 'board' },
    { id: tabId, kind: 'terminal', title: '터미널', resourceId: id }
  ])
  const list = await tools.orca(actor, p, { action: 'list' })
  assert.deepEqual((list.facts as { terminals: unknown }).terminals, [{ id, number: 1 }])
  const same = await tools.terminal(actor, p, { action: 'open' })
  assert.equal(same.answer.target?.tabId, tabId)
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 2)
  await owner.api(project + '/tabs', 'PUT', { projectId: p, tabs: [tabs.tabs[0]], activeTabId: 'board' })
  const attach = await tools.terminal(actor, p, { action: 'open', id })
  assert.ok(attach.answer.target)
  assert.equal((await owner.api(project + '/tabs')).tabs[1].resourceId, id)
  assert.doesNotMatch(
    JSON.stringify([status, list, first, same, attach]),
    /term_private|sensitive-screen|isolated/
  )
  await tools.terminal(actor, p, { action: 'new' })
  assert.ok((await tools.terminal(actor, p, { action: 'open' })).refused)
  assert.ok((await tools.terminal(actor, p, { action: 'open', id: randomUUID() })).refused)
  const before = await owner.api(project + '/tabs')
  // The relay caches frames for 400 ms. Test exit on a shell with no cached frame.
  const fresh = before.tabs[2].resourceId
  exited = true
  assert.ok((await tools.terminal(actor, p, { action: 'open', id: fresh })).refused)
  assert.deepEqual(await owner.api(project + '/tabs'), before)
  assert.deepEqual(
    calls.filter((op) => op !== 'read'),
    ['create', 'create']
  )
  assert.equal(calls.at(-1), 'read')
  assert.deepEqual(await owner.api(project + '/board'), [])
  assert.deepEqual(await owner.api(base + '/approvals'), [])
})

test('refuses unscoped calls, stale devices, foreign projects and role changes before creating a terminal', async (t) => {
  const { tools, actor, p, owner, base, project, connect, db, w } = await setup(t)
  const calls: string[] = []
  await connect(async (job) => {
    calls.push(job.op)
    await db.rows(
      sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w} AND user_id=${owner.userId}`
    )
    return []
  })
  const other = await owner.api(base + '/projects', 'POST', { name: 'Second' })
  assert.ok((await tools.terminal(actor, other.id, { action: 'new' })).refused)
  assert.ok((await tools.terminal({ ...actor, areaId: randomUUID() }, p, { action: 'open' })).refused)
  for (const a of [
    { ...actor, role: 'member' as const },
    { ...actor, deviceId: randomUUID() },
    { ...actor, workspaceId: randomUUID() }
  ]) {
    await assert.rejects(tools.terminal(a, p, { action: 'open' }), { statusCode: 403 })
  }
  for (const input of [
    { action: 'open', command: 'pwd' },
    { action: 'new', id: randomUUID() },
    { action: 'open', id: 'term_private' },
    { action: 'send' }
  ]) {
    await assert.rejects(tools.terminal(actor, p, input as { action: 'open' }), { name: 'ZodError' })
  }
  await assert.rejects(
    async () => tools.orca(actor, p, { action: 'list', args: ['--all'] } as { action: 'list' }),
    { name: 'ZodError' }
  )
  await assert.rejects(tools.terminal(actor, p, { action: 'open' }, AbortSignal.abort()), {
    name: 'AbortError'
  })
  assert.deepEqual(calls, [])
  await assert.rejects(tools.terminal(actor, p, { action: 'new' }), { statusCode: 403 })
  assert.deepEqual(calls, ['list'])
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 1)
})

test('local shell tab resolves through native descriptor, stays in its own area and never targets an agent', async (t) => {
  const { tools, actor, p, owner, project, connect, db } = await setup(t, true)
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
  assert.ok((await tools.terminal(scoped, p, { action: 'open', id: agentId })).refused)
  const opened = await tools.terminal(scoped, p, { action: 'open' })
  const id = opened.answer.target!.tabId
  const saved = await owner.api(url)
  assert.equal(saved.activeTabId, id)
  assert.deepEqual(saved.tabs[2].launch, { agent: 'shell' })
  const launch = await owner.api('/api/desktop/terminal/' + p + '/' + area.id + '/' + id)
  assert.equal(launch.cwd, area.folder)
  assert.deepEqual(launch.args, [])
  assert.ok((await tools.terminal(actor, p, { action: 'open', id })).refused)
  assert.equal((await owner.api(project + '/tabs')).tabs.length, 1)
  assert.equal((await tools.terminal(scoped, p, { action: 'open', id })).answer.target?.tabId, id)
  await db.rows(sql`UPDATE project_areas SET host='wsl:unavailable' WHERE id=${area.id}`)
  assert.ok((await tools.terminal(scoped, p, { action: 'new' })).refused)
  assert.equal(relayCalls, 0)
})

test('local CLI receives only fixed local argv in the exact saved cwd and returns bounded metadata', async (t) => {
  const { tools, actor, p, owner, project, data } = await setup(t, true)
  const [{ folder }] = await owner.api(project + '/areas')
  const file = join(data, 'isolated orca')
  process.env.ORCA_CLI_COMMAND = file
  process.env.ORCA_PAIRING_CODE = 'private-pairing'
  await writeFile(
    file,
    `#!${process.execPath}
    const fs=require('node:fs')
    const cwd=process.cwd(), id='repo::'+cwd
    const mode=fs.readFileSync(__dirname+'/mode','utf8')
    const args=process.argv.slice(2)
    if(process.env.AIBO_DESKTOP_TOKEN || process.env.ORCA_PAIRING_CODE || process.env.ORCA_TERMINAL_HANDLE) process.exit(1)
    const show=args[0]==='worktree'
    const expected=show?['worktree','show','--worktree','path:'+cwd]:['terminal','list','--worktree','id:'+id,'--limit','100']
    if(cwd!==${JSON.stringify(folder)} || JSON.stringify(args)!==JSON.stringify([...expected,'--environment','local','--json'])) process.exit(1)
    fs.appendFileSync(__dirname+'/calls',show?'w':'t')
    if(mode==='invalid') process.stdout.write('invalid')
    const worktree={id,repoId:'repo',path:mode==='wrong'?cwd+'/child':cwd,hostId:mode==='remote'?'ssh':'local',address:{environment:'local'},isArchived:false,isBare:false,isMainWorktree:true,comment:'private-note'}
    const terminals=[{worktreeId:mode==='foreign'?'other':id,handle:'term_private',title:'private-title'}]
    process.stdout.write(JSON.stringify({ok:true,result:show?{worktree}:{terminals}}))
  `,
    { mode: 0o700 }
  )
  const mode = join(data, 'mode')
  await writeFile(mode, 'ok')
  await tools.terminal(actor, p, { action: 'new' })
  const info = await tools.orca(actor, p, { action: 'workspace' })
  assert.equal((info.facts as { mainWorktree: boolean }).mainWorktree, true)
  const list = await tools.orca(actor, p, { action: 'list' })
  assert.equal((list.facts as { terminalCount: number }).terminalCount, 1)
  assert.equal((list.facts as { count: number }).count, 1)
  assert.doesNotMatch(JSON.stringify([info, list]), /private|repo::|aibo-live/)
  for (const value of ['wrong', 'remote', 'invalid', 'foreign']) {
    await writeFile(mode, value)
    const result = await tools.orca(actor, p, { action: 'list' })
    assert.equal((result.facts as { orcaVerified: boolean }).orcaVerified, false)
    assert.equal((result.facts as { terminalCount?: number }).terminalCount, undefined)
  }
  assert.equal(await readFile(join(data, 'calls'), 'utf8'), 'wwtwwwwt')
})

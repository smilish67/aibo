import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installStyle, proposeStyle, styleInstruction, type Style } from '../src/assistant/style.ts'
import { fail } from '../src/contract.ts'
import { installSecurity } from '../src/security/index.ts'
import { startSession } from '../src/security/identity.ts'
import { fixture } from './fixture.ts'

delete process.env.PUBLIC_ORIGIN

async function setup(t: TestContext) {
  const f = await fixture(t, [installSecurity, async (ctx) => installStyle(ctx)])
  const { app, db, u, p, base, actor, ctx } = f
  async function session(user: string) {
    const { token, deviceId } = await startSession(db, user)
    return { cookie: 'aibo_session=' + token, 'x-aibo-device': deviceId }
  }
  const headers = await session(u)
  actor.deviceId = headers['x-aibo-device']
  const url = base + '/projects/' + p + '/reply-style'
  const workspace = base + '/reply-style'
  const get = async (path = url, auth = headers) => {
    const res = await app.inject({ url: path, headers: auth })
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['cache-control'], 'no-store')
    return res.json()
  }
  const post = (revision: string, decision: string, path = url, auth = headers) =>
    app.inject({ method: 'POST', url: path, headers: auth, payload: { revision, decision } })
  const propose = (style: Style, project: string = p, request: string = randomUUID()) =>
    proposeStyle(ctx, actor, project, request, style)
  const instruction = (project: string = p) => styleInstruction(ctx, actor, project)
  return {
    ...f,
    headers,
    session,
    get,
    post,
    url,
    workspace,
    propose,
    instruction,
    dir: join(f.data, 'reply-styles')
  }
}

test('Only an explicit choice changes instructions, with one undo and a reset', async (t) => {
  const { get, post, propose, instruction, dir, p } = await setup(t)
  const decide = async (decision: string) => {
    const r = await post((await get()).revision, decision)
    assert.equal(r.statusCode, 200)
    return r.json()
  }
  assert.equal(await instruction(), '')
  assert.equal((await post((await get()).revision, 'accept')).statusCode, 409)
  await assert.rejects(propose('arbitrary' as Style))
  const id = 'private-request'
  await propose('concise', p, id)
  assert.equal((await get()).pending, 'concise')
  assert.equal(await instruction(), '')
  await decide('decline')
  await propose('concise', p, id)
  assert.equal((await get()).pending, undefined)
  assert.equal(await instruction(), '')
  const raw = await readFile(join(dir, (await readdir(dir))[0]), 'utf8')
  assert.ok(!raw.includes(id) && !raw.includes(p))
  await propose('concise')
  assert.equal((await decide('accept')).current, 'concise')
  assert.match(await instruction(), /just the main points/)
  await propose('detailed')
  assert.match(await instruction(), /just the main points/)
  assert.equal((await decide('accept')).previous, 'concise')
  assert.match(await instruction(), /in detail/)
  assert.equal((await decide('undo')).current, 'concise')
  assert.equal((await post((await get()).revision, 'undo')).statusCode, 409)
  assert.equal((await decide('reset')).current, 'default')
  assert.equal(await instruction(), '')
  assert.equal((await decide('undo')).current, 'concise')
  await propose('default')
  assert.match(await instruction(), /just the main points/)
  await decide('accept')
  assert.equal(await instruction(), '')
})

test('Replaced proposals, concurrent decisions, stale undo and forged writes fail closed', async (t) => {
  const { app, ctx, url, headers, get, post, propose } = await setup(t)
  await propose('concise')
  const old = await get()
  await propose('detailed')
  const { revision, pending } = await get()
  assert.equal(pending, 'detailed')
  assert.equal((await post(old.revision, 'accept')).statusCode, 409)
  assert.equal((await post(revision, 'reset')).statusCode, 409)
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { revision, decision: 'accept', style: 'concise' }
      })
    ).statusCode,
    400
  )
  const results = await Promise.all([post(revision, 'accept'), post(revision, 'accept')])
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409])
  const accepted = await get()
  assert.equal(accepted.current, 'detailed')
  assert.equal(accepted.pending, undefined)
  await propose('concise')
  assert.equal((await post(accepted.revision, 'undo')).statusCode, 409)
  const before = await get()
  ctx.security.guard = async (_, input) => {
    assert.equal(input.tier, 1)
    fail(403, 'forbidden')
  }
  await assert.rejects(propose('default'), { code: 'forbidden' })
  assert.equal((await post(before.revision, 'accept')).statusCode, 403)
  assert.deepEqual(await get(), before)
})

test('Real sessions isolate users, workspaces and projects and recheck membership on every operation', async (t) => {
  const {
    app,
    ctx,
    actor,
    w,
    u,
    p,
    base,
    url,
    db,
    get,
    post,
    propose,
    workspace,
    session,
    headers,
    instruction
  } = await setup(t)
  const other = randomUUID(),
    tenant = randomUUID(),
    project = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${other},'other@example.invalid','Other','!')`
  )
  await db.rows(sql`INSERT INTO workspaces(id,name,slug) VALUES(${tenant},'Other','other')`)
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${other},'member'),(${tenant},${u},'member')`
  )
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${project},${w},'PR','Other')`
  )
  const second = await session(other)
  await propose('concise')
  await propose('detailed', '')
  const pending = await get()
  assert.equal((await get(workspace)).pending, 'detailed')
  assert.equal((await get(workspace.replace(w, tenant))).pending, undefined)
  assert.equal((await get(url.replace(p, project))).pending, undefined)
  assert.equal((await get(url, second)).pending, undefined)
  assert.equal((await post(pending.revision, 'accept', url, second)).statusCode, 409)
  assert.equal((await post(pending.revision, 'accept', workspace)).statusCode, 409)
  assert.equal((await app.inject(url)).statusCode, 401)
  assert.equal(
    (await app.inject({ url, headers: { ...headers, 'x-aibo-device': randomUUID() } })).statusCode,
    401
  )
  assert.equal((await app.inject({ url: url.replace(w, tenant), headers })).statusCode, 404)
  assert.equal(
    (await app.inject({ url: base + '/reply-style?projectId=' + p, headers })).statusCode,
    400
  )
  await assert.rejects(proposeStyle(ctx, { ...actor, workspaceId: tenant }, p, randomUUID(), 'concise'))
  assert.equal((await post(pending.revision, 'accept')).statusCode, 200)
  assert.equal((await get(url, await session(u))).current, 'concise')
  assert.equal((await get(url, second)).current, 'default')
  assert.equal(await instruction(''), '')
  assert.equal(await instruction(project), '')
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  assert.equal((await app.inject({ url, headers })).statusCode, 404)
  await assert.rejects(instruction(), { code: 'project_not_found' })
  const ws = await get(workspace)
  await db.rows(sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`)
  assert.equal((await app.inject({ url: workspace, headers })).statusCode, 403)
  assert.equal((await post(ws.revision, 'accept', workspace)).statusCode, 403)
  await assert.rejects(propose('concise', ''), { code: 'forbidden' })
  await assert.rejects(instruction(''), { code: 'forbidden' })
})

test('Refuse linked files, substituted directories, foreign scopes and untrusted instructions on disk', async (t) => {
  const { data, dir, propose, instruction } = await setup(t)
  const trap = join(data, 'trap')
  await mkdir(trap)
  await symlink(trap, dir, 'junction')
  await assert.rejects(propose('concise'))
  assert.deepEqual(await readdir(trap), [])
  await unlink(dir)
  await propose('concise')
  const path = join(dir, (await readdir(dir))[0])
  const target = join(data, 'target')
  await rename(path, target)
  for (const make of [symlink, link]) {
    await make(target, path)
    await assert.rejects(instruction())
    await assert.rejects(propose('detailed'))
    await unlink(path)
  }
  const record = JSON.parse(await readFile(target, 'utf8'))
  await writeFile(path, JSON.stringify({ ...record, scope: '0'.repeat(64) }))
  await assert.rejects(instruction(), { code: 'invalid_scope' })
  await writeFile(path, JSON.stringify({ ...record, current: 'untrusted instruction' }))
  await assert.rejects(instruction())
})

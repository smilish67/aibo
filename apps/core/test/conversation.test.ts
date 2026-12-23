import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  link,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { fixture } from './fixture.ts'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import {
  earlierAnswer,
  earlierTurns,
  installConversation,
  saveTurn
} from '../src/assistant/conversation.ts'
import { insertCard } from '../src/desk/board.ts'
import type { Actor, Context } from '../src/contract.ts'

const turn = (id: string) => ({
  id,
  prompt: '질문 ' + id,
  reply: { text: '답변 ' + id },
  restricted: false
})
async function setup(t: TestContext, native = false) {
  const cleared: [string, string][] = []
  const install = async (ctx: Context) => {
    if (native) ctx.app.decorate('pcWelcome', true)
    installConversation(ctx, (a, p) => cleared.push([p, a.areaId ?? 'main']))
  }
  const f = await fixture(t, [install])
  const url = f.base + '/projects/' + f.p + '/conversation'
  const get = async (path = url) => {
    const response = await f.app.inject(path)
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    return response.json()
  }
  const headers = () => ({ 'x-aibo-device': f.actor.deviceId })
  const clear = async (path = url) => {
    const res = await f.app.inject({
      method: 'DELETE',
      url: path,
      headers: headers(),
      payload: { undo: true }
    })
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['cache-control'], 'no-store')
    return res.json<{ undoToken?: string }>().undoToken
  }
  const undo = async (undoToken: string, path = url) => {
    const res = await f.app.inject({
      method: 'POST',
      url: path,
      headers: headers(),
      payload: { undoToken }
    })
    assert.ok(!res.body.includes(undoToken))
    return res.statusCode
  }
  return { ...f, cleared, url, get, install, clear, undo, dir: join(f.data, 'conversations') }
}

test('Undo requires the original viewer, including the actual device on a shared native profile', async (t) => {
  const { ctx, app, db, p, actor, url, dir, clear, undo, get, base, u, cleared } = await setup(t, true)
  await db.rows(sql`UPDATE users SET password_hash='pc-v1$auto$test' WHERE id=${u}`)
  const second = randomUUID()
  await db.rows(
    sql`INSERT INTO users(id,email,name,password_hash) VALUES(${second},'second@example.invalid','Second','!')`
  )
  const area = randomUUID()
  await db.rows(sql`INSERT INTO project_areas(project_id,user_id,id,name,kind,folder,host,branch)
    VALUES(${p},${u},${area},'other','managed',NULL,'local',NULL)`)
  await saveTurn(ctx, actor, p, turn('first'))
  const device = actor.deviceId
  actor.deviceId = randomUUID()
  assert.equal((await get()).length, 1)
  actor.deviceId = device
  assert.equal((await app.inject({ method: 'DELETE', url, payload: { undo: true } })).statusCode, 401)
  const token = await clear()
  assert.ok(token)
  assert.deepEqual(await readdir(dir), [])
  assert.deepEqual(await get(), [])
  assert.equal(
    (await app.inject({ method: 'POST', url, payload: { undoToken: token } })).statusCode,
    401
  )
  assert.equal(await undo(token, base + '/conversation'), 410)
  assert.equal(await undo(token, url + '?area=' + area), 410)
  actor.deviceId = randomUUID()
  assert.equal(await undo(token), 410)
  actor.deviceId = device
  actor.user.id = second
  assert.equal(await undo(token), 410)
  actor.user.id = u
  actor.role = 'guest'
  assert.equal(await undo(token), 403)
  actor.role = 'owner'
  assert.equal(await undo('x'.repeat(43)), 410)
  assert.equal(await undo(token), 200)
  assert.equal((await get())[0].id, 'first')
  assert.ok(!(await readFile(join(dir, (await readdir(dir))[0]), 'utf8')).includes(token))
  assert.deepEqual(cleared, [[p, 'main']])
})

test('Concurrent clears, duplicate undo and new turns serialize with newest content winning', async (t) => {
  const { ctx, actor, p, clear, undo, get, app, url } = await setup(t)
  const save = (id: string) => saveTurn(ctx, actor, p, turn(id))
  await save('discard')
  const tokens = (await Promise.all([clear(), clear()])).filter((s): s is string => !!s)
  assert.equal(tokens.length, 1)
  assert.equal(await undo(tokens[0]), 410)
  await save('old')
  await save('retry')
  const token = await clear()
  assert.ok(token)
  await saveTurn(ctx, actor, p, { ...turn('retry'), reply: { text: '새 답변' } })
  const [one, two] = await Promise.all([undo(token), undo(token), save('new')])
  assert.deepEqual([one, two].sort(), [200, 410])
  assert.deepEqual(
    (await get()).map((row: { text: string }) => row.text),
    ['답변 old', '새 답변', '답변 new']
  )
  const last = await clear()
  assert.ok(last)
  assert.deepEqual((await app.inject({ method: 'DELETE', url })).json(), { cleared: true })
  assert.equal(await undo(last), 410)
  assert.deepEqual(await get(), [])
})

test('Undo expires within twelve seconds and cannot be replayed in a reconstructed Core', async (t) => {
  const { ctx, actor, p, clear, undo, get, data, db, install, url } = await setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await saveTurn(ctx, actor, p, turn('before'))
  const token = await clear()
  assert.ok(token)
  const snapshot = join(data, 'restart.sqlite')
  await db.rows(sql`VACUUM INTO ${snapshot}`)
  const restarted = await createApp(
    await connect('sqlite:' + snapshot),
    [
      async (c) => {
        c.security = ctx.security
      },
      install
    ],
    data
  )
  t.after(() => restarted.close())
  const res = await restarted.inject({
    method: 'POST',
    url,
    headers: { 'x-aibo-device': actor.deviceId },
    payload: { undoToken: token }
  })
  assert.equal(res.statusCode, 410)
  t.mock.timers.tick(12_000)
  assert.equal(await undo(token), 410)
  assert.deepEqual(await get(), [])
})

test('Undo never writes back the words that led to something gone by now', async (t) => {
  const { ctx, db, actor, p, clear, undo, dir, get } = await setup(t)
  for (const id of ['revoked', 'retained']) {
    await insertCard(db, actor, p, {
      id,
      cardType: 'artifact',
      personal: true,
      payload: { artifactType: 'document', title: id, text: id }
    })
    await saveTurn(ctx, actor, p, {
      ...turn(id),
      reply: { text: '답변 ' + id, links: [{ kind: 'report', projectId: p, id, label: id }] }
    })
  }
  const token = await clear()
  assert.ok(token)
  await db.rows(sql`UPDATE board_cards SET removed_at='removed' WHERE id='revoked'`)
  assert.equal(await undo(token), 200)
  const raw = await readFile(join(dir, (await readdir(dir))[0]), 'utf8')
  assert.ok(!raw.includes('답변 revoked') && !raw.includes('질문 revoked'))
  const [revoked, retained] = await get()
  assert.deepEqual(revoked, { id: 'revoked', restricted: true })
  assert.equal(retained.text, '답변 retained')
})

test('An answer that an earlier version kept with what it was read from is not shown', async (t) => {
  const { ctx, actor, p, dir, get, clear, undo } = await setup(t)
  await saveTurn(ctx, actor, p, turn('old'))
  const path = join(dir, (await readdir(dir))[0])
  const stored = JSON.parse(await readFile(path, 'utf8'))
  stored.turns[0].access = { cards: [], issues: [], discussions: [], categories: [] }
  await writeFile(path, JSON.stringify(stored))
  assert.deepEqual(await get(), [{ id: 'old', restricted: true }])
  assert.deepEqual(await earlierTurns(ctx, actor, p), [])
  assert.equal(await earlierAnswer(ctx, actor, p, 'old'), '')
  await saveTurn(ctx, actor, p, turn('new'))
  assert.ok(!(await readFile(path, 'utf8')).includes('답변 old'))
  const token = await clear()
  assert.ok(token)
  assert.equal(await undo(token), 200)
  assert.deepEqual(
    (await get()).map((row: { id: string }) => row.id),
    ['old', 'new']
  )
})

test('Malformed regular files can still be cleared permanently with either DELETE contract', async (t) => {
  const { ctx, actor, p, dir, clear, app, url } = await setup(t)
  for (const optIn of [false, true]) {
    await saveTurn(ctx, actor, p, turn('broken'))
    await writeFile(join(dir, (await readdir(dir))[0]), '{')
    if (optIn) assert.equal(await clear(), undefined)
    else assert.deepEqual((await app.inject({ method: 'DELETE', url })).json(), { cleared: true })
    assert.deepEqual(await readdir(dir), [])
  }
})

test('Inactive viewers cannot fill the undo cache without bound', async (t) => {
  const { ctx, actor, base, clear, undo } = await setup(t)
  const path = base + '/conversation'
  const devices = []
  for (let i = 0; i < 9; i++) {
    actor.deviceId = randomUUID()
    await saveTurn(ctx, actor, '', turn('workspace'))
    const token = await clear(path)
    assert.ok(token)
    devices.push({ id: actor.deviceId, token })
  }
  actor.deviceId = devices[0].id
  assert.equal(await undo(devices[0].token, path), 410)
  actor.deviceId = devices[1].id
  assert.equal(await undo(devices[1].token, path), 200)
})

test('Display history survives Core reconstruction and is scoped to the authenticated device, account, workspace, project and area', async (t) => {
  const { app, db, data, ctx, actor, p, base, url, get, cleared, install } = await setup(t)
  const save = (a: Actor, project: string, id: string) => saveTurn(ctx, a, project, turn(id))
  const area = randomUUID()
  await db.rows(sql`INSERT INTO project_areas(project_id,user_id,id,name,kind,folder,host,branch)
    VALUES(${p},${actor.user.id},${area},'테스트','managed',NULL,'local',NULL)`)
  const other = url + '?area=' + area
  const workspace = base + '/conversation'
  assert.deepEqual(await get(), [])
  await Promise.all([
    save(actor, p, 'main'),
    save(actor, '', 'workspace'),
    save({ ...actor, areaId: area }, p, 'other'),
    save({ ...actor, deviceId: randomUUID() }, p, 'device'),
    save({ ...actor, user: { ...actor.user, id: randomUUID() } }, p, 'user'),
    save({ ...actor, workspaceId: randomUUID() }, p, 'second'),
    save(actor, randomUUID(), 'project')
  ])
  const expected = [{ id: 'main', prompt: '질문 main', text: '답변 main', restricted: false }]
  assert.deepEqual(await get(url + '?area=main'), expected)
  assert.equal((await get(other))[0].id, 'other')
  assert.equal((await get(workspace))[0].id, 'workspace')
  // Reopen a snapshot in a new Core with the same device and no process history.
  const snapshot = join(data, 'restart.sqlite')
  await db.rows(sql`VACUUM INTO ${snapshot}`)
  const restarted = await createApp(
    await connect('sqlite:' + snapshot),
    [
      async (c) => {
        c.security = ctx.security
      },
      install
    ],
    data
  )
  assert.deepEqual((await restarted.inject(url)).json(), expected)
  assert.equal((await restarted.inject({ method: 'DELETE', url: other })).statusCode, 200)
  assert.deepEqual(await get(other), [])
  assert.deepEqual(await get(), expected)
  assert.equal((await app.inject({ method: 'DELETE', url: workspace })).statusCode, 200)
  assert.deepEqual(await get(workspace), [])
  assert.deepEqual(cleared, [
    [p, area],
    ['', 'main']
  ])
  assert.equal((await app.inject(url + '?area=unknown')).statusCode, 404)
  assert.equal((await app.inject(workspace + '?area=main')).statusCode, 400)
  assert.equal(
    (await app.inject({ url, method: 'DELETE', headers: { 'x-aibo-device': randomUUID() } })).statusCode,
    401
  )
  actor.role = 'guest'
  assert.equal((await app.inject(url)).statusCode, 403)
  assert.equal((await app.inject({ method: 'DELETE', url })).statusCode, 403)
  assert.equal(cleared.length, 2)
  await restarted.close()
})

test('Restricted turns only retain safe metadata, without credentials, channel content or stale report links', async (t) => {
  const { ctx, actor, p, get, db, dir } = await setup(t)
  const id = 'out-turn-' + '1'.repeat(64)
  await insertCard(db, actor, p, {
    id,
    cardType: 'artifact',
    personal: true,
    payload: { artifactType: 'document', title: 'private title', text: 'private body' }
  })
  await saveTurn(ctx, actor, p, {
    id: 'private',
    prompt: 'private input',
    restricted: true,
    reply: {
      text: 'private answer',
      links: [{ kind: 'report', projectId: p, id, label: 'private title', heading: 'private excerpt' }]
    }
  })
  await saveTurn(ctx, actor, p, {
    ...turn('thread'),
    restricted: true,
    reply: {
      text: 'private message',
      links: [{ kind: 'thread', id: 'hidden', label: 'private channel' }]
    }
  })
  await saveTurn(ctx, actor, p, { ...turn('sensitive'), prompt: 'password=never-write' })
  await saveTurn(ctx, actor, p, { ...turn('code'), reply: { text: '１２３ ４５６' } })
  await saveTurn(ctx, actor, p, { ...turn('url'), prompt: 'https://u:never-write@example.invalid' })
  const [name] = await readdir(dir)
  const raw = await readFile(join(dir, name), 'utf8')
  assert.ok(!raw.includes('private ') && !raw.includes('never-write') && !raw.includes('１２３'))
  const restored = await get()
  assert.equal(restored.length, 5)
  assert.deepEqual(restored[0].links, [{ kind: 'report', id, projectId: p, label: '보고서 열기' }])
  await db.rows(sql`UPDATE board_cards SET removed_at='removed' WHERE id=${id}`)
  assert.deepEqual(
    await get(),
    ['private', 'thread', 'sensitive', 'code', 'url'].map((id) => ({ id, restricted: true }))
  )
})

test('Concurrent appends and retries are atomic, bounded by turns and encoded bytes', async (t) => {
  const { ctx, actor, p, get, dir } = await setup(t)
  const save = (id: string) => saveTurn(ctx, actor, p, turn(id))
  await Promise.all(Array.from({ length: 102 }, (_, i) => save('r' + i)))
  await save('r88')
  const rows = await get()
  assert.equal(rows.length, 100)
  assert.equal(rows[0].id, 'r2')
  assert.equal(rows.at(-1).id, 'r101')
  for (let i = 0; i < 12; i++)
    await saveTurn(ctx, actor, p, { ...turn('long' + i), reply: { text: '가'.repeat(64000) } })
  const files = await readdir(dir)
  assert.equal(files.length, 1)
  assert.ok((await stat(join(dir, files[0]))).size <= 2 * 1024 * 1024)
  assert.equal((await get()).at(-1).id, 'long11')
})

test('Directory substitution, symlinks and hard links cannot disclose or replace files', async (t) => {
  const { ctx, actor, p, app, url, dir, data, cleared } = await setup(t)
  const save = () => saveTurn(ctx, actor, p, turn('turn'))
  const trap = join(data, 'trap')
  await mkdir(trap)
  await symlink(trap, dir, 'junction')
  await assert.rejects(save)
  assert.deepEqual(await readdir(trap), [])
  await unlink(dir)
  await save()
  const path = join(dir, (await readdir(dir))[0])
  const target = join(data, 'target')
  await rename(path, target)
  await writeFile(target, 'untouched')
  for (const make of [symlink, link]) {
    await make(target, path)
    assert.equal((await app.inject(url)).statusCode, 403)
    await assert.rejects(save)
    assert.equal((await app.inject({ url, method: 'DELETE' })).statusCode, 403)
    assert.equal(await readFile(target, 'utf8'), 'untouched')
    await unlink(path)
  }
  assert.equal(cleared.length, 0)
})

test('Dates and amounts survive reload, one-time codes in the same reply remain private', async (t) => {
  const { ctx, actor, p, get } = await setup(t)
  const lines = [
    '마감일 2028-02-29.',
    '기존 2028-12-20 → 2029-01-03',
    '비밀번호 재설정 화면은 2027-02-28까지',
    '마감 2028-02-29, 예산 350000원',
    '마감 2028-02-29, 인증번호 １２３ ４５６',
    '비밀번호는 hunter2',
    '2028-02-29 OTP 12 34 56'
  ]
  for (const [i, text] of lines.entries())
    await saveTurn(ctx, actor, p, { ...turn('deadline-' + i), reply: { text } })
  const rows = await get()
  assert.deepEqual(
    rows.map((r: { restricted: boolean }) => r.restricted),
    [false, false, false, false, true, true, true]
  )
  assert.equal(rows[0].text, lines[0])
})

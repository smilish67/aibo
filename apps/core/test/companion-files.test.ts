import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, stat, symlink, mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { digest } from '../src/security/identity.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'
import { live } from './live.ts'
import { serverLive } from './server-live.ts'

const filename = '회의 자료.txt'
const body = '금요일 오후에 만나요.'
function multipart(content: string | Buffer = body, name = filename, field = 'file') {
  return {
    method: 'POST' as const,
    headers: { 'content-type': 'multipart/form-data; boundary=aibo' },
    payload: Buffer.concat([
      Buffer.from(
        '--aibo\r\nContent-Disposition: form-data; name="' +
          field +
          '"; filename="' +
          name +
          '"\r\nContent-Type: image/png\r\n\r\n'
      ),
      Buffer.from(content),
      Buffer.from('\r\n--aibo--\r\n')
    ])
  }
}
async function setup(t: TestContext) {
  const f = await fixture(
    t,
    [installDesk, installWork, installAssistant],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const root = f.base + '/projects/' + f.p
  const url = root + '/companion-files?requestId=' + randomUUID()
  const upload = (form = multipart(), path = url) => f.app.inject({ url: path, ...form })
  const create = async (content = body, name = filename) => {
    const res = await upload(
      multipart(content, name),
      root + '/companion-files?requestId=' + randomUUID()
    )
    assert.equal(res.statusCode, 200)
    return BoardCard.parse(res.json())
  }
  const post = (path: string, payload: object) => f.app.inject({ method: 'POST', url: path, payload })
  const board = async (): Promise<BoardCard[]> => (await f.app.inject({ url: root + '/board' })).json()
  const folder = join(f.data, 'project-files')
  return { ...f, url, root, upload, create, post, board, folder }
}

test('real sessions scope personal uploads and downloads to the uploader and project, even for a new co-owner', async (t) => {
  const { app, db, w, owner, origin, base, project, create } = await live(
    t,
    [installDesk, installWork],
    process.env.TEST_DATABASE_URL
  )
  const request = randomUUID()
  async function upload(path: string, cookie: string) {
    const form = new FormData()
    form.set('file', new Blob([body]), filename)
    return fetch(origin + path + '/companion-files?requestId=' + request, {
      method: 'POST',
      headers: { origin, cookie },
      body: form
    })
  }
  const saved = await upload(project, owner.cookie)
  assert.equal(saved.status, 200)
  const card = BoardCard.parse(await saved.json())
  assert.equal(card.cardType, 'material')
  assert.equal(card.personal, true)
  assert.equal(card.payload.title, filename)
  assert.deepEqual(await owner.api(project + '/board'), [card])
  const path = '/files/' + card.payload.attachmentId
  const read = (cookie: string, root = project) => app.inject({ url: root + path, headers: { cookie } })
  const download = await read(owner.cookie)
  assert.equal(download.body, body)
  assert.match(String(download.headers['content-type']), /^text\/plain/)
  assert.match(String(download.headers['cache-control']), /no-store/)
  assert.match(String(download.headers['content-security-policy']), /sandbox/)
  assert.equal((await read('')).statusCode, 401)
  const relogin = await create()
  assert.deepEqual(await (await upload(project, relogin.cookie)).json(), card)
  const other =
    base +
    '/projects/' +
    (await owner.api(base + '/projects', 'POST', { name: '별도', keyPrefix: 'OT' })).id
  assert.equal((await read(owner.cookie, other)).statusCode, 404)
  const second = BoardCard.parse(await (await upload(other, owner.cookie)).json())
  assert.notEqual(second.id, card.id)
  assert.notEqual(second.payload.attachmentId, card.payload.attachmentId)

  const registration = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: '동료', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  const cookie = String(registration.headers['set-cookie']).split(';')[0]
  const peer = registration.json().user
  const foreign = (await app.inject({ url: '/api/workspaces', headers: { cookie } })).json()[0].id
  const wrong = project.replace(w, foreign)
  assert.equal((await read(cookie, wrong)).statusCode, 404)
  assert.equal((await upload(wrong, cookie)).status, 404)
  assert.equal((await read(cookie)).statusCode, 403)
  const channel = await owner.api(base + '/channels', 'POST', {
    projectId: card.projectId,
    kind: 'public',
    name: '공개'
  })
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${peer.id},'owner')`
  )
  assert.equal((await read(cookie)).statusCode, 404)
  const alias = base + '/channels/' + channel.id + '/attachments/' + card.payload.attachmentId
  assert.equal((await app.inject({ url: alias, headers: { cookie } })).statusCode, 404)
  assert.deepEqual((await app.inject({ url: project + '/board', headers: { cookie } })).json(), [])
  await db.rows(
    sql`UPDATE workspace_members SET role='member' WHERE user_id=${peer.id} AND workspace_id=${w}`
  )
  const peerCard = BoardCard.parse(await (await upload(project, cookie)).json())
  assert.notEqual(peerCard.id, card.id)
  assert.notEqual(peerCard.payload.attachmentId, card.payload.attachmentId)
  assert.deepEqual(await owner.api(project + '/board'), [card])
  await db.rows(
    sql`UPDATE workspace_members SET role='guest' WHERE user_id=${owner.userId} AND workspace_id=${w}`
  )
  assert.equal((await upload(project, owner.cookie)).status, 403)
  assert.equal((await read(owner.cookie)).body, body)
  await db.rows(sql`DELETE FROM workspace_members WHERE user_id=${owner.userId} AND workspace_id=${w}`)
  assert.equal((await read(owner.cookie)).statusCode, 403)
  assert.equal((await upload(project, owner.cookie)).status, 403)
})

test('parallel delivery creates one personal card, one event and one file, with conflict and trash recovery', async (t) => {
  const { app, ctx, w, u, p, upload, board, post, folder, root } = await setup(t)
  let inserts = 0
  const guarded: string[] = []
  ctx.security.guard = async (actor, input) => {
    assert.equal(actor.user.id, u)
    assert.equal(input.tier, 1)
    guarded.push(input.projectId!)
  }
  ctx.security.publish = async (audience, event) => {
    assert.deepEqual(audience, { workspaceId: w, userId: u })
    if (event.type === 'aibo:insert_card') inserts++
  }
  const [one, two] = await Promise.all([upload(), upload()])
  assert.equal(one.statusCode, 200)
  assert.deepEqual(two.json(), one.json())
  assert.ok(guarded.includes(p))
  const card = BoardCard.parse(one.json())
  assert.deepEqual(await board(), [card])
  assert.equal(card.projectId, p)
  assert.equal((await upload(multipart(body.replace('금', '토')))).statusCode, 409)
  assert.equal((await upload(multipart(body, '다른 파일.txt'))).statusCode, 409)
  const [file] = await readdir(folder)
  assert.deepEqual(await readdir(folder), [file])
  assert.equal((await stat(join(folder, file))).mode & 0o777, 0o600)
  assert.equal(inserts, 1)

  const moved = await app.inject({
    url: root + '/board/' + card.id,
    method: 'PUT',
    payload: { ...card, x: 101, payload: { attachmentId: randomUUID() } }
  })
  assert.equal(moved.statusCode, 200)
  assert.deepEqual(moved.json().payload, card.payload)
  assert.equal(moved.json().x, 101)
  assert.deepEqual((await upload()).json(), moved.json())
  const trash = root + '/board/trash'
  const removed = await post(trash, { items: [{ id: card.id, revision: moved.json().revision }] })
  assert.equal(removed.statusCode, 200)
  assert.deepEqual(await board(), [])
  assert.equal((await upload()).statusCode, 409)
  const url = root + '/files/' + card.payload.attachmentId
  assert.equal((await app.inject({ url })).statusCode, 404)
  assert.equal((await post(trash, { items: removed.json(), restore: true })).statusCode, 200)
  assert.deepEqual((await upload()).json(), (await board())[0])
  assert.equal((await app.inject({ url })).body, body)
  assert.equal(inserts, 1)
  assert.deepEqual(await readdir(folder), [file])
})

test('no re-publication as a board card, issue, message or editor asset even by uploader', async (t) => {
  const { app, root, base, p, db, create, post, upload } = await setup(t)
  const card = await create()
  const id = card.payload.attachmentId as string
  const material = { cardType: 'material', payload: { attachmentId: id } }
  assert.equal((await post(root + '/board', material)).statusCode, 404)
  const memo = (await post(root + '/board', { cardType: 'material', payload: { title: '메모' } })).json()
  assert.equal(
    (
      await app.inject({
        url: root + '/board/' + memo.id,
        method: 'PUT',
        payload: { ...memo, ...material }
      })
    ).statusCode,
    404
  )
  const issue = await post(root + '/issues', { title: '검토', attachmentIds: [id] })
  assert.equal(issue.json().code, 'invalid_attachment')
  const channel = (await post(base + '/channels', { projectId: p, kind: 'public', name: '회의' })).json()
  const path = base + '/channels/' + channel.id
  const message = await post(path + '/messages', { contentMd: '자료', attachmentIds: [id] })
  assert.equal(message.json().code, 'invalid_attachment')
  assert.equal((await app.inject({ url: path + '/attachments/' + id })).statusCode, 404)
  assert.deepEqual((await app.inject({ url: path + '/messages' })).json(), [])
  // Even a stale mapping must not turn an editor lookup or upload retry into an alias.
  await db.rows(sql`INSERT INTO document_assets(project_id,blob_key,attachment_id,sha256)
    VALUES(${p},'alias',${id},${digest(body)})`)
  assert.equal((await app.inject({ url: root + '/document-assets?key=alias' })).json(), null)
  assert.equal((await upload(multipart(), root + '/files?documentAsset=alias')).statusCode, 409)
  assert.equal((await app.inject({ url: root + '/files/' + id })).body, body)
})

test('rejects malformed and oversized forms, accepts exactly 32 MiB and blocks a redirected directory', async (t) => {
  const { root, app, url, upload, board, folder, data } = await setup(t)
  assert.equal((await upload(multipart(), root + '/companion-files')).statusCode, 400)
  assert.equal((await upload(multipart(), root + '/companion-files?requestId=bad')).statusCode, 400)
  assert.equal((await upload(multipart(), url + '&documentAsset=key')).statusCode, 400)
  assert.equal((await upload(multipart(body, filename, 'other'))).statusCode, 400)
  const extra = multipart()
  extra.payload = Buffer.concat([extra.payload.subarray(0, -10), multipart().payload])
  assert.equal((await upload(extra)).statusCode, 413)
  const limit = 32 * 1024 * 1024
  assert.equal((await upload(multipart(Buffer.alloc(limit + 1)))).statusCode, 413)
  assert.deepEqual(await board(), [])
  const target = join(data, 'elsewhere')
  await mkdir(target)
  await symlink(target, folder)
  assert.equal((await upload()).statusCode, 404)
  assert.deepEqual(await readdir(target), [])
  await rename(folder, folder + '-link')
  const res = await upload(multipart(Buffer.alloc(limit)))
  assert.equal(res.statusCode, 200)
  const { payload } = BoardCard.parse(res.json())
  assert.equal(payload.sizeBytes, limit)
  assert.equal(payload.mimeType, 'application/octet-stream')
  const read = await app.inject({ url: root + '/files/' + payload.attachmentId })
  assert.equal(read.rawPayload.length, limit)
})

test('revoked write access between guard and commit leaves no card or file', async (t) => {
  const { ctx, db, u, w, upload, folder, board } = await setup(t)
  ctx.security.guard = async () => {
    await db.rows(
      sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`
    )
  }
  assert.equal((await upload()).statusCode, 403)
  assert.deepEqual(await readdir(folder), [])
  assert.deepEqual(await db.rows(sql`SELECT id FROM attachments WHERE workspace_id=${w}`), [])
  assert.deepEqual(await board(), [])
})

test('rollback removes written bytes, failure after commit allows recovery with the same request', async (t) => {
  const { ctx, db, upload, board, folder, root, app, w } = await setup(t)
  const transaction = db.transaction
  let staged = 0
  db.transaction = (job) =>
    transaction(async (tx) => {
      await job(tx)
      staged = (await readdir(folder)).length
      throw Error('simulated rollback')
    })
  assert.equal((await upload()).statusCode, 500)
  db.transaction = transaction
  assert.equal(staged, 1)
  assert.deepEqual(await readdir(folder), [])
  assert.deepEqual(await db.rows(sql`SELECT id FROM attachments WHERE workspace_id=${w}`), [])
  assert.deepEqual(await board(), [])
  ctx.security.publish = async () => {
    throw Error('simulated delivery failure')
  }
  assert.equal((await upload()).statusCode, 500)
  const [stored] = await board()
  assert.deepEqual((await upload()).json(), stored)
  assert.equal((await readdir(folder)).length, 1)
  assert.equal((await db.rows(sql`SELECT id FROM attachments WHERE workspace_id=${w}`)).length, 1)
  assert.equal((await app.inject({ url: root + '/files/' + stored.payload.attachmentId })).body, body)
})

test('a lost database commit acknowledgement must not unlink a committed file', async (t) => {
  const { db, upload, board, folder } = await setup(t)
  const transaction = db.transaction
  db.transaction = async (job) => {
    await transaction(job)
    throw Error('simulated disconnect after commit')
  }
  assert.equal((await upload()).statusCode, 500)
  db.transaction = transaction
  const [stored] = await board()
  const retry = await upload()
  assert.equal(retry.statusCode, 200)
  assert.deepEqual(retry.json(), stored)
  assert.equal((await readdir(folder)).length, 1)
})

test('a private upload goes to the model with its owner’s word alone, also where shared files need none', async (t) => {
  const previous = process.env.AIBO_MODEL_FILE_CONTEXT
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = previous
  })
  const { ask, say, owner, project, origin, member } = await serverLive(t)
  async function upload(path: string, name: string, content: string) {
    const form = new FormData()
    form.set('file', new File([content], name))
    const res = await fetch(origin + project + path, {
      method: 'POST',
      headers: { origin, cookie: owner.cookie },
      body: form
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const own = (name: string, content: string) =>
    upload('/companion-files?requestId=' + randomUUID(), name, content)
  const secret = await own('혼자 보는 기록.txt', '혼자만 아는 문장\npassword=test_marker')
  const keys = await own('.env', 'MADE_UP=열지_않는_값')
  const shared = await owner.api(project + '/board', 'POST', {
    cardType: 'material',
    payload: { attachmentId: (await upload('/files', '업무 자료.txt', '함께 쓰는 문장')).id }
  })
  const blockIds = [secret.id, shared.id, keys.id]

  const no = await ask('정리해 주세요', { blockIds, decide: say('skip') })
  assert.equal(no.questions, 1)
  assert.doesNotMatch(no.told, /혼자만 아는 문장|test_marker|열지_않는_값/)
  const yes = await ask('다시 정리해 주세요', { blockIds, decide: say('once') })
  assert.match(yes.told, /혼자만 아는 문장/)
  assert.match(yes.told, /함께 쓰는 문장/)
  assert.doesNotMatch(yes.told, /test_marker|열지_않는_값/)
  const { cookie } = await member()
  const theirs = await ask([['read', { things: [secret.id, secret.payload.attachmentId] }]], { cookie })
  assert.doesNotMatch(theirs.told, /혼자만 아는 문장/)
  assert.deepEqual(
    (await owner.api(project + '/board')).find((card: BoardCard) => card.id === secret.id),
    secret
  )
})

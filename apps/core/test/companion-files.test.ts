import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, stat, symlink, mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import { selectedMaterials } from '../src/assistant/materials.ts'
import { installDesk } from '../src/desk/index.ts'
import { digest } from '../src/security/identity.ts'
import { installWork } from '../src/work/index.ts'
import { fixture } from './fixture.ts'
import { live } from './live.ts'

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
  const calls: unknown[] = []
  const f = await fixture(
    t,
    [
      installDesk,
      installWork,
      assistant({}, async (_, q) => {
        calls.push(q)
        return null
      })
    ],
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
  const select = (...cards: BoardCard[]) => selectedMaterials(f.ctx, f.actor, f.p, cards)
  const folder = join(f.data, 'project-files')
  return { ...f, url, root, upload, create, post, board, select, folder, calls }
}

test('real sessions scope personal uploads and downloads to the uploader and project, even for a new co-owner', async (t) => {
  const { app, ctx, db, w, owner, origin, base, project, create } = await live(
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
  const peerActor = {
    user: peer,
    workspaceId: w,
    deviceId: registration.json().deviceId,
    role: 'owner' as const
  }
  assert.equal((await selectedMaterials(ctx, peerActor, card.projectId, [card]))[0], card)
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
  const { app, ctx, w, u, p, upload, board, post, select, folder, root } = await setup(t)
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
  assert.equal((await select(card))[0], card)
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

test('only an owner can excerpt their own selected text and the default assistant keeps its report local and personal', async (t) => {
  const previous = process.env.AIBO_MODEL_FILE_CONTEXT
  delete process.env.AIBO_MODEL_FILE_CONTEXT
  t.after(() => {
    if (previous !== undefined) process.env.AIBO_MODEL_FILE_CONTEXT = previous
  })
  const { create, actor, select, post, root, p, board, calls, ctx, db, u } = await setup(t)
  const card = await create(body + '\npassword=test_marker')
  const hidden = await create('숨김', '.env.txt')
  const binary = await create('일부\0내용', '문서.txt')
  const forged = { ...card, personal: undefined }
  const other = { ...hidden, payload: card.payload }
  const result = await select(card, hidden, binary, forged, other)
  assert.equal(result[0].personal, true)
  assert.match(String(result[0].payload.summary), /금요일/)
  assert.doesNotMatch(String(result[0].payload.summary), /test_marker/)
  assert.deepEqual(result.slice(1), [hidden, binary, forged, other])
  actor.role = 'member'
  assert.equal((await select(card))[0], card)
  actor.role = 'owner'
  await db.rows(sql`UPDATE workspace_members SET role='member' WHERE user_id=${u}`)
  assert.equal((await select(card))[0], card)
  await db.rows(sql`UPDATE workspace_members SET role='owner' WHERE user_id=${u}`)
  const transcript: unknown[] = []
  ctx.hooks.transcript = async (_, __, event) => {
    transcript.push(event)
  }
  const response = await post(root + '/instructions', {
    projectId: p,
    id: randomUUID(),
    blockIds: [card.id],
    prompt: '자료를 표로 정리해 줘'
  })
  assert.equal(response.statusCode, 200)
  const saved = await board()
  assert.deepEqual(
    saved.find((c) => c.id === card.id),
    card
  )
  const report = saved.find((c) => c.cardType === 'artifact')
  assert.equal(report?.personal, true)
  assert.match(String(report?.payload.text), /금요일/)
  assert.doesNotMatch(String(report?.payload.text), /test_marker/)
  assert.deepEqual(calls, [])
  assert.doesNotMatch(JSON.stringify(transcript), /금요일|test_marker/)
})

test('shared file context opt-in never forwards a personal upload, its derived report or a mixed selection', async (t) => {
  const previous = process.env.AIBO_MODEL_FILE_CONTEXT
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = previous
  })
  const { create, app, post, root, p, board, calls } = await setup(t)
  const text = '개인 자료에만 있는 문장'
  const secret = await create(text, '혼자만의 회의 기록.txt')
  const shared = await app.inject({
    url: root + '/files',
    ...multipart('동료와 함께 쓰는 문장', '업무 자료.txt')
  })
  assert.equal(shared.statusCode, 200)
  const published = await post(root + '/board', {
    cardType: 'material',
    payload: { attachmentId: shared.json().id }
  })
  assert.equal(published.statusCode, 200, published.body)
  const common = BoardCard.parse(published.json())
  assert.ok(!common.personal)
  const ask = async (blockIds: string[], prompt = '이 자료를 보고서로 정리해 줘') => {
    const r = await post(root + '/instructions', { projectId: p, id: randomUUID(), blockIds, prompt })
    assert.equal(r.statusCode, 200, r.body)
  }
  await ask([secret.id])
  const derived = (await board()).find((c) => c.cardType === 'artifact' && c.personal)!
  assert.ok(derived)
  assert.ok(String(derived.payload.text).includes(text))
  await ask([derived.id], '저 내용에 대해 간단히 알려 줘')
  await ask([common.id, secret.id])
  assert.equal(calls.length, 0)
  await ask([common.id], '저 내용에 대해 간단히 알려 줘')
  assert.ok(calls.length > 0)
  const payload = JSON.stringify(calls)
  assert.ok(payload.includes('동료와 함께 쓰는 문장'))
  assert.doesNotMatch(payload, /개인 자료에만|혼자만의 회의 기록/)
})

test('A private Markdown handoff preserves lines for a review, skips completed items and does not send private notes to the brain', async (t) => {
  const { create, post, root, p, board, calls, ctx } = await setup(t)
  const transcript: unknown[] = []
  ctx.hooks.transcript = async (_, __, entry) => {
    transcript.push(entry)
  }
  const note = await create(
    '# 회의 기록\r\n누가 초안을 보내나요?\r\n- [x] 사진 촬영\r\n- [ ] 기획서 전달\r\n- [ ] password=do_not_print\r\n',
    '회의.md'
  )
  for (const prompt of ['이 자료 검토를 맡아 줘', '질문과 남은 일을 정리해 줘']) {
    const res = await post(root + '/instructions', {
      id: randomUUID(),
      projectId: p,
      prompt,
      blockIds: [note.id]
    })
    assert.equal(res.statusCode, 200)
    const answer = res.json()
    assert.doesNotMatch(answer.text, /사진 촬영|기획서 전달/)
    assert.equal(answer.links?.[0]?.kind, 'report')
    const output = (await board()).find((c) => c.id === answer.links[0].id)
    assert.ok(output?.personal)
    const body = String(output.payload.text).split('## 자료 정리')[0]
    assert.match(body, /## 확인할 질문[\s\S]*누가 초안을 보내나요/)
    assert.match(body, /## 남은 일[\s\S]*기획서 전달/)
    assert.doesNotMatch(body, /사진 촬영/)
    assert.doesNotMatch(JSON.stringify(output), /do_not_print/)
  }
  assert.equal(calls.length, 0)
  assert.doesNotMatch(JSON.stringify(transcript), /기획서 전달|do_not_print/)
})

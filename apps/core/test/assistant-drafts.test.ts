import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { insertCard } from '../src/desk/board.ts'
import { installDesk } from '../src/desk/index.ts'
import { membership } from '../src/security/identity.ts'
import { live } from './live.ts'

const edit = { revision: 1, title: '발표 순서', text: '# 검토\n\n변경한 순서입니다.' }
async function setup(t: TestContext) {
  const f = await live(t, [installDesk, installAssistant])
  const { db, owner, w, p, project } = f
  const actor = await membership(db, await owner.api('/api/auth/me'), w, true, p)
  const source = await insertCard(db, actor, p, {
    cardType: 'material',
    personal: true,
    payload: { title: '내 메모', text: '원본 내용' }
  })
  const sources = [{ id: source.id, title: '내 메모', revision: source.revision }]
  async function seed(extra: Record<string, unknown> = {}, personal = true) {
    const card = await insertCard(db, actor, p, {
      cardType: 'artifact',
      personal,
      payload: {
        artifactType: 'document',
        draft: true,
        title: '첫 제목',
        text: '첫 원고',
        summary: '초기 요약',
        sources,
        basis: 'model',
        ...extra
      }
    })
    return { id: card.id, url: project + '/drafts/' + card.id }
  }
  const { id, url } = await seed()
  const read = async () => (await owner.api(project + '/board')).find((c: { id: string }) => c.id === id)
  const documents = () => owner.api(project + '/documents')
  async function confirm(revision = 1) {
    const { expires, token } = await owner.api(url + '/scope', 'POST', { revision })
    return { revision, expires, token, confirm: 'workspace' }
  }
  return { ...f, ...owner, id, url, read, confirm, documents, seed, sources }
}

test('private edits preserve original and evidence, concurrent confirmations create one independent document', async (t) => {
  const { api, url, read, confirm, documents, project, sources, ctx } = await setup(t)
  const stale = await confirm()
  const events: Parameters<typeof ctx.security.publish>[] = []
  const publish = ctx.security.publish
  ctx.security.publish = async (...args) => {
    events.push(args)
    await publish(...args)
  }
  assert.deepEqual(await api(url, 'PUT', edit), { revision: 2 })
  assert.equal((await api(url, 'PUT', { ...edit, text: '늦은 변경' }, 409)).code, 'stale_draft')
  await api(url + '/share', 'POST', stale, 409)
  assert.ok(events.every(([to]) => to.userId))
  const data = await confirm(2)
  assert.deepEqual(await documents(), [])
  await api(url + '/share', 'POST', { ...data, text: '임의의 본문' }, 400)
  await api(url + '/share', 'POST', { ...data, confirm: false }, 400)
  const share = () => api(url + '/share', 'POST', data)
  const [a, b] = await Promise.all([share(), share()])
  assert.equal(a.id, b.id)
  assert.equal((await documents()).length, 1)
  const publicEvents = events.filter(([to]) => !to.userId)
  assert.equal(publicEvents.length, 1)
  assert.doesNotMatch(
    JSON.stringify(publicEvents),
    /내 메모|첫 원고|첫 제목|sources|original|previousText|draft/
  )
  const dest = project + '/documents/' + a.id
  const doc = await api(dest)
  assert.equal(doc.title, edit.title)
  assert.equal(doc.plainText, '검토\n변경한 순서입니다.')
  assert.deepEqual(doc.references, [])
  await api(dest, 'PUT', { revision: doc.revision, title: '공동 편집' })
  assert.equal((await share()).id, a.id)
  const saved = await read()
  assert.equal(saved.personal, true)
  assert.equal(saved.payload.shared.id, a.id)
  await api(url, 'PUT', { ...edit, revision: saved.revision, text: '내 두 번째 변경' })
  await api(url + '/share', 'POST', data, 409)
  assert.equal((await api(dest)).title, '공동 편집')
  assert.equal((await api(dest)).plainText, '검토\n변경한 순서입니다.')
  assert.equal((await documents()).length, 1)
  const { payload } = await read()
  assert.equal(payload.previousText, edit.text)
  assert.deepEqual(payload.original, { title: '첫 제목', text: '첫 원고' })
  assert.deepEqual(payload.sources, sources)
  assert.equal(payload.shared, undefined)
})

test('scope binds device, project, private creator, current owner role and exact saved revision', async (t) => {
  const { app, api, db, project, base, w, p, owner, create, url, seed, id, confirm, documents, read } =
    await setup(t)
  const share = url + '/share'
  const proof = await confirm()
  await api(share, 'POST', { revision: 1, confirm: 'workspace' }, 400)
  await api(share, 'POST', { ...proof, expires: 0 }, 409)
  await api(share, 'POST', { ...proof, token: '0'.repeat(64) }, 409)
  await (await create()).api(share, 'POST', proof, 409)
  await api((await seed()).url + '/share', 'POST', proof, 409)
  await db.rows(sql`UPDATE projects SET name='새 이름' WHERE id=${p}`)
  await api(share, 'POST', proof, 409)
  const other = await api(base + '/projects', 'POST', { name: '다른 프로젝트', keyPrefix: 'ABC' })
  const foreign = base + '/projects/' + other.id
  await api(foreign + '/drafts/' + id, 'PUT', edit, 404)
  await api(foreign + '/drafts/' + id + '/share', 'POST', proof, 404)
  const note = await api(foreign + '/board', 'POST', {
    cardType: 'material',
    payload: { title: '외부 자료' }
  })
  for (const invalid of [
    await seed({ draft: false }),
    await seed({ artifactType: 'tool' }),
    await seed({}, false),
    await seed({ sources: [{ id: note.id }] })
  ]) {
    await api(invalid.url, 'PUT', edit, 404)
    await api(invalid.url + '/scope', 'POST', { revision: 1 }, 404)
    await api(invalid.url + '/share', 'POST', proof, 404)
  }
  const peer = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { name: '동료', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  assert.equal(peer.statusCode, 200)
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${peer.json().user.id},'owner')`
  )
  const headers = { cookie: String(peer.headers['set-cookie']).split(';')[0] }
  for (const [method, path, payload] of [
    ['PUT', url, edit],
    ['POST', share, proof]
  ] as const) {
    const res = await app.inject({ method, url: path, headers, payload })
    assert.equal(res.statusCode, 404)
    assert.doesNotMatch(res.body, /첫 원고|내 메모/)
  }
  const board = await app.inject({ url: project + '/board', headers })
  assert.equal(board.statusCode, 200)
  assert.ok(!board.json().some((c: { id: string }) => c.id === id))
  const current = await confirm()
  for (const role of ['member', 'guest']) {
    await db.rows(
      sql`UPDATE workspace_members SET role=${role} WHERE workspace_id=${w} AND user_id=${owner.userId}`
    )
    await api(url, 'PUT', edit, 403)
    await api(url + '/scope', 'POST', { revision: 1 }, 403)
    await api(share, 'POST', current, 403)
  }
  assert.equal((await read()).revision, 1)
  assert.deepEqual(await documents(), [])
})

test('recheck role inside the lock and roll back the document with a failed receipt', async (t) => {
  const { ctx, db, api, url, w, owner, confirm, documents, read } = await setup(t)
  const data = await confirm()
  const guard = ctx.security.guard
  ctx.security.guard = async (...args) => {
    await guard(...args)
    await db.rows(
      sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w} AND user_id=${owner.userId}`
    )
  }
  await api(url + '/share', 'POST', data, 403)
  ctx.security.guard = guard
  await db.rows(
    sql`UPDATE workspace_members SET role='owner' WHERE workspace_id=${w} AND user_id=${owner.userId}`
  )
  await db.rows(sql`CREATE TEMP TRIGGER stop_receipt BEFORE UPDATE ON board_cards
    WHEN OLD.card_type='artifact' BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
  await api(url + '/share', 'POST', data, 500)
  assert.equal((await read()).revision, 1)
  assert.deepEqual(await documents(), [])
})

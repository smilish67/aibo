import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import type { BoardCard } from '@aibo/protocol'
import { fixture } from './fixture.ts'
import { installDesk } from '../src/desk/index.ts'
import { announceCard, insertCard } from '../src/desk/board.ts'

test('Home removes and restores a mixed selection atomically. A restored document keeps its body and versions', async (t) => {
  const { app, base, p, actor } = await fixture(
    t,
    [installDesk],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const root = base + '/projects/' + p
  const post = (path: string, payload: object) =>
    app.inject({ url: root + path, method: 'POST', payload })
  const read = async (path: string) => (await app.inject({ url: root + path })).json()
  const doc = (await post('/documents', { title: '교정안', initialText: '자료 원문' })).json()
  const memo = (
    await post('/board', { cardType: 'material', payload: { title: '담당자', text: '나' } })
  ).json()
  const cards: BoardCard[] = await read('/board')
  const items = cards.map(({ id, revision }) => ({ id, revision }))
  assert.equal(items.length, 2)
  const remove = (items: unknown, restore = false) => post('/board/trash', { items, restore })
  actor.role = 'guest'
  assert.equal((await remove(items)).statusCode, 403)
  actor.role = 'owner'
  assert.equal((await remove([items[0], items[0]])).statusCode, 400)
  assert.equal((await remove([items[0], { id: randomUUID(), revision: 1 }])).statusCode, 404)
  assert.equal((await remove([items[0], { ...items[1], revision: 2 }])).statusCode, 409)
  assert.deepEqual(await read('/board'), cards)
  const response = await remove(items)
  assert.equal(response.statusCode, 200)
  const undo = response.json()
  assert.deepEqual(await read('/board'), [])
  assert.ok((await read('/documents/' + doc.id)).archivedAt)
  assert.equal((await read('/board/trash')).length, 1)
  assert.equal((await read('/board/trash'))[0].title, '담당자')
  assert.equal(
    (await app.inject({ url: root + '/board/' + memo.id, method: 'PUT', payload: memo })).statusCode,
    404
  )
  assert.equal((await remove(items, true)).statusCode, 409)
  assert.equal((await remove(undo, true)).statusCode, 200)
  assert.equal((await read('/board')).length, 2)
  assert.deepEqual(await read('/board/trash'), [])
  const restored = await read('/documents/' + doc.id)
  assert.equal(restored.archivedAt, null)
  assert.equal(restored.plainText, '자료 원문')
  assert.equal(restored.revision, 3)
  assert.equal((await read('/documents/' + doc.id + '/versions'))[0].revision, 1)
})

test('Personal results stay private on reads, moves, websocket and recovery', async (t) => {
  const { app, ctx, db, p, base, actor, u } = await fixture(
    t,
    [installDesk],
    undefined,
    process.env.TEST_DATABASE_URL
  )
  const root = base + '/projects/' + p + '/board'
  const events: unknown[] = []
  ctx.security.publish = async (audience, event) => {
    events.push({ audience, event })
    assert.equal(audience.userId, u)
  }
  const report = await insertCard(db, actor, p, {
    personal: true,
    cardType: 'artifact',
    payload: { title: '비공개', text: '노출 금지' }
  })
  await announceCard(ctx, actor, report)
  const get = async (path = '') => (await app.inject({ url: root + path })).json()
  const trash = (revision = 1, restore = false) =>
    app.inject({
      url: root + '/trash',
      method: 'POST',
      payload: { items: [{ id: report.id, revision }], restore }
    })
  const hidden = randomUUID()
  assert.equal((await get())[0].personal, true)
  actor.user.id = hidden
  assert.deepEqual(await get(), [])
  assert.equal((await trash()).statusCode, 404)
  assert.equal(
    (await app.inject({ url: root + '/' + report.id, method: 'PUT', payload: report })).statusCode,
    404
  )
  actor.user.id = u
  assert.equal((await trash()).statusCode, 200)
  assert.equal((await get('/trash'))[0].title, '비공개')
  actor.user.id = hidden
  assert.deepEqual(await get('/trash'), [])
  assert.equal((await trash(2, true)).statusCode, 404)
  actor.user.id = u
  assert.equal((await trash(2, true)).statusCode, 200)
  assert.equal(events.length, 3)
})

test('New items use vacant places. Restoring a document or memo never hides its replacement.', async (t) => {
  const { app, base, p } = await fixture(t, [installDesk], undefined, process.env.TEST_DATABASE_URL)
  const root = base + '/projects/' + p
  async function post(path: string, payload: object) {
    const out = await app.inject({ url: root + path, method: 'POST', payload })
    assert.ok(out.statusCode < 300, out.body)
    return out.json()
  }
  const read = async (): Promise<BoardCard[]> => (await app.inject({ url: root + '/board' })).json()
  await post('/documents', { title: '서식', initialText: '원본' })
  const note = () => post('/board', { cardType: 'material', payload: { title: '참고' } })
  await note()
  const originals = await read()
  const items = await post('/board/trash', {
    items: originals.map(({ id, revision }) => ({ id, revision }))
  })
  const newer = await note()
  assert.deepEqual([newer.x, newer.y], [32, 36])
  await note()
  await post('/board/trash', { items, restore: true })
  const visible = await read()
  assert.equal(visible.length, 4)
  assert.equal(new Set(visible.map((c) => [c.x, c.y].join(','))).size, 4)
  assert.deepEqual(
    visible.find((c) => c.id === newer.id),
    newer
  )
})

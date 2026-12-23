import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoardCard, SessionAnchor, TabSpace } from '@aibo/protocol'
import { assistant } from '../src/assistant/index.ts'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.ts'
import { installDesk } from '../src/desk/index.ts'
import { sql } from '../db/connect.ts'

test('uploaded bytes are project-scoped, never active HTML or unclaimed private channel files', async (t) => {
  const { app, base, w, p, u, db } = await fixture(t, [installDesk])
  const root = base + '/projects/' + p
  const file = '<script>forbidden()</script>\n회의 자료'
  const part =
    '--aibo\r\nContent-Disposition: form-data; name="file"; filename="회의.html"\r\nContent-Type: text/html\r\n\r\n' +
    file +
    '\r\n--aibo--\r\n'
  const response = await app.inject({
    url: root + '/files',
    method: 'POST',
    payload: Buffer.from(part),
    headers: { 'content-type': 'multipart/form-data; boundary=aibo' }
  })
  assert.equal(response.statusCode, 200)
  const { id, url, filename } = response.json()
  assert.equal(filename, '회의.html')
  const result = await app.inject({ url })
  assert.match(String(result.headers['content-type']), /^text\/plain/)
  assert.match(String(result.headers['content-security-policy']), /sandbox/)
  assert.equal(result.body, file)
  const card = (attachmentId: string) =>
    app.inject({
      url: root + '/board',
      method: 'POST',
      payload: { cardType: 'material', payload: { attachmentId } }
    })
  assert.equal((await card(id)).statusCode, 200)
  await db.rows(
    sql`UPDATE attachments SET storage_path='separate-channel-staging' WHERE workspace_id=${w} AND id=${id} AND created_by=${u}`
  )
  assert.equal((await card(id)).statusCode, 404)
  assert.equal((await app.inject({ url })).statusCode, 404)
})

test('pinned board, independent tabs, scoped takeover, return and completed-only batch close', async (t) => {
  const { app, base, p, events } = await fixture(t, [
    installDesk,
    assistant(
      {},
      async () => null,
      async () => ({ name: 'work', args: { action: 'start' } })
    )
  ])
  const root = base + '/projects/' + p
  const read = async (path: string) => (await app.inject({ url: root + path })).json()
  const post = async (path: string, payload: object = {}) =>
    app.inject({ url: root + path, method: 'POST', payload })
  const put = async (payload: object) => app.inject({ url: root + '/tabs', method: 'PUT', payload })
  const origin = TabSpace.parse(await read('/tabs'))
  assert.equal(origin.activeTabId, 'board')
  assert.equal((await put({ ...origin, tabs: [] })).statusCode, 400)
  const free = { id: 'docs', kind: 'web', title: '자료', url: 'https://example.org/' }
  const space = { ...origin, tabs: [...origin.tabs, free], activeTabId: free.id }
  assert.equal((await put(space)).statusCode, 200)
  assert.deepEqual(await read('/board'), [])
  assert.equal((await post('/anchors', { title: '수동', goalPrompt: '거절' })).statusCode, 404)
  const created = await post('/instructions', {
    projectId: p,
    id: randomUUID(),
    prompt: '이번 주 문서 검토 작업을 시작해 줘'
  })
  const row = SessionAnchor.parse((await read('/anchors'))[0])
  assert.equal(created.json().anchorId, row.id)
  const url = '/anchors/' + row.id
  const owned = { id: 'owned', kind: 'file', title: '초안', anchorId: row.id, viewChanges: true }
  assert.equal(
    (await put({ ...space, tabs: [...space.tabs, owned], activeTabId: 'owned' })).statusCode,
    200
  )
  assert.deepEqual((await read('/anchors'))[0].ownedTabIds, ['owned'])
  assert.equal((await post(url + '/close-tabs')).statusCode, 409)
  assert.equal((await post(url + '/takeover', { tabId: 'docs' })).statusCode, 404)
  assert.equal((await post(url + '/takeover', { tabId: 'owned' })).json().status, 'waiting_approval')
  assert.ok(events.some((e) => e.type === 'anchor:takeover' && e.tabId === 'owned'))
  assert.equal((await post(url + '/return')).json().status, 'active')
  assert.equal(
    (await app.inject({ url: root + url, method: 'PATCH', payload: { status: 'completed' } }))
      .statusCode,
    200
  )
  assert.equal((await read('/board'))[0].payload.status, 'completed')
  assert.deepEqual((await post(url + '/close-tabs')).json(), { ...space, activeTabId: 'board' })
  assert.deepEqual((await read('/anchors'))[0].ownedTabIds, [])
  assert.equal((await app.inject({ url: base + '/projects/other/tabs' })).statusCode, 403)
})

test('board rejects stale writes, cross-project targets, forged anchor cards and guest writes', async (t) => {
  const { app, base, p, actor } = await fixture(t, [installDesk])
  const url = base + '/projects/' + p + '/board'
  const data = { cardType: 'material', payload: { title: '작업 순서' } }
  const post = async (payload: object) => app.inject({ url, method: 'POST', payload })
  assert.equal((await post({ ...data, cardType: 'anchor' })).statusCode, 400)
  assert.equal((await post({ ...data, payload: { url: 'javascript:alert(1)' } })).statusCode, 400)
  const first = BoardCard.parse((await post(data)).json())
  const put = async (payload: object) =>
    app.inject({ url: url + '/' + first.id, method: 'PUT', payload })
  assert.equal((await put({ ...first, projectId: 'another' })).statusCode, 400)
  const moved = BoardCard.parse((await put({ ...first, x: 80 })).json())
  assert.equal(moved.revision, first.revision! + 1)
  assert.equal((await put(first)).statusCode, 409)
  actor.role = 'guest'
  assert.equal((await put(moved)).statusCode, 403)
  assert.equal((await post(data)).statusCode, 403)
  assert.deepEqual((await app.inject({ url })).json(), [moved])
})

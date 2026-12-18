import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoardCard, SessionAnchor, TabSpace } from '@aibo/protocol'
import { fixture } from './fixture.ts'
import { installDesk } from '../src/desk/index.ts'

test('pinned board, independent tabs, scoped takeover, return and completed-only batch close', async (t) => {
  const { app, base, p, events } = await fixture(t, [installDesk])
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
  const row = SessionAnchor.parse(
    (await post('/anchors', { title: '이번 주 문서', goalPrompt: '이번 주에 바뀐 문서' })).json()
  )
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

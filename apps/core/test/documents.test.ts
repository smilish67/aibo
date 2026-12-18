import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import * as Y from 'yjs'
import { fixture } from './fixture.ts'
import { installDesk } from '../src/desk/index.ts'

const encode = (doc: Y.Doc) => Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
function snapshot(text: string) {
  const doc = new Y.Doc()
  doc.getText('body').insert(0, text)
  const result = encode(doc)
  doc.destroy()
  return result
}
async function session(t: TestContext) {
  const f = await fixture(t, [installDesk], undefined, process.env.TEST_DATABASE_URL)
  const root = f.base + '/projects/' + f.p
  const api = async (
    path: string,
    method: 'GET' | 'POST' | 'PUT' = 'GET',
    payload?: object,
    status = 200
  ) => {
    const result = await f.app.inject({ method, url: root + path, payload })
    assert.equal(result.statusCode, status, method + ' ' + path + ' ' + result.statusCode)
    return result.json()
  }
  const create = async (title: string) => api('/documents', 'POST', { title })
  return { ...f, api, create, root }
}
test('one versioned document survives card movement, edits and switching modes', async (t) => {
  const { api, create, events, p } = await session(t)
  const a = await create('편집 회의'),
    b = await create('배포')
  const path = '/documents/' + a.id
  const image = snapshot('새 문장 100%')
  const first = (await api('/board')).find((x: { id: string }) => x.id === a.id)
  await api('/board/' + a.id, 'PUT', { ...first, x: 90, payload: { title: '덮어쓰기' } })
  assert.equal((await api(path)).title, '편집 회의')
  const response = await api(path, 'PUT', {
    revision: 1,
    mode: 'edgeless',
    snapshot: image,
    plainText: '새 문장 100%',
    references: [b.id, b.id, 'unavailable', a.id],
    template: true
  })
  assert.equal(response.revision, 2)
  assert.deepEqual(events.at(-1), { type: 'board:changed', projectId: p, blockId: a.id })
  assert(!JSON.stringify(events).includes(image))
  const saved = await api(path)
  assert.deepEqual(saved.references, [b.id])
  assert.equal(saved.snapshot, image)
  assert.equal(saved.mode, 'edgeless')
  assert.equal(saved.template, true)
  const second = (await api('/board')).find((x: { id: string }) => x.id === a.id)
  assert.equal(second.x, 90)
  assert.equal(second.payload.documentId, a.id)
  assert.equal(second.payload.text, '새 문장 100%')
  assert.equal(second.payload.documentRevision, 2)
  await api('/board/' + a.id, 'PUT', first, 409)
  await api('/board', 'POST', { cardType: 'material', payload: { documentId: 'other' } }, 400)
  assert.deepEqual((await api('/documents/' + b.id)).backlinks, [{ id: a.id, title: '편집 회의' }])
  const found = await api('/documents?q=%25')
  assert.equal(found.length, 1)
  assert.equal(found[0].snapshot, undefined)
  await api(path + '/versions', 'POST', { revision: 2 })
  await api(path, 'PUT', {
    revision: 2,
    title: '두 번째 제목',
    snapshot: snapshot('새 본문'),
    plainText: '새 본문',
    references: []
  })
  assert.equal((await api(path + '/versions'))[0].title, '편집 회의')
  assert.deepEqual((await api('/documents/' + b.id)).backlinks, [])
  const copy = await api('/documents', 'POST', { fromId: a.id, fromRevision: 2 })
  assert.notEqual(copy.id, a.id)
  assert.equal(copy.snapshot, image)
  assert.equal(copy.template, false)
  assert.equal((await api(path)).title, '두 번째 제목')
  assert.deepEqual((await api('/documents/' + copy.id)).references, [b.id])
  await api(path, 'PUT', { revision: 3, archived: true })
  assert.equal((await api('/documents?archived=1'))[0].id, a.id)
  assert(!(await api('/board')).some((r: { id: string }) => r.id === a.id))
  await api(path, 'PUT', { revision: 4, title: '변경' }, 409)
  await api(path, 'PUT', { revision: 4, archived: false })
  assert.equal((await api(path)).plainText, '새 본문')
})
test('competing updates never silently overwrite work; damage, truncated deltas and guest writes fail', async (t) => {
  const { app, actor, base, api, create, root } = await session(t)
  const a = await create('초안')
  const path = '/documents/' + a.id
  const doc = new Y.Doc()
  doc.getText('body').insert(0, '1')
  const vector = Y.encodeStateVector(doc)
  doc.getText('body').insert(1, '2')
  const partial = Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString('base64')
  const good = encode(doc)
  for (const bad of [partial, 'AA==', 'AAAA', '***', good + '=']) {
    await api(path, 'PUT', { revision: 1, snapshot: bad, plainText: '가짜' }, 400)
  }
  const edits = await Promise.all(
    [0, 1].map(() =>
      app.inject({
        method: 'PUT',
        url: root + path,
        payload: { revision: 1, snapshot: good, plainText: '12' }
      })
    )
  )
  assert.deepEqual(edits.map((e) => e.statusCode).sort(), [200, 409])
  assert.equal((await api(path)).snapshot, good)
  assert.equal((await app.inject({ url: base + '/projects/other' + path })).statusCode, 403)
  await api('/documents', 'POST', { fromId: 'other' }, 404)
  actor.role = 'guest'
  assert.equal((await api(path)).snapshot, good)
  await api(path, 'PUT', { revision: 2, archived: true }, 403)
  await api(path + '/versions', 'POST', { revision: 2 }, 403)
  await api('/documents', 'POST', { fromId: a.id }, 403)
  doc.destroy()
})
test('backlinks locate a source block, preserve version copies and suppress template and trashed details', async (t) => {
  const { api, create, base, app } = await session(t)
  const target = await create('대상 원고')
  const source = await create('편집 기준')
  const url = '/documents/' + source.id
  const path = '/documents/' + target.id + '/backlinks'
  const loc = {
    targetId: target.id,
    kind: 'database',
    blockId: 'row-A',
    preview: '녹음 기준',
    properties: [{ name: '기한', value: '월요일' }]
  }
  const change = {
    revision: 1,
    snapshot: snapshot('자료'),
    plainText: '자료',
    references: [target.id],
    locations: [loc]
  }
  await api(url, 'PUT', { ...change, references: [] }, 400)
  await api(url, 'PUT', { ...change, locations: [{ ...loc, blockId: '' }] }, 400)
  await api(
    url,
    'PUT',
    { ...change, locations: Array.from({ length: 500 }, () => ({ ...loc, preview: '한'.repeat(256) })) },
    400
  )
  await api(url, 'PUT', change)
  const expected = { id: source.id, title: source.title, locations: [loc] }
  assert.deepEqual(await api(path), { items: [expected] })
  assert.deepEqual(await api(path + '?after=' + source.id), { items: [] })
  assert.equal((await app.inject({ url: base + '/projects/other' + path })).statusCode, 403)
  await api(url + '/versions', 'POST', { revision: 2 })
  await api(url, 'PUT', { revision: 2, template: true })
  assert.equal((await api(path)).items[0].locations[0].properties, undefined)
  await api(url, 'PUT', { revision: 3, archived: true })
  assert.deepEqual(await api(path), { items: [] })
  const version = await api('/documents', 'POST', { fromId: source.id, fromRevision: 2 })
  assert.deepEqual((await api(path)).items, [{ ...expected, id: version.id, title: version.title }])
  const copy = await api('/documents', 'POST', { fromId: version.id })
  assert.deepEqual((await api(path)).items.find((v: { id: string }) => v.id === copy.id).locations, [
    loc
  ])
  await api('/documents/' + target.id, 'PUT', { revision: 1, archived: true })
  await api(path, 'GET', undefined, 404)
})
test('document assets are immutable, de-duplicated per project and never interpreted as an executable', async (t) => {
  const { app, data, api, root, actor, ctx } = await session(t)
  const notices: string[] = []
  const guard = ctx.security.guard
  ctx.security.guard = async (actor, input) => {
    notices.push(input.tier + '/' + input.action)
    await guard(actor, input)
  }
  const part = (body: string) =>
    app.inject({
      method: 'POST',
      url: root + '/files?documentAsset=A%2FB%3D%3D',
      headers: { 'content-type': 'multipart/form-data; boundary=aibo' },
      payload: Buffer.from(
        '--aibo\r\nContent-Disposition: form-data; name="file"; filename="file.html"\r\nContent-Type: text/html\r\n\r\n' +
          body +
          '\r\n--aibo--\r\n'
      )
    })
  const a = await part('원본')
  assert.equal(a.statusCode, 200)
  assert.deepEqual(notices, ['1/document.edit', '1/document.edit'])
  const { id, url } = a.json()
  assert.equal((await part('원본')).json().id, id)
  assert.equal((await part('바뀐 파일')).statusCode, 409)
  assert.equal((await readdir(join(data, 'project-files'))).length, 1)
  const asset = await api('/document-assets?key=A%2FB%3D%3D')
  assert.equal(asset.id, id)
  const result = await app.inject({ url })
  assert.equal(result.body, '원본')
  assert.match(String(result.headers['content-security-policy']), /sandbox/)
  actor.role = 'guest'
  assert.equal((await part('공격')).statusCode, 403)
  assert.equal(await api('/document-assets?key=unavailable'), null)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { DocumentSync, b64, decode, readDraft, type SaveState } from '../src/documents/sync.ts'
import { RequestError } from '../../../packages/client/src/transport.ts'
import { fixture } from '../../core/test/fixture.ts'
import { installDesk } from '../../core/src/desk/index.ts'

test('base64 for snapshots crosses chunk boundaries without losing bytes', () => {
  const bytes = Uint8Array.from({ length: 65537 }, (_, n) => n % 256)
  assert.equal(b64(bytes), Buffer.from(bytes).toString('base64'))
  assert.deepEqual(decode(b64(bytes)), bytes)
})

test('two editors merge Yjs changes, preserve conflicting titles, and recover a disconnected draft', async (t) => {
  const { app, base, p } = await fixture(t, [installDesk])
  const start = base + '/projects/' + p + '/documents'
  const initial = (await app.inject({ method: 'POST', url: start, payload: { title: '원고' } })).json()
  const path = start + '/' + initial.id
  let online = true
  const client = {
    async request<T>(url: string, init?: RequestInit): Promise<T> {
      if (!online) throw new Error('offline')
      const res = await app.inject({
        url,
        method: (init?.method ?? 'GET') as 'GET' | 'PUT',
        payload: init?.body ? JSON.parse(String(init.body)) : undefined
      })
      if (res.statusCode !== 200) throw new RequestError(res.statusCode, res.json().code)
      return res.json()
    }
  }
  const cache = new Map<string, string>()
  const store = {
    getItem: (key: string) => cache.get(key) ?? null,
    setItem: (k: string, v: string) => {
      cache.set(k, v)
    },
    removeItem: (k: string) => {
      cache.delete(k)
    }
  }
  async function open(key: string) {
    const record = await client.request<any>(path)
    const doc = new Y.Doc()
    const content = doc.getText('body')
    if (record.snapshot) Y.applyUpdate(doc, decode(record.snapshot))
    else content.insert(0, '공통')
    const editor = {
      snapshot: () => ({ data: Y.encodeStateAsUpdate(doc), plainText: content.toString() }),
      apply: (data: Uint8Array) => Y.applyUpdate(doc, data)
    }
    let state: SaveState
    const sync = new DocumentSync(
      client,
      path,
      record,
      editor,
      (s) => {
        state = s
      },
      false,
      { key, store }
    )
    t.after(() => {
      sync.dispose()
      doc.destroy()
    })
    await sync.start(readDraft(store, key))
    return {
      sync,
      state: () => state,
      read: () => content.toString(),
      insert: (text: string) => {
        content.insert(content.length, text)
        const { data, plainText } = editor.snapshot()
        sync.change(data, plainText)
      }
    }
  }
  const a = await open('a'),
    b = await open('b')
  a.insert('갑')
  b.insert('을')
  await Promise.all([a.sync.flush(), b.sync.flush()])
  await Promise.all([a.sync.pull(), b.sync.pull()])
  assert.equal(a.read(), b.read())
  assert.match(b.read(), /^공통(갑을|을갑)$/)
  a.sync.rename('이번 주 ')
  assert(await a.sync.flush())
  await b.sync.pull()
  b.insert('정정')
  await b.sync.flush()
  await a.sync.pull()
  assert.equal(a.sync.title, '이번 주 ')
  assert.equal(b.sync.title, '이번 주')
  a.sync.rename('로컬 제목')
  b.sync.rename('동료 제목')
  assert(await b.sync.flush())
  assert.equal(await a.sync.flush(), false)
  assert.equal(a.state().phase, 'conflict')
  assert.equal(a.state().otherTitle, '동료 제목')
  a.sync.chooseTitle(false)
  assert(await a.sync.flush())
  assert.equal(a.sync.title, '동료 제목')
  online = false
  a.insert('오프라인')
  assert.equal(await a.sync.flush(), false)
  assert.equal(a.state().phase, 'error')
  a.sync.dispose()
  assert.equal(cache.size, 1)
  online = true
  b.insert('나중')
  await b.sync.flush()
  const restored = await open('a')
  assert(restored.read().includes('나중') && restored.read().includes('오프라인'))
  assert.equal(cache.size, 0)
  await b.sync.pull()
  assert.equal(restored.read(), b.read())
})

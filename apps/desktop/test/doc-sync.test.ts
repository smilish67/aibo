import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import {
  DocumentSync,
  b64,
  decode,
  linkIndex,
  readDraft,
  type SaveState
} from '../src/documents/sync.ts'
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
  // Renaming alone must retain all Yjs updates from the most recent pull.
  a.sync.rename('최종 원고')
  assert(await a.sync.flush())
  const check = await open('check')
  assert.equal(check.read(), b.read())
  assert.match(check.read(), /정정/)
  const saved = await client.request<{ plainText: string }>(path)
  assert.equal(saved.plainText, b.read())
  check.sync.dispose()
  await b.sync.pull()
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

  // Further typing, another author's edit, pagehide and reload must all
  // preserve the original common ancestor until the writer decides.
  restored.sync.rename('내 제목')
  b.sync.rename('다른 제목')
  assert(await b.sync.flush())
  await restored.sync.pull()
  assert.equal(restored.state().phase, 'conflict')
  restored.sync.rename('이어 쓴 내 제목')
  restored.insert('아직 검토 중')
  restored.sync.dispose()
  const resume = await open('a')
  assert.equal(resume.state().phase, 'conflict')
  assert.equal(resume.sync.title, '이어 쓴 내 제목')
  assert.equal(resume.state().otherTitle, '다른 제목')
  assert.equal(await resume.sync.flush(), false)
  assert.equal((await client.request<{ title: string }>(path)).title, '다른 제목')
  b.sync.rename('두 번째 제목')
  assert(await b.sync.flush())
  await resume.sync.pull()
  assert.equal(resume.state().otherTitle, '두 번째 제목')
  resume.sync.chooseTitle(false)
  assert(await resume.sync.flush())
  assert.equal(resume.sync.title, '두 번째 제목')
  await b.sync.pull()
  assert.equal(resume.read(), b.read())
  assert.match(b.read(), /아직 검토 중/)
  assert.equal(cache.size, 0)

  // Failed uploads belong to the editor. A background pull or a document
  // save must never make a second attempt on its own, even after reconnect.
  let attempts = 0
  const request = client.request
  client.request = async (url, init) => {
    if (url.includes('documentAsset=')) {
      attempts++
      throw new Error('upload failed')
    }
    return request(url, init)
  }
  const file = new Blob(['test'])
  const first = resume.sync.putBlob('one', file)
  const same = resume.sync.putBlob('one', file)
  await Promise.all([assert.rejects(first, /upload failed/), assert.rejects(same, /upload failed/)])
  assert.equal(resume.sync.dirty, false)
  assert.equal(resume.state().phase, 'ready')
  await resume.sync.pull()
  resume.insert('업로드 없이도 계속')
  assert(await resume.sync.flush())
  assert.equal(attempts, 1)
})

test('the index only includes valid targets, capped by UTF-8 byte length rather than string length', () => {
  const hints = Array.from({ length: 500 }, (_, n) => ({
    targetId: 'allowed',
    blockId: 'block' + n,
    kind: 'block' as const,
    preview: '참'.repeat(250)
  }))
  const index = linkIndex(
    ['allowed', 'allowed', 'invalid/thing', 'second'],
    [{ ...hints[0], targetId: 'other' }, { ...hints[0], blockId: 'broken\n' }, ...hints]
  )
  assert.deepEqual(index.references, ['allowed', 'second'])
  const result = index.locations!
  assert.ok(result.length > 250 && result.length < 400)
  assert.equal(result[0].blockId, 'block0')
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 256 * 1024)
  assert.equal(linkIndex(Array.from({ length: 510 }, (_, i) => 'id' + i)).references.length, 500)
})

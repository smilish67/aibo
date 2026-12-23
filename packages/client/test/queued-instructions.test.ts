import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { WorkspaceClient, watchInstruction } from '../src/transport.ts'

function storage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  }
}

function browser(t: TestContext) {
  const localStorage = storage()
  const sessionStorage = storage()
  const window = new EventTarget()
  const clients: WorkspaceClient[] = []
  let socket: Socket
  class Socket {
    static OPEN = 1
    readyState = 1
    onmessage?: (event: { data: string }) => void
    constructor() {
      socket = this
    }
    receive(data: object) {
      this.onmessage?.({ data: JSON.stringify(data) })
    }
    close() {
      this.readyState = 3
    }
  }
  const posts: { path: string; id: string; prompt: string; blockIds: string[]; subject?: unknown }[] = []
  const api = {
    user: 'writer',
    respond: (id: string): Response | Promise<Response> => Response.json({ id, text: '완료' })
  }
  const fetch = (url: URL, init: RequestInit) => {
    if (url.pathname === '/api/auth/me') return Response.json({ user: { id: api.user } })
    assert.ok(url.pathname.endsWith('/instructions'))
    const payload = JSON.parse(String(init.body))
    assert.deepEqual(Object.keys(payload).sort(), [
      'blockIds',
      'id',
      'projectId',
      'prompt',
      ...('subject' in payload ? ['subject'] : [])
    ])
    posts.push({ path: url.pathname + url.search, ...payload })
    return api.respond(payload.id)
  }
  const globals = {
    localStorage,
    sessionStorage,
    window,
    WebSocket: Socket,
    fetch,
    location: new URL('https://local.invalid')
  }
  t.after(() => clients.forEach((client) => client.stop()))
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  function start() {
    const client = new WorkspaceClient('work', 'writer')
    clients.push(client)
    client.start()
    return client
  }
  async function ready() {
    socket.receive({ type: 'ws:ready', workspaceId: 'work', userId: 'writer' })
    await setImmediate()
  }
  return { start, ready, api, posts, localStorage, sessionStorage, socket: () => socket }
}

test('A reply to a server-generated thread containing six digits reaches the intended conversation exactly once', async (t) => {
  const b = browser(t)
  const c = b.start()
  await b.ready()
  const id = 'post-' + '123456ab'.repeat(8)
  const thread = { kind: 'thread' as const, id, joinedAt: null }
  await c.instruct('book', '이 글 밑에 답해 줘', [], undefined, 'follow-up', thread)
  assert.deepEqual(
    b.posts.map((p) => p.subject),
    [thread]
  )
  for (const bad of ['post-123456', id + '0', id.slice(0, -1) + 'g']) {
    await assert.rejects(
      c.instruct('book', '다시 확인해 줘', [], undefined, 'another', { ...thread, id: bad }),
      { code: 'invalid_instruction' }
    )
  }
  await assert.rejects(c.instruct('book', '다른 대상', [id], undefined, 'third'), {
    code: 'invalid_instruction'
  })
  assert.equal(b.posts.length, 1)
})

test('Server report references containing long digit runs survive offline handoff and are never replaced on retry', async (t) => {
  const b = browser(t)
  const c = b.start()
  const id = 'out-turn-' + '123456ab'.repeat(8)
  const file = 'companion-' + '123456ab'.repeat(8)
  const subject = { kind: 'report' as const, id }
  await c.instruct('book', '첫 번째 항목 보여 줘', [], undefined, 'current-report', subject)
  await c.instruct('book', '선택한 자료를 읽어 줘', [id, file], undefined, 'selected-report')
  b.api.respond = () => denied(403)
  await b.ready()
  assert.equal(c.failed.length, 2)
  assert.deepEqual(b.posts[0].subject, subject)
  assert.deepEqual(b.posts[1].blockIds, [id, file])
  await assert.rejects(c.instruct('book', '열어 줘', ['companion-123456']))
  b.api.respond = (id) => Response.json({ id, text: '완료' })
  await c.retryFailed('current-report')
  assert.deepEqual(b.posts[2], b.posts[0])
  await assert.rejects(
    c.instruct('book', '열어 줘', [], undefined, 'other', { kind: 'report', id: '123456' })
  )
})

const denied = (status: number) => Response.json({ code: 'server_detail' }, { status })

test('Rejected entries leave FIFO, survive same-tab reload only for their author and workspace, and retain the original scope', async (t) => {
  const b = browser(t)
  const client = b.start()
  const notices: string[] = []
  client.subscribe((event) => {
    if (event.type === 'auth:notice') notices.push(event.label)
  })
  const prompt = '자료의 차이점을 정리해 줘'
  const ids = ['left', 'right']
  const first = await client.instruct('project', prompt, ids, 'research')
  ids.pop()
  const second = await client.instruct('project', '보류한 질문')
  await client.instruct('next', '다음 질문')
  const ok = b.api.respond
  b.api.respond = (id) => (id === first.id ? denied(403) : id === second.id ? denied(409) : ok(id))
  await b.ready()
  assert.equal(b.posts.length, 3)
  assert.equal(client.queued, 0)
  assert.equal(b.localStorage.values.size, 0)
  assert.deepEqual(
    client.failed.map(({ status }) => status),
    [403, 409]
  )
  assert.ok(notices.every((label) => !label.includes(prompt) && !label.includes('server_detail')))
  assert.ok(![...b.sessionStorage.values.values()].join('').includes('server_detail'))
  client.stop()
  for (const other of [new WorkspaceClient('other', 'writer'), new WorkspaceClient('work', 'other')]) {
    assert.equal(other.failed.length, 0)
    await assert.rejects(other.retryFailed(first.id))
  }
  const fresh = b.start()
  await assert.rejects(fresh.retryFailed(first.id))
  await b.ready()
  assert.equal(b.posts.length, 3)
  assert.equal(fresh.failed[0].id, first.id)
  assert.ok(fresh.failed[0].prompt === prompt)
  fresh.dismissFailed(second.id)
  await assert.rejects(fresh.retryFailed(second.id))
  b.api.respond = ok
  const send = fresh.retryFailed(first.id)
  await assert.rejects(fresh.retryFailed(first.id))
  await send
  assert.equal(b.posts.length, 4)
  assert.ok(b.posts[3].prompt === prompt)
  assert.equal(b.posts[3].id, first.id)
  assert.deepEqual(b.posts[3].blockIds, ['left', 'right'])
  assert.equal(b.posts[3].path, '/api/workspaces/work/projects/project/instructions?area=research')
  assert.equal(fresh.failed.length, 0)
  assert.equal(b.sessionStorage.values.size, 0)
})

test('A transient failure during explicit retry cannot rearm automatic sends, including after changing accounts', async (t) => {
  const b = browser(t)
  const client = b.start()
  const { id } = await client.instruct('project', '계획을 정리해 줘')
  b.api.respond = () => denied(403)
  await b.ready()
  b.api.respond = () => denied(503)
  await assert.rejects(client.retryFailed(id))
  assert.equal(client.queued, 0)
  client.stop()
  const fresh = b.start()
  await b.ready()
  assert.equal(fresh.failed.length, 1)
  b.api.user = 'other'
  await assert.rejects(fresh.retryFailed(id), /profile_changed/)
  assert.equal(fresh.state, 'expired')
  assert.equal(b.posts.length, 2)
})

test('Unavailable tab storage leaves a rejected request recoverable in memory and outside replay', async (t) => {
  const b = browser(t)
  const client = b.start()
  const { id } = await client.instruct('project', '남은 일을 확인해 줘')
  b.sessionStorage.setItem = () => {
    throw new DOMException('quota', 'QuotaExceededError')
  }
  const ok = b.api.respond
  b.api.respond = () => denied(403)
  await b.ready()
  assert.equal(client.queued, 0)
  assert.equal(client.failed[0]?.id, id)
  assert.equal(b.localStorage.values.size, 0)
  b.api.respond = ok
  await client.retryFailed(id)
  assert.equal(client.failed.length, 0)
  assert.equal(b.posts.length, 2)
})

test('Only a matching socket receipt settles an interrupted replay or manual retry', async (t) => {
  const b = browser(t)
  const client = b.start()
  const first = await client.instruct('project', '자료 확인')
  const second = await client.instruct('project', '다른 질문')
  function echo(requestId: string, areaId = 'main') {
    b.socket().receive({ type: 'aibo:reply', projectId: 'project', requestId, areaId, text: '완료' })
  }
  b.api.respond = (id) => {
    if (id === first.id) {
      echo(id)
      throw new TypeError('lost response')
    }
    echo(id, 'other')
    return denied(409)
  }
  await b.ready()
  assert.equal(client.queued, 0)
  assert.equal(client.failed[0]?.id, second.id)
  b.api.respond = (id) => {
    echo(id)
    throw new TypeError('lost response')
  }
  await assert.rejects(client.retryFailed(second.id))
  assert.equal(client.failed.length, 0)
  client.stop()
  b.start()
  await b.ready()
  assert.equal(b.posts.length, 3)
})

test('Cold replay binds the original request after identity verification, and a lost consent stream stays manual', async (t) => {
  const b = browser(t)
  const first = b.start()
  const prompt = '선택한 자료에서 중요한 약속을 정리해 줘'
  await first.instruct('book', prompt, ['doc'], 'draft', 'replay-1')
  await first.instruct('book', '공유 문서 요약', [], undefined, 'replay-2')
  first.stop()
  const client = b.start()
  const events: string[] = []
  const bindings: unknown[] = []
  const off = client.observeReplay((item) => {
    bindings.push(item)
    const unwatch = watchInstruction(item.id, (frame) => events.push(frame.type))
    return () => {
      unwatch()
      events.push('done/' + item.id)
    }
  })
  b.api.respond = (id) => {
    if (id === 'replay-2') return Response.json({ id, text: '완료' })
    const frame = {
      type: 'read-access',
      id: crypto.randomUUID(),
      category: 'file',
      provider: 'model',
      subject: '공개 전 자료',
      expiresAt: new Date(Date.now() + 60000).toISOString()
    }
    return new Response(JSON.stringify(frame) + '\n', {
      headers: { 'content-type': 'application/x-ndjson' }
    })
  }
  assert.deepEqual(bindings, [])
  await b.ready()
  assert.deepEqual(bindings[0], { id: 'replay-1', projectId: 'book', areaId: 'draft', prompt })
  assert.deepEqual(events, ['read-access', 'done/replay-1', 'done/replay-2'])
  assert.deepEqual(
    b.posts.map((p) => p.id),
    ['replay-1', 'replay-2']
  )
  assert.equal(client.queued, 0)
  assert.deepEqual(
    client.failed.map((i) => i.id),
    ['replay-1']
  )
  assert.ok(!JSON.stringify([...b.sessionStorage.values]).includes('공개 전 자료'))
  off()
  b.api.respond = (id) => Response.json({ id, text: '복구' })
  await client.retryFailed('replay-1')
  assert.equal(client.failed.length, 0)
  assert.equal(bindings.length, 2)
})

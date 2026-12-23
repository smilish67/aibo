import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { ServerEvent, backoffMs } from '@aibo/protocol'
import {
  WorkspaceClient,
  instructionLabel,
  post,
  watchInstruction,
  type Delegation
} from '../../../packages/client/src/transport.ts'
import { fixture } from './fixture.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { standIn } from './stand-in-endpoint.ts'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'

type Item = {
  id: string
  prompt: string
  projectId: string
  blockIds: string[]
  delegation?: Delegation
}
const key = 'aibo:queue:user:work'
const ok = ({ id }: Item) => Response.json({ id, text: '완료' })
const fail = (status: number) => Response.json({ code: 'private_server_detail' }, { status })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// All browser state, including the cookie-backed profile, is private to this test.
function browser(t: TestContext) {
  const sockets: Socket[] = []
  class Socket {
    static OPEN = 1
    readyState = 1
    onmessage?: (event: { data: string }) => void
    onclose?: (event: { code: number }) => void
    constructor(readonly url: URL) {
      sockets.push(this)
    }
    ready(userId = 'user', workspaceId = 'work') {
      this.onmessage?.({ data: JSON.stringify({ type: 'ws:ready', workspaceId, userId }) })
    }
    close(code = 1006) {
      this.readyState = 3
      this.onclose?.({ code })
    }
    send() {}
  }
  const data = new Map<string, string>()
  const storage = {
    writable: true,
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, value: string) {
      if (!this.writable) throw new DOMException('quota', 'QuotaExceededError')
      data.set(k, value)
    },
    removeItem(k: string) {
      if (!this.writable) throw new DOMException('unavailable', 'SecurityError')
      data.delete(k)
    }
  }
  const posted: Item[] = []
  const notices: string[] = []
  const clients: WorkspaceClient[] = []
  const window = new EventTarget()
  const api = {
    profile: (): Response | Promise<Response> => Response.json({ user: { id: 'user' } }),
    deliver: (item: Item, _url: string, _signal: AbortSignal): Response | Promise<Response> => ok(item)
  }
  const network = globalThis.fetch
  const fetch = async (url: URL, init: RequestInit) => {
    // Core talks to its model and its own tools over this computer.
    if (new URL(url).hostname === '127.0.0.1') return network(url, init)
    if (init.credentials !== 'same-origin' || url.origin !== 'https://local.invalid') return fail(401)
    if (url.pathname === '/api/auth/me') return api.profile()
    if (!url.pathname.endsWith('/instructions')) return fail(503)
    const item: Item = JSON.parse(String(init.body))
    posted.push(item)
    return api.deliver(item, url.pathname, init.signal!)
  }
  const globals = {
    window,
    location: new URL('https://local.invalid'),
    localStorage: storage,
    WebSocket: Socket,
    fetch
  }
  t.after(() => clients.forEach((client) => client.stop()))
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const start = (workspace = 'work', user = 'user') => {
    const client = new WorkspaceClient(workspace, user)
    clients.push(client)
    client.subscribe((event) => {
      const validated = ServerEvent.parse(event)
      if (validated.type === 'auth:notice') notices.push(validated.label)
    })
    client.start()
    return client
  }
  const tick = async (delay: number) => {
    t.mock.timers.tick(delay)
    await setImmediate()
  }
  return {
    start,
    api,
    storage,
    data,
    window,
    sockets,
    posted,
    notices,
    tick,
    socket: () => sockets.at(-1)!
  }
}

test('reconnect backs off, reload keeps project order and permanent failures notify once without blocking', async (t) => {
  const b = browser(t)
  const client = b.start()
  for (const delay of [...backoffMs, 10000]) {
    const socket = b.socket()
    socket.close()
    assert.equal(client.state, 'offline')
    await b.tick(delay - 1)
    assert.equal(b.socket(), socket)
    await b.tick(1)
    assert.notEqual(b.socket(), socket)
  }
  const ids = ['block']
  for (const p of ['revoked', 'archived', 'conflict', 'active']) {
    await client.instruct(p, '메모: https://private.invalid', ids)
  }
  ids.push('changed')
  client.stop()
  const fresh = b.start()
  assert.equal(fresh.queued, 4)
  b.api.deliver = (item) => {
    const status = new Map([
      ['revoked', 403],
      ['archived', 404],
      ['conflict', 409]
    ]).get(item.projectId)
    return status ? fail(status) : ok(item)
  }
  b.socket().ready()
  b.socket().ready()
  await setImmediate()
  assert.deepEqual(
    b.posted.map((p) => p.projectId),
    ['revoked', 'archived', 'conflict', 'active']
  )
  assert(b.posted.every((p) => p.blockIds.join() === 'block' && !('sending' in p)))
  assert.equal(fresh.queued, 0)
  assert.equal(b.data.size, 0)
  b.socket().close()
  await b.tick(1000)
  b.socket().ready()
  await setImmediate()
  assert.equal(b.posted.length, 4)
  assert.equal(b.notices.length, 3)
  assert(b.notices.every((n) => /[가-힣]/.test(n) && !/private|메모|https/.test(n)))
})

test('lost HTTP acknowledgement retries the same ID on an open socket and writes one issue in Core', async (t) => {
  const { asked } = await standIn(t)
  const f = await fixture(t, [installDesk, installAssistant])
  // The model reaches the tools of the app over this computer.
  await f.app.listen({ port: 0, host: '127.0.0.1' })
  const b = browser(t)
  const client = b.start(f.w, f.u)
  b.api.profile = () => Response.json({ user: { id: f.u } })
  b.socket().ready(f.u, f.w)
  await setImmediate()
  const done = deferred<void>()
  b.api.deliver = async (item, url) => {
    const reply = await f.app.inject({ method: 'POST', url, payload: item })
    if (b.posted.length === 1) throw new TypeError('disconnected')
    done.resolve()
    return Response.json(reply.json(), { status: reply.statusCode })
  }
  const result = await client.instruct(
    f.p,
    JSON.stringify([['write_issues', { issues: [{ title: '회의 준비' }] }]])
  )
  assert(result.queued)
  assert.equal(client.queued, 1)
  await b.tick(999)
  assert.equal(b.posted.length, 1)
  await b.tick(1)
  assert.equal(b.posted.length, 2)
  await done.promise
  await setImmediate()
  assert(b.posted.every((item) => item.id === result.id))
  assert.equal(client.queued, 0)
  assert.equal(b.sockets.length, 1)
  // Once for the tool and once for the words after it.
  assert.equal(asked.length, 2)
  assert.equal(f.events.filter((e) => e.type === 'aibo:reply').length, 1)
  assert.deepEqual(await f.db.rows(sql`SELECT title FROM issues`), [{ title: '회의 준비' }])
})

test('transient HTTP retries are bounded while online, then reconnect resumes FIFO', async (t) => {
  const b = browser(t)
  const client = b.start()
  const first = await client.instruct('p', '먼저')
  const second = await client.instruct('p', '다음')
  b.api.deliver = () => fail(b.posted.length === 1 ? 429 : 503)
  b.socket().ready()
  await setImmediate()
  for (const delay of backoffMs) await b.tick(delay)
  await b.tick(11000)
  assert.equal(b.posted.length, 1 + backoffMs.length)
  assert(b.posted.every((item) => item.id === first.id))
  assert.equal(client.queued, 2)
  assert.equal(b.notices.length, 1)
  b.api.deliver = ok
  b.window.dispatchEvent(new Event('offline'))
  b.window.dispatchEvent(new Event('online'))
  b.socket().ready()
  await setImmediate()
  assert.deepEqual(
    b.posted.slice(-2).map((p) => p.id),
    [first.id, second.id]
  )
  assert.equal(client.queued, 0)
})

test('account and workspace boundaries hold across stale sockets, profile changes and session expiry', async (t) => {
  const b = browser(t)
  const client = b.start()
  await client.instruct('p', '개인 메모')
  assert.equal(b.start('elsewhere').queued, 0)
  assert.equal(b.start('work', 'other').queued, 0)
  b.sockets[0].ready('other')
  assert.equal(client.state, 'expired')
  const mismatch = b.start()
  b.socket().ready('user', 'other')
  assert.equal(mismatch.state, 'expired')
  b.api.profile = () => Response.json({ user: { id: 'other' } })
  const switched = b.start()
  b.socket().ready()
  await setImmediate()
  assert.equal(switched.state, 'expired')
  assert.equal(b.posted.length, 0)
  b.api.profile = () => Response.json({ user: { id: 'user' } })
  b.api.deliver = () => fail(401)
  const revoked = b.start()
  b.socket().ready()
  await setImmediate()
  assert.equal(revoked.state, 'expired')
  assert.equal(revoked.queued, 1)
  await assert.rejects(revoked.instruct('p', '다시'), /cannot_queue/)
  await b.tick(5000)
  assert.equal(b.posted.length, 1)
  b.api.deliver = ok
  b.start()
  b.socket().ready()
  await setImmediate()
  assert.equal(b.posted.length, 2)
  assert.equal(b.posted[0].id, b.posted[1].id)
})

test('a cookie change on an established connection cannot submit or queue a new instruction', async (t) => {
  const b = browser(t)
  const client = b.start()
  b.socket().ready()
  await setImmediate()
  b.api.profile = () => Response.json({ user: { id: 'other' } })
  await assert.rejects(client.instruct('p', '개인 메모'), /profile_changed/)
  assert.equal(client.state, 'expired')
  assert.equal(client.queued, 0)
  assert.equal(b.posted.length, 0)
  assert.equal(b.data.size, 0)
})

test('stop cancels stale profile lookups, in-flight fetch and scheduled retries', async (t) => {
  const b = browser(t)
  const client = b.start()
  await client.instruct('p', '먼저')
  await client.instruct('p', '다음')
  const pending = deferred<Response>()
  b.api.profile = () => pending.promise
  b.socket().ready()
  await setImmediate()
  client.stop()
  pending.resolve(Response.json({ user: { id: 'user' } }))
  await setImmediate()
  await assert.rejects(client.instruct('p', '중단 후'), /cannot_queue/)
  assert.equal(b.posted.length, 0)
  client.start()
  b.api.profile = () => Response.json({ user: { id: 'user' } })
  let inFlight!: AbortSignal
  b.api.deliver = async (_item, _url, signal) => {
    inFlight = signal
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  }
  b.socket().ready()
  await setImmediate()
  b.socket().close(1008)
  assert(inFlight.aborted)
  await setImmediate()
  assert.equal(client.state, 'expired')
  assert.equal(b.posted.length, 1)
  const next = b.start()
  b.api.deliver = () => fail(502)
  b.socket().ready()
  await setImmediate()
  next.stop()
  await b.tick(10000)
  assert.equal(b.posted.length, 2)
  assert.equal(next.queued, 2)
})

test('malformed data, credentials, approval actions and challenge calls never enter replay', async (t) => {
  const b = browser(t)
  const blocked = [
    '123456',
    '인증번호 １２３ ４５６',
    '확인 1-2-3-4-5-6',
    'OTP 1234',
    'password=example',
    'Bearer example',
    'API_KEY=test',
    '비밀번호 예시',
    '토큰 예시',
    'https://name:example@host.invalid',
    'https://host.invalid/?%74oken=example',
    'ghp_example',
    'sk-example',
    'x'.repeat(43),
    'https://host.invalid/?sessionid=example',
    'git push --force',
    '프로덕션 배포해 줘',
    '전체 공지 발송',
    '메일 보내 줘',
    '파일 영구 삭제',
    '승인해 줘'
  ]
  const good = { id: crypto.randomUUID(), projectId: 'p', prompt: '메모: 일정 정리', blockIds: [] }
  const delegation: Delegation = { kind: 'thread', id: crypto.randomUUID() }
  b.data.set(
    key,
    JSON.stringify([
      null,
      0,
      '',
      false,
      [],
      {},
      { ...good, prompt: ' ' },
      { ...good, prompt: 'a'.repeat(32769) },
      { ...good, prompt: '\0' },
      { ...good, projectId: '../other' },
      { ...good, blockIds: [{}] },
      { ...good, blockIds: ['123456'] },
      { ...good, blockIds: Array(257).fill('a') },
      { ...good, approvalId: 'ignored' },
      { ...good, userId: 'other' },
      { ...good, id: crypto.randomUUID(), delegation },
      ...blocked.map((prompt) => ({ ...good, id: crypto.randomUUID(), prompt })),
      good,
      good
    ])
  )
  const client = b.start()
  assert.equal(client.queued, 1)
  await setImmediate()
  assert.equal(JSON.parse(b.data.get(key)!).length, 1)
  for (const prompt of blocked)
    await assert.rejects(client.instruct('p', prompt), /invalid_instruction|cannot_queue/)
  await assert.rejects(client.instruct('p', '메모', ['sk-example']), /invalid_instruction/)
  await assert.rejects(client.request('/api/auth/2fa/fake', post()), /private_server_detail/)
  await assert.rejects(
    client.request('/api/workspaces/work/approvals/fake', post()),
    /private_server_detail/
  )
  assert.equal(client.queued, 1)
  const prompt = '이 대화에서 후속 작업을 정리해 줘.'
  const id = crypto.randomUUID()
  t.after(watchInstruction(id, () => {}, delegation))
  await assert.rejects(client.instruct('p', prompt, [], undefined, id), /cannot_queue/)
  assert.equal(client.queued, 1)
  await client.instruct('p', prompt)
  assert.equal(JSON.parse(b.data.get(key)!).length, 2)
  assert.ok(!b.data.get(key)!.includes(delegation.id))
  b.socket().ready()
  await setImmediate()
  assert.equal(b.posted.length, 2)
  assert.equal(b.posted[0].id, good.id)
  assert.equal(b.posted[1].prompt, prompt)
  assert.equal(b.posted[1].delegation, undefined)
  await client.instruct('p', prompt, [], undefined, id)
  assert.equal(b.posted.length, 3)
  assert.deepEqual(b.posted[2].delegation, delegation)
  assert.equal(instructionLabel(b.posted[2].prompt), '이 대화에서 후속 작업을 정리해 줘.')
  assert.equal(b.data.size, 0)
})

test('invalid JSON is discarded and the queue limit never evicts earlier instructions', async (t) => {
  const b = browser(t)
  b.data.set(key, '[')
  const client = b.start()
  await setImmediate()
  assert.equal(b.data.size, 0)
  const entries = Array.from({ length: 100 }, () => ({
    id: crypto.randomUUID(),
    projectId: 'p',
    prompt: '메모: 일정',
    blockIds: []
  }))
  const full = JSON.stringify(entries)
  b.data.set(key, full)
  await assert.rejects(client.instruct('p', '추가'), /cannot_queue/)
  assert(b.data.get(key) === full)
})

test('failed writes never claim success or execute a stale copy after reload', async (t) => {
  const b = browser(t)
  const client = b.start()
  b.storage.writable = false
  await assert.rejects(client.instruct('p', '저장 실패'), /cannot_queue/)
  assert.equal(client.queued, 0)
  b.storage.writable = true
  const queued = await client.instruct('p', '일정 정리')
  b.api.deliver = (item) => {
    b.storage.writable = false
    return ok(item)
  }
  b.socket().ready()
  await setImmediate()
  assert.equal(b.posted.length, 1)
  assert.equal(b.posted[0].id, queued.id)
  assert.equal(b.notices.length, 2)
  client.stop()
  b.storage.writable = true
  const fresh = b.start()
  b.socket().ready()
  await setImmediate()
  assert.equal(fresh.queued, 0)
  assert.equal(b.posted.length, 1)
  assert.equal(b.data.size, 0)
})

test('two clients can append during replay without erasing or double-sending each other’s work', async (t) => {
  const b = browser(t)
  const a = b.start(),
    other = b.start()
  const first = await a.instruct('p', '첫 번째')
  const second = await other.instruct('p', '두 번째')
  const pending = deferred<Response>()
  b.api.deliver = (item) => (item.id === first.id ? pending.promise : ok(item))
  b.sockets[0].ready()
  b.sockets[1].ready()
  await setImmediate()
  assert.equal(b.posted.length, 1)
  const third = await other.instruct('p', '세 번째')
  pending.resolve(ok(b.posted[0]))
  await setImmediate()
  assert.deepEqual(
    b.posted.map((item) => item.id),
    [first.id, second.id, third.id]
  )
  assert.equal(a.queued, 0)
  assert.equal(other.queued, 0)
  assert.equal(b.data.size, 0)
})

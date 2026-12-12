import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Providers } from '../src/main/providers'
import { canonicalEndpoint } from '../src/main/providers/http'
import type { Vault } from '../src/main/providers/storage'
import type { Generation, ProviderDraft, ProviderInfo } from '../src/shared/providers'

async function loopback(t: TestContext, handle: RequestListener) {
  const server = createServer(handle)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    return new Promise<void>((done) => server.close(() => done()))
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

async function fixture(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'aibo-provider-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

function save(p: Providers, data: ProviderDraft) {
  return p.invoke('provider:save', data) as Promise<ProviderInfo>
}

function question(providerId: string): Generation {
  return {
    providerId,
    sessionId: 'private-session-id',
    messages: [
      { role: 'system', content: '한글로 답해요.' },
      { role: 'assistant', content: '준비됐어요.' },
      { role: 'user', content: '예제 질문' }
    ]
  }
}

const mockVault: Vault = {
  async available() {
    return true
  },
  async encrypt(text) {
    return Buffer.from(text).reverse()
  },
  async decrypt(bytes) {
    return bytes.reverse().toString()
  }
}

test('Ollama reads only local tags and preserves Korean deltas, roles, and an unterminated last line', async (t) => {
  const calls: string[] = []
  const url = await loopback(t, (request, response) => {
    calls.push(request.method + ' ' + request.url)
    assert.equal(request.headers.authorization, undefined)
    if (request.url === '/api/tags') {
      response.end(
        JSON.stringify({
          models: [
            { name: 'alpha' },
            { model: 'beta' },
            { name: 'alpha' },
            { name: 'bad:cloud' },
            { name: 'other', remote_host: 'example.invalid' }
          ]
        })
      )
      return
    }
    let input = ''
    request
      .setEncoding('utf8')
      .on('data', (part) => {
        input += part
      })
      .on('end', () => {
        assert.deepEqual(JSON.parse(input), {
          model: 'alpha',
          messages: question('').messages,
          stream: true
        })
        const bytes = Buffer.from(
          '{"message":{"thinking":"비공개","content":"한글"},"done":false}\r\n{"message":{"content":" 💬"},"done":false}\n{"done":true}'
        )
        const offset = bytes.indexOf('한글') + 1
        response.write(bytes.subarray(0, offset))
        setImmediate(() => response.end(bytes.subarray(offset)))
      })
  })
  const p = new Providers(':memory:')
  const draft: ProviderDraft = {
    kind: 'ollama',
    name: '이 컴퓨터',
    endpoint: url + '/api/chat',
    model: 'alpha'
  }
  const item = await save(p, draft)
  assert.deepEqual(calls, [])
  assert.equal(item.endpoint, url)
  assert.deepEqual(await p.invoke('provider:models', draft), ['alpha', 'beta'])
  assert.match(String(await p.invoke('provider:test', { id: item.id })), /선택한 모델을 확인/)
  const got: string[] = []
  assert.equal(
    await p.generate(question(item.id), new AbortController().signal, (x) => got.push(x)),
    '한글 💬'
  )
  assert.deepEqual(got, ['한글', ' 💬'])
  assert.deepEqual(calls, ['GET /api/tags', 'GET /api/tags', 'POST /api/chat'])
  await assert.rejects(save(p, { ...draft, model: 'foo:cloud' }), /클라우드/)
  await assert.rejects(save(p, { ...draft, apiKey: 'fake-private-key' }))
  p.close()
})

test('OpenAI SSE keeps separate text events, ignores reasoning and strips a secret from model discovery', async (t) => {
  const key = 'fake-provider-secret'
  const url = await loopback(t, (request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + key)
    if (request.url === '/v1/models') {
      response.end(JSON.stringify({ data: [{ id: key }, { id: 'x' }, { id: 'y' }] }))
      return
    }
    assert.equal(request.url, '/v1/chat/completions')
    response.setHeader('Content-Type', 'text/event-stream')
    response.write(
      ': keep-alive\r\n\r\ndata: {"choices":[{"delta":{"role":"assistant","reasoning_content":"숨김"}}]}\r\n\r\n'
    )
    response.write('data: {"choices":[\r\ndata: {"delta":{"content":"하나"}}]}\r\n\r\n')
    response.write('data: {"choices":[{"delta":{"content":" 둘"}}]}\n\n')
    response.end('data: [DONE]\n\ndata: {"choices":[{"delta":{"content":"늦음"}}]}\n\n')
  })
  const p = new Providers(':memory:', { vault: mockVault })
  const draft: ProviderDraft = {
    kind: 'openai',
    name: '테스트',
    model: 'x',
    endpoint: url + '/v1/chat/completions',
    apiKey: key
  }
  const item = await save(p, draft)
  assert.equal(item.endpoint, url + '/v1')
  assert.equal(item.hasKey, true)
  assert.deepEqual(
    await p.invoke('provider:models', { id: item.id, kind: 'openai', endpoint: item.endpoint }),
    ['x', 'y']
  )
  const got: string[] = []
  assert.equal(
    await p.generate(question(item.id), new AbortController().signal, (d) => got.push(d)),
    '하나 둘'
  )
  assert.deepEqual(got, ['하나', ' 둘'])
  p.close()
})

test('an OS vault secret is bound to the selected host, survives restart, and never enters public records', async (t) => {
  const root = await fixture(t)
  const key = 'not-a-real-api-key'
  let calls = 0
  const endpoint = await loopback(t, (request, response) => {
    calls++
    assert.equal(request.headers.authorization, 'Bearer ' + key)
    response.end('{"data":[{"id":"example"}]}')
  })
  const settings = join(root, 'providers.json')
  const draft: ProviderDraft = { kind: 'openai', endpoint, name: 'demo', model: 'example' }
  const first = new Providers(root, { vault: mockVault })
  const item = await save(first, { ...draft, apiKey: key })
  first.close()
  const raw = await readFile(settings, 'utf8')
  assert.equal(raw.includes(key), false)
  const second = new Providers(root, { vault: mockVault })
  assert.deepEqual(second.list(), [item])
  assert(!JSON.stringify(second.list()).includes('encrypted'))
  assert(!JSON.stringify(second.list()).includes(key))
  await second.invoke('provider:test', { id: item.id })
  assert.equal(calls, 1)
  for (const op of ['provider:save', 'provider:models']) {
    await assert.rejects(
      second.invoke(op, { ...draft, id: item.id, endpoint: endpoint + '/another' }),
      /기존 키/
    )
  }
  assert.equal(calls, 1)
  second.close()
  await writeFile(settings, raw.replace(endpoint, endpoint + '/tampered'))
  const edited = new Providers(root, { vault: mockVault })
  await assert.rejects(edited.invoke('provider:test', { id: item.id }), /저장한 키/)
  assert.equal(calls, 1)
  const cleared = await save(edited, {
    ...draft,
    id: item.id,
    endpoint: endpoint + '/tampered',
    clearKey: true,
    approved: true
  })
  assert.equal(cleared.hasKey, false)
  assert.equal((await readFile(settings, 'utf8')).includes('encrypted'), false)
  edited.close()
})

test('session-only key is lost on restart and corrupt configuration is never silently overwritten', async (t) => {
  const root = await fixture(t)
  const p = new Providers(root)
  const draft: ProviderDraft = {
    kind: 'openai',
    name: 'temporary',
    model: 'test',
    endpoint: 'http://127.0.0.1:9/v1',
    apiKey: 'fake-key-never-saved'
  }
  await assert.rejects(save(p, draft), /보안 저장소/)
  const info = await save(p, { ...draft, sessionKey: true })
  assert.equal(info.sessionKey, true)
  assert.equal(info.hasKey, true)
  const path = join(root, 'providers.json')
  assert(!(await readFile(path, 'utf8')).includes(draft.apiKey!))
  p.close()
  const reopened = new Providers(root)
  assert.equal(reopened.list()[0].needsKey, true)
  await assert.rejects(reopened.invoke('provider:test', { id: info.id }), /다시 입력/)
  await reopened.invoke('provider:remove', { id: info.id })
  assert.deepEqual(reopened.list(), [])
  reopened.close()
  await writeFile(path, '{"version":909}')
  const damaged = new Providers(root)
  assert.deepEqual(damaged.list(), [])
  await assert.rejects(damaged.invoke('provider:list'), /원본을 보존/)
  await assert.rejects(save(damaged, draft), /원본을 보존/)
  assert.equal(await readFile(path, 'utf8'), '{"version":909}')
  damaged.close()
})

test('only local HTTP or explicit HTTPS profiles are accepted, never commands, query strings, or URL credentials', async () => {
  for (const endpoint of [
    'http://other.example',
    'https://user:pwd@other.example',
    'http://localhost@x.invalid',
    'http://localhost/?k=test',
    'https://x.invalid/#key',
    'https://evil.invalid/../v1',
    'https://example.invalid/%2f',
    'file:///tmp/s',
    'http://localhost.evil.invalid'
  ]) {
    assert.throws(() => canonicalEndpoint('openai', endpoint))
  }
  assert.throws(() => canonicalEndpoint('ollama', 'https://example.invalid'))
  assert.equal(canonicalEndpoint('openai', 'http://[::1]:1234/v1/'), 'http://[::1]:1234/v1')
  const p = new Providers(':memory:')
  const draft = {
    name: '외부',
    kind: 'openai',
    endpoint: 'https://server.invalid/v1',
    model: 'test'
  } as const
  await assert.rejects(save(p, draft), /외부 서버/)
  await assert.rejects(p.invoke('provider:models', draft), /외부 서버/)
  await assert.rejects(p.invoke('provider:save', { ...draft, approved: true, args: ['--all'] }))
  await assert.rejects(
    p.invoke('provider:save', {
      name: 'CLI',
      kind: 'acp',
      cli: 'agy',
      approved: true,
      path: '/tmp/agy'
    })
  )
  await assert.rejects(
    p.invoke('provider:save', { name: 'CLI', kind: 'acp', cli: 'powershell', approved: true })
  )
  await assert.rejects(
    p.invoke('provider:save', { name: 'CLI', kind: 'acp', cli: 'agy', approved: true })
  )
  await assert.rejects(p.invoke('provider:generate', {}))
  assert.deepEqual(p.list(), [])
  p.close()
})

test('untrusted details, redirects, truncated or malformed streams and echoes of a split key all fail closed', async (t) => {
  const secret = 'fake-untrusted-token'
  let redirected = false
  let mode = ''
  const endpoint = await loopback(t, (request, response) => {
    if (request.url === '/leak') {
      redirected = true
      response.end()
      return
    }
    if (mode === 'redirect') {
      response.writeHead(307, { Location: '/leak' })
      response.end()
      return
    }
    if (mode === 'error-body') {
      response.writeHead(401)
      response.end(secret)
      return
    }
    if (mode === 'echo') {
      response.write('data: {"choices":[{"delta":{"content":"공개 fake-untr"}}]}\n\n')
      response.end('data: {"choices":[{"delta":{"content":"usted-token"}}]}\n\ndata: [DONE]\n\n')
      return
    }
    if (mode === 'broken') {
      response.end('data: {broken}\n\n')
      return
    }
    if (mode === 'error-event') {
      response.end('data: {"error":{"message":"' + secret + '"}}\n\n')
      return
    }
    if (mode === 'tool') {
      response.end('data: {"choices":[{"delta":{"tool_calls":[{}]}}]}\n\ndata: [DONE]\n\n')
      return
    }
    response.end('data: {"choices":[{"delta":{"content":"부분 답변"}}]}\n\n')
  })
  const p = new Providers(':memory:', { vault: mockVault })
  const item = await save(p, {
    kind: 'openai',
    name: 'failure cases',
    endpoint,
    model: 'm',
    apiKey: secret
  })
  for (mode of ['redirect', 'error-body', 'echo', 'broken', 'error-event', 'tool', 'incomplete']) {
    const deltas: string[] = []
    await assert.rejects(
      p.generate(question(item.id), new AbortController().signal, (d) => deltas.push(d)),
      (error: unknown) => {
        assert.ok(!String(error).includes(secret))
        return true
      }
    )
    assert.equal(redirected, false)
    assert.ok(!deltas.join('').includes('fake-untr'))
  }
  p.close()
})

test(
  'caller cancellation, deletion, and application shutdown abort streaming without a second request',
  { timeout: 5000 },
  async (t) => {
    let count = 0
    const endpoint = await loopback(t, (_request, response) => {
      count++
      response.write('{"message":{"content":"첫 문장"}}\n')
    })
    const p = new Providers(':memory:')
    const item = await save(p, { kind: 'ollama', name: 'abort demo', endpoint, model: 'm' })
    const aborted = AbortSignal.abort()
    await assert.rejects(
      p.generate(question(item.id), aborted, () => {}),
      { name: 'AbortError' }
    )
    assert.equal(count, 0)
    for (const mode of ['caller', 'remove', 'close']) {
      const current =
        mode === 'close'
          ? await save(p, { kind: 'ollama', name: 'new', endpoint, model: 'm' })
          : item
      const controller = new AbortController()
      const got: string[] = []
      await assert.rejects(
        p.generate(question(current.id), controller.signal, (x) => {
          got.push(x)
          if (mode === 'caller') controller.abort()
          else if (mode === 'remove') void p.invoke('provider:remove', { id: current.id })
          else p.close()
        }),
        { name: 'AbortError' }
      )
      assert.deepEqual(got, ['첫 문장'])
    }
    assert.equal(count, 3)
  }
)

test('a delayed key-store write cannot recreate a removed connection', async () => {
  let release!: (value: Buffer) => void
  const gate = new Promise<Buffer>((resolve) => {
    release = resolve
  })
  const p = new Providers(':memory:', { vault: { ...mockVault, encrypt: () => gate } })
  const draft: ProviderDraft = {
    kind: 'openai',
    endpoint: 'http://localhost:9123',
    name: 'concurrency',
    model: 'x'
  }
  const item = await save(p, draft)
  const update = save(p, { ...draft, id: item.id, apiKey: 'synthetic-secret', approved: true })
  await p.invoke('provider:remove', { id: item.id })
  release(Buffer.from('fixture ciphertext'))
  await assert.rejects(update, /이미 변경/)
  assert.deepEqual(p.list(), [])
  p.close()
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Connectors } from '../src/main/connectors'
import { endpoint, pin } from '../src/main/connectors/transport'
import { headerValue, toolFrom, validate } from '../src/main/connectors/schema'
import {
  argumentObject,
  modernVersion,
  type ConnectorApproval,
  type ConnectorDirectory,
  type ConnectorOutput,
  type ConnectorServer
} from '../src/shared/connectors'
import { demoSession, demoToken, fakeVault, fixture, unavailableVault } from './connectors-fixture'
import { inputHints, promptText, proposedInput } from '../src/renderer/src/connectors/suggestion'

const request = <T = ConnectorServer>(
  c: Connectors,
  op: string,
  data: unknown = {},
  owner = 'fox'
) => c.invoke('connectors:' + op, data, owner) as Promise<T>
const ref = (s: ConnectorServer) => ({ id: s.id, rev: s.rev })
const read = (c: Connectors, s: ConnectorServer) =>
  request(c, 'discover', { ...ref(s), approved: true })
const grant = (c: Connectors, s: ConnectorServer) =>
  request(c, 'grant', { ...ref(s), tool: s.tools[0].id, enabled: true })
const input = JSON.stringify({ city: '서울', days: 3, format: 'full', forecast: true })
const prepare = (c: Connectors, s: ConnectorServer, json = input) =>
  request<ConnectorApproval>(c, 'preview', { ...ref(s), tool: s.tools[0].id, json })
const run = (c: Connectors, a: ConnectorApproval) =>
  request<ConnectorOutput>(c, 'commit', { token: a.token, approved: true })
const catalog = (c: Connectors, owner = 'fox') => c.invoke('connectors:catalog', {}, owner)
const open = async (c: Connectors, f: Awaited<ReturnType<typeof fixture>>) =>
  grant(c, await read(c, await request(c, 'save', f.settings)))

test('HTTPS resolution pins a public address and accepts only explicitly named loopback', async () => {
  const signal = new AbortController().signal
  for (const url of [
    'http://place.net/mcp',
    'http://127.1/mcp',
    'http://127.0.0.2:3000',
    'http://[::1]/mcp',
    'https://127.01',
    'https://foo.local/mcp',
    'https://user@domain.net/mcp',
    'https://10.0.0.2/mcp',
    'https://domain.net/?secret',
    'https://domain.net/a/../b',
    'https://domain.net/%2F%2Fbad',
    'https://domain.net/#token',
    'https://localhost.example'
  ])
    assert.throws(() => endpoint(url))
  const publicTest = 'https://unused.domain.org:9443/path/mcp'
  const resolve = async () => ['8.8.8.8', '2606:4700:4700::1111']
  assert.equal(await pin(publicTest, signal, resolve), '8.8.8.8')
  assert.equal(
    await pin('http://localhost:8182/mcp', signal, async () => {
      throw Error('no DNS')
    }),
    '127.0.0.1'
  )
  for (const ip of [
    '127.0.0.1',
    '192.168.1.2',
    '::1',
    '::ffff:10.0.0.4',
    'fc00::1',
    '169.254.169.254',
    '192.0.2.100'
  ])
    await assert.rejects(
      pin(publicTest, signal, async () => ['8.8.8.8', ip]),
      /내부 주소/
    )
})

test('2026 discovery, JSON and SSE, per-character grants, single-use reviewed call and text-only results', async () => {
  const f = await fixture(),
    c = new Connectors(':memory:', { vault: unavailableVault })
  try {
    const start = await request(c, 'save', f.settings)
    const dir = await request<ConnectorDirectory>(c, 'list')
    assert.equal(JSON.stringify(dir).includes(demoToken), false)
    assert.equal(start.tools.length, 0)
    assert.equal(f.calls.length, 0)
    assert.deepEqual(await catalog(c), [])
    await assert.rejects(request(c, 'discover', ref(start)), /확인/)
    await assert.rejects(request(c, 'discover', { ...ref(start), approved: true }, 'cat'))
    const source = await read(c, start)
    assert.equal(source.tools.length, 2)
    assert.equal(source.skipped, 2)
    assert.equal(source.version, modernVersion)
    assert.deepEqual(
      f.calls.map((r) => r.method),
      ['server/discover', 'tools/list', 'tools/list']
    )
    assert.equal(f.calls[2].params.cursor, 'page2')
    await assert.rejects(prepare(c, source), /허용/)
    const s = await grant(c, source)
    assert.equal(s.tools[0].enabled, true)
    assert.deepEqual(await catalog(c), [
      {
        id: s.tools[0].id,
        title: 'weather.lookup',
        excerpt: '허용한 외부 도구 · 직접 검토 후 실행'
      }
    ])
    assert.deepEqual(await catalog(c, 'cat'), [])
    await assert.rejects(prepare(c, s, '{"city":"a"}'), /규칙/)
    await assert.rejects(prepare(c, s, '{"city":"서울","other":true}'), /규칙/)
    await assert.rejects(prepare(c, s, '{"__proto__":{}}'), /속성/)
    await assert.rejects(prepare(c, s, '{"password":"no"}'), /암호/)
    await assert.rejects(prepare(c, s, '{"hidden":{"token":"no"}}'), /암호/)
    await assert.rejects(prepare(c, s, '{"city":"인천","city":"세종"}'), /중복/)
    await assert.rejects(prepare(c, s, '{"city":"서\\u200f울"}'), /숨긴/)
    await assert.rejects(prepare(c, s, '{}'), /규칙/)
    await assert.rejects(prepare(c, s, 'this is not json'), /JSON/)
    const preview = await prepare(c, s)
    assert.equal(f.calls.length, 3)
    assert.equal(preview.endpoint, s.endpoint)
    assert.equal(preview.headers['Mcp-Param-City'], '=?base64?7ISc7Jq4?=')
    assert.deepEqual(JSON.parse(preview.json), JSON.parse(input))
    await assert.rejects(request(c, 'commit', { token: preview.token, approved: false }), /승인/)
    await assert.rejects(
      request(c, 'commit', { token: preview.token, approved: true, arguments: {} })
    )
    await assert.rejects(request(c, 'commit', { token: preview.token, approved: true }, 'cat'))
    preview.json = '{}'
    f.mode.transport = 'sse'
    const output = await run(c, preview)
    assert.equal(output.omitted, 2)
    assert.match(output.text, /아침은 맑아요/)
    assert.match(output.text, /temperature/)
    assert.doesNotMatch(output.text, /never display|does-not-exist/)
    await assert.rejects(run(c, preview), /바뀌었/)
    assert.equal(f.calls.filter((c) => c.method === 'tools/call').length, 1)
    for (const row of f.calls) {
      assert.equal(row.headers['mcp-method'], row.method)
      assert.equal(row.headers['mcp-protocol-version'], modernVersion)
      assert.equal(row.params._meta['io.modelcontextprotocol/protocolVersion'], modernVersion)
      assert.ok(row.params._meta['io.modelcontextprotocol/clientCapabilities'])
      assert.equal(row.headers.authorization, 'Bearer ' + demoToken)
    }
    const sent = f.calls.at(-1)!
    assert.equal(sent.headers['mcp-name'], 'weather.lookup')
    assert.equal(sent.headers['mcp-param-city'], '=?base64?7ISc7Jq4?=')
    assert.deepEqual(sent.params.arguments, JSON.parse(input))
    await request(c, 'disconnect', { ...ref(s), approved: true })
    assert.equal(f.calls.at(-1)?.method, 'tools/call')
    assert.equal((await request<ConnectorDirectory>(c, 'list')).servers[0].connected, false)
  } finally {
    c.close()
    await f.stop()
  }
})

test('legacy negotiation follows initialize, notification, session headers and explicit DELETE only', async () => {
  const f = await fixture(),
    c = new Connectors(':memory:')
  try {
    f.mode.legacy = true
    f.mode.version = '2025-06-18'
    const s = await open(c, f)
    assert.equal(s.version, '2025-06-18')
    assert.deepEqual(
      f.calls.slice(0, 3).map((c) => c.method),
      ['server/discover', 'initialize', 'notifications/initialized']
    )
    assert.equal(f.calls[1].headers['mcp-session-id'], undefined)
    await run(c, await prepare(c, s))
    await request(c, 'disconnect', { ...ref(s), approved: true })
    assert.equal(f.calls.at(-1)?.method, 'DELETE')
    for (const row of f.calls.slice(2)) {
      assert.equal(row.headers['mcp-protocol-version'], '2025-06-18')
      assert.equal(row.headers['mcp-session-id'], demoSession)
    }
    const n = f.calls.length
    c.release()
    assert.equal(f.calls.length, n)
    f.mode.version = '1900-01-01'
    await assert.rejects(read(c, s), /버전/)
  } finally {
    c.close()
    await f.stop()
  }
})

test('approval expires, route release cancels pending operations and changed tools require a fresh grant', async () => {
  let now = 100
  const f = await fixture(),
    c = new Connectors(':memory:', { now: () => now })
  try {
    const s = await open(c, f)
    const preview = await prepare(c, s)
    now = preview.expires
    await assert.rejects(run(c, preview), /시간/)
    const next = await prepare(c, s)
    c.release()
    await assert.rejects(run(c, next), /바뀌었/)
    const again = await prepare(c, s)
    f.mode.changed = true
    await assert.rejects(run(c, again), /규칙이 바뀌/)
    assert.equal(
      f.calls.some((x) => x.method === 'tools/call'),
      false
    )
    assert.deepEqual(await catalog(c), [])
    const replacement = (await request<ConnectorDirectory>(c, 'list')).servers[0]
    assert.notEqual(replacement.tools[0].id, s.tools[0].id)
    f.mode.hold = 'tools/list'
    const pending = read(c, replacement)
    const blocked = assert.rejects(pending, /중단/)
    await delay(40)
    await request(c, 'cancel')
    await blocked
  } finally {
    c.close()
    await f.stop()
  }
})

test('reject redirects, incompatible RPC IDs, repeated cursors and credential echoes', async () => {
  const f = await fixture()
  const c = new Connectors(':memory:', { timeout: 220 })
  try {
    const saved = await request(c, 'save', f.settings)
    f.mode.status = 302
    await assert.rejects(read(c, saved), /이동/)
    assert.equal(f.calls.length, 1)
    f.mode.status = 401
    await assert.rejects(read(c, saved), /권한/)
    f.mode.status = 0
    f.mode.malformed = true
    await assert.rejects(read(c, saved), /응답/)
    f.mode.malformed = false
    f.mode.loop = true
    await assert.rejects(read(c, saved), /반복/)
    f.mode.loop = false
    f.mode.duplicate = true
    await assert.rejects(read(c, saved), /같은 이름/)
    f.mode.duplicate = false
    f.mode.hold = 'server/discover'
    await assert.rejects(read(c, saved), /시간/)
  } finally {
    c.close()
    await f.stop()
  }
})

test('untrusted responses cannot trigger follow-up requests or retries', async () => {
  const f = await fixture(),
    c = new Connectors(':memory:')
  try {
    const s = await open(c, f)
    for (const flag of ['incomplete', 'leak', 'drop', 'invalidOutput'] as const) {
      f.mode[flag] = true
      const a = await prepare(c, s)
      const before = f.calls.length
      await assert.rejects(run(c, a), /추가 입력|인증 정보|결과|출력 규칙/)
      await assert.rejects(run(c, a))
      assert.deepEqual(
        f.calls.slice(before).map((c) => c.method),
        ['tools/list', 'tools/list', 'tools/call']
      )
      f.mode[flag] = false
    }
  } finally {
    c.close()
    await f.stop()
  }
})

test('protected tokens, cache restoration, owner boundary and endpoint rebind', async () => {
  const root = mkdtempSync(join(tmpdir(), 'aibo-connectors-'))
  const f = await fixture(),
    vault = fakeVault()
  try {
    const c = new Connectors(root, { vault })
    const e = await request(c, 'save', { ...f.settings, credential: 'protected' })
    const s = await grant(c, await read(c, e))
    const known = await catalog(c)
    c.close()
    for (const file of readdirSync(root)) {
      const bytes = readFileSync(join(root, file))
      for (const secret of [demoToken, demoSession]) assert.ok(!bytes.includes(secret))
    }
    const reopened = new Connectors(root, { vault })
    assert.deepEqual(await catalog(reopened), known)
    assert.deepEqual(await catalog(reopened, 'cat'), [])
    assert.equal(f.calls.length, 3)
    await assert.rejects(
      request(reopened, 'save', {
        ...f.settings,
        original: ref(s),
        endpoint: f.endpoint + '/new',
        token: undefined
      }),
      /다시 입력/
    )
    const refreshed = await read(reopened, s)
    assert.equal(refreshed.tools[0].enabled, true)
    const rotated = await request(reopened, 'save', {
      ...f.settings,
      original: ref(refreshed),
      token: 'second_fake_token'
    })
    assert.deepEqual(rotated.tools, [])
    reopened.close()
    const session = new Connectors(root, { vault })
    const ready = await request<ConnectorDirectory>(session, 'list')
    assert.equal(ready.servers[0].ready, false)
    await request(session, 'remove', { ...ref(rotated), approved: true })
    assert.equal((await request<ConnectorDirectory>(session, 'list')).servers.length, 0)
    session.close()
  } finally {
    await f.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

test('isolated JSON Schema validation, local definitions and header constraints', async () => {
  const s = {
    type: 'object',
    $defs: { point: { type: 'integer', minimum: 1 } },
    properties: { amount: { $ref: '#/$defs/point' } }
  }
  const signal = new AbortController().signal
  await validate(s, { amount: 5 }, signal)
  await assert.rejects(validate(s, { amount: -1 }, signal), /규칙/)
  assert.throws(() =>
    toolFrom({
      name: 'bad',
      inputSchema: { type: 'object', $ref: 'https://unknown.invalid/schema' }
    })
  )
  assert.throws(() =>
    toolFrom({
      name: 'bad',
      inputSchema: { type: 'object', properties: { a: { type: 'number', 'x-mcp-header': 'X' } } }
    })
  )
  assert.throws(() =>
    toolFrom({
      name: 'bad',
      inputSchema: {
        type: 'object',
        properties: {
          a: { type: 'string', 'x-mcp-header': 'X' },
          b: { type: 'integer', 'x-mcp-header': 'x' }
        }
      }
    })
  )
  assert.equal(headerValue('hello'), 'hello')
  assert.match(headerValue('x\ny'), /^=\?base64\?/)
  assert.match(headerValue('=?base64?literal?='), /^=\?base64\?PT/)
})

test('only explicit schema hints enter the draft and a proposal must be bound to a named granted tool', async () => {
  const hidden = 'confidential fixture value'
  const input = {
    type: 'object',
    required: ['city', 'secret'],
    properties: {
      city: { type: 'string', description: hidden, default: hidden, enum: [hidden] },
      days: { type: 'integer', description: hidden, minimum: 1, maximum: 7 },
      password: { type: 'string' },
      endpoint: { type: 'string' },
      token: { type: 'string' },
      secret: { type: 'string' },
      privateKey: { type: 'string' },
      authorization: { type: 'string' },
      hostName: { type: 'string' },
      apiKey: { type: 'string' },
      note: { type: 'string', writeOnly: true },
      id: { type: 'string', format: 'password' },
      ['unsafe input']: { type: 'string' },
      unexpected: { type: 'data' }
    }
  }
  const hints = inputHints(input)
  assert.deepEqual(hints, [
    { name: 'city', type: 'string', required: true },
    { name: 'days', type: 'integer', required: false }
  ])
  const json = promptText('weather.lookup', hints, true)
  assert.ok(!json.includes(hidden))
  assert.match(json, /\[aibo\]\{"tool":"tools","text":"weather.lookup \{\}"\}/)
  assert.doesNotMatch(promptText('weather.lookup', hints, false), /\[aibo\]/)
  assert.match(json, /\n질문\n$/)
  const f = await fixture(),
    c = new Connectors(':memory:')
  try {
    const s = await open(c, f),
      tool = s.tools[0]
    const route = { tab: tool.id, toolName: tool.name, task: JSON.stringify({ city: '인천' }) }
    assert.equal(proposedInput(route, tool), route.task)
    for (const changed of [
      { tab: s.tools[1].id },
      { toolName: 'wrong' },
      { toolName: undefined },
      { tab: undefined },
      { task: '["인천"]' },
      { task: 'not json' },
      { task: '{"city":"a\u202ez"}' },
      { task: ' '.repeat(2000) + '{}' }
    ])
      assert.equal(proposedInput({ ...route, ...changed }, tool), undefined)
    const off = await request(c, 'grant', { ...ref(s), tool: tool.id, enabled: false })
    assert.equal(proposedInput(route, off.tools[0]), undefined)
    const again = await grant(c, off)
    assert.notEqual(again.tools[0].id, tool.id)
    assert.equal(proposedInput(route, again.tools[0]), undefined)
    assert.deepEqual(
      f.calls.map((x) => x.method),
      ['server/discover', 'tools/list', 'tools/list']
    )
  } finally {
    c.close()
    await f.stop()
  }
})

test('the parser rejects duplicate escaped keys but accepts quoted delimiters and sibling objects', () => {
  assert.throws(() => argumentObject('{"city":"서울","\\u0063ity":"인천"}'), /중복/)
  assert.throws(() => argumentObject('{"items":[{"name":"가", "name":"나"}]}'), /중복/)
  const payload = {
    message: '"a": "b", {}',
    names: [{ name: '김월' }, { name: '나해' }],
    sub: { names: ['\\', '""'] }
  }
  assert.deepEqual(argumentObject(JSON.stringify(payload)), payload)
})

test('empty discovery rejection tries the legacy handshake, modern version errors do not', async () => {
  const f = await fixture(),
    c = new Connectors(':memory:')
  try {
    const saved = await request(c, 'save', f.settings)
    f.mode.legacy = true
    f.mode.noVersion = true
    await assert.rejects(read(c, saved), /버전/)
    assert.equal(f.calls.length, 1)
    f.mode.empty = true
    const next = await read(c, saved)
    assert.equal(next.version, '2025-11-25')
    assert.deepEqual(
      f.calls.slice(1, 4).map((x) => x.method),
      ['server/discover', 'initialize', 'notifications/initialized']
    )
    f.mode.secret = true
    await assert.rejects(run(c, await prepare(c, await grant(c, next))), /인증 정보/)
  } finally {
    c.close()
    await f.stop()
  }
})

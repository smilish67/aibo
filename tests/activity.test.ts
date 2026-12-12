import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { request, RequestOptions } from 'node:http'
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Activity } from '../src/main/activity'
import { Planetarium, planetReader, type ReadPlanet } from '../src/main/activity/planetarium'
import {
  activityOps,
  describeActivity,
  isActivityOp,
  elapsedLabel,
  type ActivityPage,
  type ActivityInput,
  type ActivityDetail,
  type ActivitySettingsInfo,
  type PlanetList,
  type ActivityHit,
  type PlanetPage
} from '../src/shared/activity'

const base = (extra: Partial<ActivityInput> = {}): ActivityInput => ({
  op: 'chat:reply',
  owner: 'a',
  at: Date.now(),
  duration: 2480,
  outcome: 'done',
  chatId: 'one',
  ...extra
})
const list = (a: Activity, data: unknown = {}) =>
  a.invoke('activity:list', data) as Promise<ActivityPage>
const get = (a: Activity, id: string, hidden = false) =>
  a.invoke('activity:get', { id, hidden }) as Promise<ActivityDetail>
const summary = (a: Activity) => a.invoke('activity:summary', {}) as Promise<ActivityHit[]>
const search = (a: Activity, query: string) =>
  a.invoke('activity:search', { query, limit: 12 }) as Promise<ActivityHit[]>
const preferences = (a: Activity) =>
  a.invoke('activity:settings', {}) as Promise<ActivitySettingsInfo>
async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('fixed action labels exclude drafts, login, untrusted IPC or extra arguments even on disk', async (t) => {
  const folder = await temporary(t)
  const a = new Activity(folder)
  t.after(() => a.close())
  for (const op of [
    '__proto__',
    'constructor',
    'chat:draft',
    'activity:record',
    'app:state',
    'voice:read',
    'provider:save',
    'hearing:transcribe',
    'files:list',
    'settings:save'
  ]) {
    assert.equal(isActivityOp(op), false)
    a.record(base({ op }))
  }
  await assert.rejects(a.invoke('activity:record', base()), /확인/)
  const marker = 'SYNTHETIC-PRIVATE-BODY'
  const data = { ...base(), body: marker, brief: marker, apiKey: marker }
  a.record(data)
  a.record(base({ op: 'chat:reply', owner: 'not an id' }))
  a.record(base({ duration: -3 }))
  a.record(base({ at: Infinity }))
  const p = await list(a)
  assert.equal(p.entries.length, 1)
  assert.equal(describeActivity(p.entries[0].op).title, '답변 작성')
  assert(!JSON.stringify(await get(a, p.entries[0].id)).includes(marker))
  assert.equal((await search(a, marker)).length, 0)
  a.close()
  assert.deepEqual(await readdir(join(folder, 'activity')), ['history.sqlite'])
  assert.equal((await readFile(join(folder, 'activity/history.sqlite'))).includes(marker), false)
  const b = new Activity(folder)
  t.after(() => b.close())
  assert.equal((await list(b)).entries[0].id, p.entries[0].id)
  assert.equal((await preferences(b)).prefs.days, 30)
  assert.equal(elapsedLabel(2_420), '2.4초')
  assert.equal(elapsedLabel(61_700), '1분 1초')
  assert.equal(elapsedLabel(3600_000), '1시간')
})

test('cursor pages remain stable on identical timestamps, and filters and summary stay local', async (t) => {
  const a = new Activity(':memory:')
  t.after(() => a.close())
  const at = Date.now() - 3600_000
  for (const [index, op] of activityOps.entries()) {
    a.record(base({ op, owner: index % 2 ? 'b' : 'a', outcome: index % 3 ? 'done' : 'error', at }))
  }
  const first = await list(a, { limit: 9 })
  assert.equal(first.total, activityOps.length)
  assert.equal(first.entries.length, 9)
  a.record(base())
  const rest = await list(a, { cursor: first.next, limit: 100 })
  const ids = new Set([...first.entries, ...rest.entries].map((e) => e.id))
  assert.equal(ids.size, activityOps.length)
  assert.equal(rest.next, undefined)
  assert.equal((await list(a, { from: at + 1 })).entries.length, 1)
  assert.equal((await list(a, { until: at })).entries.length, 0)
  assert(
    (await list(a, { group: 'tasks', owner: 'a' })).entries.every(
      (e) => e.owner === 'a' && (e.op.startsWith('tasks:') || e.op === 'sekai:apply')
    )
  )
  assert((await list(a, { outcome: 'error' })).entries.every((e) => e.outcome === 'error'))
  const hits = await search(a, '협업 오류')
  assert(hits.length > 0)
  assert(hits.every((h) => h.excerpt.includes('오류') && h.excerpt.includes('협업')))
  assert.equal((await search(a, "' OR 1=1")).length, 0)
  assert.equal((await summary(a)).length, 5)
  assert.deepEqual(Object.keys((await summary(a))[0]).sort(), ['excerpt', 'id', 'title'])
  await assert.rejects(list(a, { cursor: '??' }))
  await assert.rejects(list(a, { group: 'other' }))
})

test('hidden activity cannot surface through linked items, search, summary or an old deep link', async (t) => {
  const a = new Activity(':memory:')
  t.after(() => a.close())
  a.record(base({ op: 'chat:send' }))
  a.record(base({ op: 'chat:reply' }))
  a.record(base({ op: 'chat:reply', owner: 'b' }))
  const [other, reply, sent] = (await list(a)).entries
  assert.deepEqual(
    (await get(a, sent.id)).related.map((r) => r.id),
    [reply.id]
  )
  assert.equal((await get(a, other.id)).related.length, 0)
  await a.invoke('activity:hide', { id: reply.id, hidden: true })
  assert.equal((await get(a, sent.id)).related.length, 0)
  assert.equal((await get(a, reply.id, true)).related.length, 0)
  await assert.rejects(get(a, reply.id), /변경/)
  assert.equal((await list(a, { hidden: true })).entries[0].id, reply.id)
  assert(!(await summary(a)).some((r) => r.id === reply.id))
  assert(!(await search(a, '답변')).some((r) => r.id === reply.id))
  await a.invoke('activity:hide', { id: reply.id, hidden: false })
  assert.equal((await get(a, sent.id)).related[0].id, reply.id)
  await assert.rejects(a.invoke('activity:delete', { id: reply.id }))
  await a.invoke('activity:delete', { id: reply.id, approved: true })
  assert.equal((await list(a)).count, 2)
  await a.invoke('activity:hide', { id: sent.id, hidden: true })
  await assert.rejects(a.invoke('activity:clear', { scope: 'all', approved: false }))
  await a.invoke('activity:clear', { scope: 'hidden', approved: true })
  assert.equal((await list(a)).count, 1)
  await a.invoke('activity:clear', { scope: 'all', approved: true })
  assert.equal((await list(a)).count, 0)
})

test('expiry, exclusions, pausing and summary opt-out survive restart and do not change the source', async (t) => {
  const root = await temporary(t)
  const source = join(root, 'original')
  await writeFile(source, 'unchanged')
  const a = new Activity(root)
  t.after(() => a.close())
  a.record(base({ at: Date.now() - 8 * 86400000 }))
  a.record(base({ op: 'tasks:save', taskId: 't' }))
  a.record(base({ op: 'knowledge:createBrief', noteId: 'n' }))
  const prefs = { enabled: true, days: 7, excluded: ['team'], searchable: false }
  await assert.rejects(a.invoke('activity:save', { prefs }))
  await a.invoke('activity:save', { prefs, approved: true })
  a.record(base({ op: 'team:start', jobId: 'j' }))
  assert.equal((await list(a)).count, 2)
  assert.equal((await summary(a)).length, 0)
  assert.equal((await search(a, '저장')).length, 0)
  a.close()
  const b = new Activity(root)
  t.after(() => b.close())
  assert.deepEqual((await preferences(b)).prefs, prefs)
  await b.invoke('activity:save', { prefs: { ...prefs, enabled: false }, approved: true })
  b.record(base())
  assert.equal((await list(b)).count, 2)
  await b.invoke('activity:clear', { scope: 'all', approved: true })
  assert.equal(await readFile(source, 'utf8'), 'unchanged')
})

test('local failures never block the caller and invalid storage is not overwritten', async (t) => {
  const root = await temporary(t)
  await writeFile(join(root, 'activity'), 'fixture')
  const a = new Activity(root)
  t.after(() => a.close())
  assert.doesNotThrow(() => a.record(base()))
  assert((await preferences(a)).warning)
  assert.deepEqual(await summary(a), [])
  await assert.rejects(list(a), /활동 기록/)
  assert.equal(await readFile(join(root, 'activity'), 'utf8'), 'fixture')
})

const overview = {
  sessions: [
    {
      sid: 'Codex/original-id',
      agent: 'Codex',
      last: '2026-02-01T03:18:11Z',
      first: '2026-02-01T03:14:11Z',
      n: 18,
      tools: 7,
      title: '가상 세션 제목',
      project: 'private',
      tokens: 998312
    },
    {
      sid: 'Claude/other',
      agent: 'Claude',
      stamp: '2026-01-22T01:23:45Z',
      title: 'Bearer synthetic-private'
    },
    { sid: 'wrong', agent: 'Codex', stamp: '2026-01-15T03:01:20Z' }
  ],
  ranked: [{ title: 'private body' }]
}
const ask = () => ({ port: 18768, connection: randomUUID(), titles: false, approved: true })
test('Planetarium loads only after a deliberate connection and returns bounded, ephemeral metadata', async (t) => {
  const calls: string[] = []
  const reader: ReadPlanet = async (port, path) => {
    assert.equal(port, 18768)
    calls.push(path)
    if (path === '/api/overview') return overview
    return {
      first: path.includes('before') ? 1 : 15,
      events: [
        { kind: 'request', key: 'private-key', at: '2026-02-01T03:01:00Z', detail: 'private body' },
        {
          kind: 'tool',
          key: 'another',
          at: '2026-02-01T03:01:01Z',
          label: 'exec_command',
          status: 'failed',
          input: 'private args',
          web: 'private query'
        },
        { kind: 'thinking', key: 'skip', at: '2026-02-01T03:01:03Z', detail: 'private thought' }
      ]
    }
  }
  const a = new Activity(':memory:', new Planetarium(reader))
  t.after(() => a.close())
  const input = ask()
  for (const patch of [
    { approved: false },
    { port: -1 },
    { port: 70000 },
    { port: '18768' },
    { endpoint: 'http://other' }
  ]) {
    await assert.rejects(a.invoke('activity:planet-open', { ...input, ...patch }))
  }
  assert.equal(calls.length, 0)
  const source = (await a.invoke('activity:planet-open', input)) as PlanetList
  assert.equal(source.sessions.length, 2)
  assert.equal(source.sessions[0].tools, 7)
  assert(!/private|original-id|998312|가상 세션/.test(JSON.stringify(source)))
  assert.deepEqual(await summary(a), [])
  const req = { connection: source.connection, id: source.sessions[0].id, before: false }
  await assert.rejects(a.invoke('activity:planet-page', { ...req, id: randomUUID() }))
  await assert.rejects(a.invoke('activity:planet-page', { ...req, before: true }))
  assert.equal(calls.length, 1)
  const page = (await a.invoke('activity:planet-page', req)) as PlanetPage
  assert.equal(page.events.length, 2)
  assert(page.events[0].failed)
  assert.equal(page.events[0].action, '실행 도구')
  assert(!/private|original-id/.test(JSON.stringify(page)))
  assert.equal(page.more, true)
  assert(calls[1].startsWith('/api/session?sid=Codex%2Foriginal-id&trail=latest'))
  assert.equal(
    ((await a.invoke('activity:planet-page', { ...req, before: true })) as PlanetPage).more,
    false
  )
  assert(calls[2].includes('trail=before'))
  const titled = (await a.invoke('activity:planet-open', { ...ask(), titles: true })) as PlanetList
  assert.equal(titled.sessions[0].title, '가상 세션 제목')
  assert.equal(titled.sessions[1].title, undefined)
  await assert.rejects(a.invoke('activity:planet-page', req))
  await a.invoke('activity:planet-close', { connection: titled.connection })
  await assert.rejects(
    a.invoke('activity:planet-page', {
      ...req,
      connection: titled.connection,
      id: titled.sessions[0].id
    })
  )
  assert.equal((await list(a)).total, 0)
})

test('a disconnected reader discards late results and never exposes backend text', async () => {
  const input = ask()
  let release!: (value: unknown) => void
  let signal!: AbortSignal
  const planet = new Planetarium((_, __, stop) => {
    signal = stop
    return new Promise((resolve) => (release = resolve))
  })
  const pending = planet.invoke('activity:planet-open', input)
  await planet.invoke('activity:planet-close', { connection: input.connection })
  assert(signal.aborted)
  release(overview)
  await assert.rejects(pending, /연결/)
  const failed = new Planetarium(async () => {
    throw Error('private fixture failure')
  })
  await assert.rejects(
    failed.invoke('activity:planet-open', ask()),
    (error) => error instanceof Error && !error.message.includes('private')
  )
})

test('Planetarium GET only speaks to loopback, refuses redirects, oversized and partial replies without any socket', async () => {
  const requests: RequestOptions[] = []
  let status = 200
  let mime = 'application/json; charset=UTF-8'
  let mode = 'ok'
  const fake = (opts: RequestOptions, receive: (res: EventEmitter) => void) => {
    requests.push(opts)
    return Object.assign(new EventEmitter(), {
      end() {
        const res = Object.assign(new EventEmitter(), {
          statusCode: status,
          headers: {
            'content-type': mime,
            'content-length': mode === 'oversize' ? '13000000' : undefined,
            location: 'https://never.invalid'
          },
          destroy() {
            res.emit('aborted')
          }
        })
        receive(res)
        if (mode === 'truncated') res.emit('aborted')
        if (mode === 'too many chunks') {
          const part = Buffer.alloc(1024 * 1024)
          for (let i = 0; i < 13; i++) res.emit('data', part)
        }
        res.emit('data', Buffer.from(mode === 'malformed' ? '{' : '{"sessions":[]}'))
        res.emit('end')
      }
    })
  }
  const read = planetReader(fake as unknown as typeof request)
  const signal = new AbortController().signal
  const ask = () => read(18768, '/api/overview', signal)
  assert.deepEqual(await ask(), { sessions: [] })
  assert.deepEqual(requests[0], {
    hostname: '127.0.0.1',
    port: 18768,
    path: '/api/overview',
    method: 'GET',
    agent: false,
    signal,
    headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', Connection: 'close' }
  })
  status = 307
  await assert.rejects(ask(), /연결/)
  assert.equal(requests.length, 2)
  status = 200
  mime = 'application/jsonp'
  await assert.rejects(ask(), /연결/)
  mime = 'application/json'
  for (mode of ['oversize', 'too many chunks', 'truncated', 'malformed'])
    await assert.rejects(ask(), /연결/)
})

test('releasing a lost desktop window aborts remote reads and keeps local activity available', async (t) => {
  let stopped: AbortSignal | undefined
  const activity = new Activity(
    ':memory:',
    new Planetarium((_, __, signal) => {
      stopped = signal
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(Error('fixture')))
      )
    })
  )
  t.after(() => activity.close())
  const pending = activity.invoke('activity:planet-open', ask())
  activity.release()
  assert(stopped?.aborted)
  await assert.rejects(pending, /연결/)
  activity.record(base())
  assert.equal((await summary(activity)).length, 1)
})

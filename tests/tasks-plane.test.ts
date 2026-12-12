import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Tasks } from '../src/main/tasks'
import { apiOrigin, type PlaneTransport } from '../src/main/tasks/plane-http'
import type {
  PlaneCatalog,
  PlaneInfo,
  PlaneView,
  PlanePreview,
  PlaneResult
} from '../src/shared/tasks'
import { config, fakeKey, fakePlane, memoryOnlyVault } from './tasks-fixture'

const call = <T>(t: Tasks, op: string, data: unknown = {}) =>
  t.invoke('tasks:plane' + op, data) as Promise<T>
const load = async (t: Tasks, options = {}) => {
  const info = await call<PlaneInfo>(t, 'Save', { ...config, ...options })
  const catalog = await call<PlaneCatalog>(t, 'Projects', { config: info.config!.id })
  const view = await call<PlaneView>(t, 'Read', {
    catalog: catalog.token,
    project: catalog.projects[0].id
  })
  return { info, catalog, view }
}
const proposal = (t: Tasks, v: PlaneView, create = false) =>
  call<PlanePreview>(t, 'Preview', {
    token: v.token,
    id: create ? undefined : v.items[0].id,
    values: {
      title: create ? '새 안내판' : v.items[0].title,
      priority: 'high',
      state: v.states[1].id
    }
  })
const commit = (t: Tasks, p: PlanePreview) =>
  call<PlaneResult>(t, 'Commit', { token: p.token, approved: true })

for (const api of ['v2', 'v1'] as const)
  test(
    'Plane ' + api + ' uses the exact reviewed fields once and verifies the remote record',
    async () => {
      const fixture = fakePlane(api)
      const t = new Tasks(':memory:', fixture)
      const field = api === 'v1' ? 'state' : 'state_id'
      try {
        const { view, info, catalog } = await load(t, { api })
        assert.equal(fixture.calls.length, 3)
        assert.equal(JSON.stringify([view, info, catalog]).includes(fakeKey), false)
        assert.equal(
          fixture.calls[0].url,
          'https://project.invalid/api/' +
            api +
            '/workspaces/example/projects/?per_page=100' +
            (api === 'v2' ? '&paginate=cursor' : '')
        )
        assert.equal((await t.invoke('tasks:search', { query: '전시', limit: 4 })).length, 0)
        const preview = await proposal(t, view)
        assert.equal(fixture.calls.length, 3)
        assert.deepEqual(preview.fields, ['due', 'state'])
        assert.equal(preview.method, 'PATCH')
        assert.equal(
          preview.url,
          'https://project.invalid/api/' +
            api +
            '/workspaces/example/projects/' +
            fixture.project.id +
            '/work-items/' +
            fixture.item.id +
            '/'
        )
        await assert.rejects(call(t, 'Commit', { token: preview.token, approved: false }), /승인/)
        await assert.rejects(
          call(t, 'Commit', { token: preview.token, approved: true, values: { title: '덮어쓰기' } })
        )
        assert.equal(fixture.writes().length, 0)
        preview.after.title = 'changed outside of the process'
        const result = await commit(t, preview)
        assert.equal(result.item.state, view.states[1].id)
        assert.equal(result.item.title, view.items[0].title)
        assert.equal(result.item.due, undefined)
        const [patch] = fixture.writes()
        assert.equal(patch.url, preview.url)
        assert.equal(patch.match, '"original"')
        assert.deepEqual(patch.payload, { target_date: null, [field]: view.states[1].id })
        assert.equal(fixture.calls.at(-1)?.method, 'GET')
        await assert.rejects(commit(t, preview), /다시 읽어/)
        await assert.rejects(proposal(t, view), /다시 읽어/)
        const next = await proposal(t, result.view, true)
        assert.equal(next.method, 'POST')
        const created = await commit(t, next)
        assert.equal(created.item.title, '새 안내판')
        assert.equal(created.view.items.length, 2)
        assert.deepEqual(fixture.writes()[1].payload, {
          name: '새 안내판',
          priority: 'high',
          [field]: view.states[1].id
        })
        assert.equal(fixture.writes().length, 2)
        assert.equal((await t.invoke('tasks:listBrief')).length, 0)
      } finally {
        t.close()
      }
    }
  )

test('permission boundaries, revocation, no silent lookup and no implicit key transfer', async () => {
  const f = fakePlane()
  const t = new Tasks(':memory:', f)
  try {
    const cfg = await call<PlaneInfo>(t, 'Save', {
      ...config,
      allowCreate: false,
      allowEdit: false
    })
    assert.ok(cfg.ready)
    await call(t, 'Info')
    await t.invoke('tasks:summary')
    await t.invoke('tasks:get')
    assert.equal(f.calls.length, 0)
    const catalog = await call<PlaneCatalog>(t, 'Projects', { config: cfg.config!.id })
    await assert.rejects(call(t, 'Read', { catalog: catalog.token, project: randomUUID() }))
    const view = await call<PlaneView>(t, 'Read', { catalog: catalog.token, project: f.project.id })
    await assert.rejects(proposal(t, view), /권한/)
    await assert.rejects(proposal(t, view, true), /권한/)
    await assert.rejects(
      call(t, 'Save', {
        ...config,
        id: cfg.config!.id,
        key: undefined,
        origin: 'https://other.invalid'
      }),
      /키/
    )
    const updated = await call<PlaneInfo>(t, 'Save', {
      ...config,
      id: cfg.config!.id,
      key: undefined
    })
    await assert.rejects(proposal(t, view), /다시 읽어/)
    await assert.rejects(call(t, 'Projects', { config: cfg.config!.id }), /다시 읽어/)
    const cleared = await call<PlaneInfo>(t, 'Forget', { id: updated.config!.id })
    assert.equal(cleared.ready, false)
    assert.equal(f.calls.length, 3)
    assert.ok(!f.writes().length)
  } finally {
    t.close()
  }
})

test('stale timestamps, renamed states, changed project, approval expiry, cancellation and verification errors never retry', async () => {
  for (const kind of [
    'version',
    'state',
    'project',
    'expired',
    'cancel',
    'mismatch',
    'timeout',
    'denied'
  ] as const) {
    const f = fakePlane()
    let now = 1000
    let attempted = 0
    const transport: PlaneTransport = async (call) => {
      if (call.method !== 'GET') {
        attempted++
        if (kind === 'timeout') throw Error(fakeKey)
        if (kind === 'mismatch') return { body: { id: f.item.id } }
        if (kind === 'denied') throw Error('secret failure')
      }
      return f.transport(call)
    }
    const t = new Tasks(':memory:', { transport, now: () => now })
    try {
      const { view } = await load(t)
      const draft = await proposal(t, view)
      if (kind === 'version') f.item.updated_at = '2026-12-12T09:56:00Z'
      if (kind === 'state') f.states[1].name = '다른 상태'
      if (kind === 'project') f.project.name = '다른 프로젝트'
      if (kind === 'expired') now = draft.expires
      if (kind === 'cancel') await call(t, 'Discard', { token: draft.token })
      const sent = ['mismatch', 'timeout', 'denied'].includes(kind)
      await assert.rejects(commit(t, draft), sent ? /다시 보내지/ : /수정|시간|다시 읽어/)
      await assert.rejects(commit(t, draft))
      assert.equal(attempted, sent ? 1 : 0, kind)
    } finally {
      t.close()
    }
  }
})

test('cursor pagination uses fixed host, validates state references and rejects repeated cursors', async () => {
  const f = fakePlane()
  let page = 0
  const t = new Tasks(':memory:', {
    transport: async (call) => {
      const result = await f.transport(call)
      if (call.url.includes('/work-items/')) {
        page++
        return {
          body: {
            data: [{ ...f.item, id: randomUUID() }],
            has_more: true,
            next_cursor: 'https://other.invalid/?secret=1'
          }
        }
      }
      return result
    }
  })
  try {
    const { view, catalog } = await load(t)
    assert.equal(view.more, true)
    await assert.rejects(
      call(t, 'Preview', {
        token: view.token,
        values: { title: '잘못된 상태', state: randomUUID(), priority: 'none' }
      })
    )
    await assert.rejects(
      call(t, 'Read', { catalog: catalog.token, project: f.project.id, more: view.token }),
      /응답이/
    )
    assert.equal(page, 2)
    const url = new URL(f.calls.at(-1)!.url)
    assert.equal(url.host, 'project.invalid')
    assert.equal(url.searchParams.get('cursor'), 'https://other.invalid/?secret=1')
  } finally {
    t.close()
  }
})

test('keys remain out of SQLite, persist only via a protected vault, and are bound to the chosen destination', async () => {
  const root = mkdtempSync(join(tmpdir(), 'aibo-tasks-vault-'))
  let protectedPayload = ''
  const vault = {
    async available() {
      return true
    },
    async encrypt(s: string) {
      protectedPayload = s
      return Buffer.from('fixture blob')
    },
    async decrypt() {
      return protectedPayload
    }
  }
  const fixture = fakePlane()
  try {
    const first = new Tasks(root, { vault: memoryOnlyVault })
    await assert.rejects(call(first, 'Save', { ...config, remember: true }), /저장소/)
    const setup = await call<PlaneInfo>(first, 'Save', config)
    assert.ok(setup.ready)
    first.close()
    const second = new Tasks(root, { vault, transport: fixture.transport })
    assert.equal((await call<PlaneInfo>(second, 'Info')).ready, false)
    const saved = await call<PlaneInfo>(second, 'Save', {
      ...config,
      id: setup.config!.id,
      remember: true
    })
    assert.equal(saved.remembered, true)
    second.close()
    for (const path of readdirSync(root))
      assert.equal(readFileSync(join(root, path)).includes(fakeKey), false)
    const third = new Tasks(root, { vault, transport: fixture.transport })
    await call(third, 'Projects', { config: saved.config!.id })
    third.close()
    const disk = new DatabaseSync(join(root, 'tasks.sqlite'))
    disk.exec("UPDATE prefs SET v=replace(v,'project.invalid','other.invalid') WHERE k='plane'")
    disk.close()
    const altered = new Tasks(root, { vault, transport: fixture.transport })
    try {
      await assert.rejects(call(altered, 'Projects', { config: saved.config!.id }), /저장소/)
    } finally {
      altered.close()
    }
    assert.equal(fixture.calls.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('production transport only calls loopback fixtures and refuses redirects, credentials in responses and unverified actions', async () => {
  for (const address of [
    'http://project.invalid',
    'http://127.0.0.1.other.invalid',
    'http://127.1',
    'http://0.0.0.0',
    'https://demo@project.invalid',
    'https://project.invalid/api',
    'https://project.invalid?token',
    'http://[::2]',
    'https://project.invalid#x',
    'https://project.invalid/path/..'
  ])
    assert.throws(() => apiOrigin(address))
  assert.equal(apiOrigin('http://[::1]:3000'), 'http://[::1]:3000')
  const urls: string[] = []
  const headers: string[] = []
  let mode = 'ok'
  const fixture = fakePlane()
  const server = createServer((req, res) => {
    urls.push(req.url!)
    headers.push(String(req.headers['x-api-key']))
    res.setHeader('Content-Type', 'application/json')
    if (mode === 'redirect') res.writeHead(302, { Location: '/forbidden/' })
    if (mode === 'denied') res.writeHead(403)
    if (mode === 'later') res.writeHead(429, { 'Retry-After': '9' })
    res.end(
      JSON.stringify({
        data: [{ ...fixture.project, name: mode === 'leak' ? fakeKey : '합성' }],
        next_cursor: null,
        has_more: false
      })
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const t = new Tasks(':memory:', { vault: memoryOnlyVault })
  try {
    const info = await call<PlaneInfo>(t, 'Save', {
      ...config,
      origin: 'http://localhost:' + address.port
    })
    const projects = () => call<PlaneCatalog>(t, 'Projects', { config: info.config!.id })
    assert.equal((await projects()).projects[0].name, '합성')
    mode = 'denied'
    await assert.rejects(projects(), /권한/)
    mode = 'later'
    await assert.rejects(projects(), /9초/)
    mode = 'redirect'
    await assert.rejects(projects(), /이동/)
    mode = 'leak'
    await assert.rejects(projects(), /응답이/)
    assert.equal(urls.length, 5)
    assert.ok(
      urls.every((x) => x === '/api/v2/workspaces/example/projects/?per_page=100&paginate=cursor')
    )
    assert.ok(headers.every((x) => x === fakeKey))
  } finally {
    t.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

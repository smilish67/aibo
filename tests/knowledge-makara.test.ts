import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, link, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Knowledge } from '../src/main/knowledge'
import { loadCredential } from '../src/main/knowledge/transport'
import type {
  ConnectedWiki,
  WikiDocument,
  WikiList,
  WikiReview,
  WikiSource
} from '../src/shared/knowledge'
import { fixture } from './knowledge-fixture'

async function open(f: Awaited<ReturnType<typeof fixture>>, allowEdit = true) {
  const connected = await f.call<ConnectedWiki>('connect', { approved: true })
  const status = await f.call<ConnectedWiki>('permissions', {
    sessionId: connected.sessionId,
    scope: f.type,
    allowEdit,
    approved: true
  })
  const sessionId = status.sessionId
  const ref = { sessionId, key: f.doc.key, version: f.doc.version }
  const proposal = {
    ...ref,
    body: '# 합성 결정\n발표 시각은 오전입니다.',
    reason: '표현을 다듬었어요.'
  }
  const prepare = () => f.call<WikiReview>('prepareWiki', proposal)
  const publish = (reviewId: string) =>
    f.call<WikiDocument>('publishWiki', { sessionId, reviewId, approved: true })
  return { sessionId, ref, proposal, prepare, publish }
}

test('a desktop-only credential can open one permitted scope, private responses never enter local notes', async (t) => {
  const f = await fixture(t)
  const { call, calls, type, doc, state, file, token, disk, sourceId } = f
  assert.deepEqual(await call('status'), { connected: false })
  assert.deepEqual(await call('summary'), [])
  assert.equal(calls.length, 0)
  await assert.rejects(call('connect', { token, approved: true }))
  await assert.rejects(call('connect', { path: file, approved: true }))
  await assert.rejects(call('connect', { port: 18765, approved: true }))
  await assert.rejects(call('connect', { approved: false }))
  assert.equal(calls.length, 0)
  state.selection = null
  assert.deepEqual(await call('connect', { approved: true }), { connected: false })
  state.selection = file
  const connected = await call<ConnectedWiki>('connect', { approved: true })
  assert.equal(connected.scope, '')
  assert.equal(connected.allowEdit, false)
  assert.ok(!JSON.stringify(connected).includes(token) && !JSON.stringify(connected).includes(file))
  await assert.rejects(call('wikiSearch', { sessionId: connected.sessionId, query: '' }), /범위/)
  await assert.rejects(
    call('permissions', {
      sessionId: connected.sessionId,
      scope: 'projects/not-permitted',
      allowEdit: true,
      approved: true
    }),
    /허용/
  )
  const { sessionId } = await call<ConnectedWiki>('permissions', {
    sessionId: connected.sessionId,
    scope: type,
    allowEdit: false,
    approved: true
  })
  await assert.rejects(call('wikiRead', { sessionId: connected.sessionId, key: doc.key }), /변경/)
  await assert.rejects(call('wikiRead', { sessionId, key: '../other' }))
  await assert.rejects(call('wikiSearch', { sessionId, query: '', scope: 'me' }))
  const list = await call<WikiList>('wikiSearch', { sessionId, query: '발표' })
  assert.equal(list.items[0].truncated, true)
  assert.equal(list.items[0].title, '합성 결정')
  assert.equal(list.items[0].stale, true)
  assert.deepEqual(calls.at(-1)?.data.scopes, [type])
  const read = await call<WikiDocument>('wikiRead', { sessionId, key: doc.key })
  const ref = { sessionId, key: read.key, version: read.version }
  assert.equal(read.body, doc.body)
  await assert.rejects(call('prepareWiki', { ...ref, body: '내용', reason: '교정' }), /수정을 허용/)
  await assert.rejects(call('wikiSource', { ...ref, id: randomUUID() }), /등록된 출처/)
  assert.equal(state.sourceCount, 0)
  const evidence = await call<WikiSource>('wikiSource', { ...ref, id: sourceId })
  assert.equal(evidence.text, '합성 출처 본문')
  assert.equal(state.authenticated, true)
  assert.deepEqual(await call('search', { query: '발표' }), [])
  const db = await disk()
  for (const value of [token, file, doc.body, evidence.text])
    assert.equal(db.includes(value), false)
  assert.deepEqual(await call('disconnect', { sessionId }), { connected: false })
  await assert.rejects(call('wikiRead', { sessionId, key: doc.key }), /변경/)
  assert.ok(
    calls.every((item) => ['status', 'search', 'read', 'inspect-source'].includes(item.name))
  )
})

test('an explicitly reviewed edit uses immutable source ids, date, kind and revision then verifies the canonical reread', async (t) => {
  const f = await fixture(t)
  const { prepare, publish, proposal, sessionId } = await open(f)
  await assert.rejects(f.call('prepareWiki', { ...proposal, sources: [randomUUID()] }))
  const change = await prepare()
  assert.equal(f.calls.filter((row) => row.name === 'propose').length, 0)
  assert.equal(change.before.body, f.doc.body)
  await assert.rejects(
    f.call('publishWiki', { sessionId, reviewId: change.reviewId, approved: false })
  )
  await assert.rejects(
    f.call('publishWiki', {
      sessionId,
      reviewId: change.reviewId,
      approved: true,
      body: '바꿔치기'
    })
  )
  await assert.rejects(publish(randomUUID()))
  change.before.sources = []
  change.after = '다른 본문'
  const result = await publish(change.reviewId)
  assert.equal(result.body, proposal.body)
  assert.equal(result.confirmation, 'observed')
  assert.notEqual(result.version, proposal.version)
  assert.deepEqual(result.sources, [f.sourceId])
  assert.deepEqual(f.calls.at(-2), {
    name: 'propose',
    data: {
      scope: f.type,
      key: f.doc.key,
      body: proposal.body,
      kind: 'decision',
      confirmation: 'observed',
      sources: [f.sourceId],
      base_version: proposal.version,
      reason: proposal.reason,
      request_id: change.reviewId,
      occurred_at: f.doc.metadata.occurred_at,
      uttered_at: null
    }
  })
  assert.equal(f.calls.at(-1)?.name, 'read')
  await assert.rejects(publish(change.reviewId), /만료/)
  assert.equal(f.calls.filter((row) => row.name === 'propose').length, 1)
})

test('edits and source viewing reject corrected, cross-scope and truncated data, changed version or withdrawn permission', async (t) => {
  const f = await fixture(t)
  const { prepare, publish, sessionId, ref } = await open(f)
  f.state.foreign = true
  await assert.rejects(f.call('wikiSearch', { sessionId, query: '' }), /범위/)
  await assert.rejects(prepare(), /범위/)
  f.state.foreign = false
  f.state.truncated = true
  await assert.rejects(prepare(), /본문 전체/)
  f.state.truncated = false
  f.doc.corrections = [{ source_id: f.sourceId }]
  await assert.rejects(prepare(), /정정/)
  f.doc.corrections = []
  f.state.correction = true
  await assert.rejects(f.call('wikiSource', { ...ref, id: f.sourceId }), /정정/)
  f.state.correction = false
  const first = await prepare()
  f.doc.version = 'a'.repeat(64)
  await assert.rejects(publish(first.reviewId), /다른 곳/)
  f.doc.version = ref.version
  const second = await prepare()
  f.state.scopes = []
  await assert.rejects(publish(second.reviewId), /범위/)
  assert.deepEqual(await f.call('status'), { connected: false })
  assert.equal(f.calls.filter((row) => row.name === 'propose').length, 0)
})

test('409 and unverified queue replies cannot trigger automatic mutation retries or success', async (t) => {
  const f = await fixture(t)
  const { prepare, publish } = await open(f)
  const first = await prepare()
  f.state.changed = true
  await assert.rejects(publish(first.reviewId), /다른 곳/)
  await assert.rejects(publish(first.reviewId), /만료/)
  f.state.changed = false
  const second = await prepare()
  f.state.queued = true
  await assert.rejects(publish(second.reviewId), /확인할 수 없어요/)
  await assert.rejects(publish(second.reviewId), /만료/)
  assert.equal(f.calls.filter((row) => row.name === 'propose').length, 2)
})

test('the connector refuses owner tokens, redirects, leaked credentials, private errors and hangs', async (t) => {
  const f = await fixture(t)
  const connect = () => f.call('connect', { approved: true })
  f.state.identity = 'owner'
  await assert.rejects(connect(), /소유자/)
  f.state.identity = 'limited-agent'
  f.state.redirect = 'status'
  await assert.rejects(connect())
  assert.ok(!f.calls.some((item) => item.name === 'unapproved'))
  f.state.redirect = ''
  f.state.denied = 'status'
  await assert.rejects(
    connect(),
    (error) =>
      String(error).includes('권한') &&
      !String(error).includes(f.file) &&
      !String(error).includes(f.token)
  )
  f.state.denied = ''
  f.state.leak = true
  await assert.rejects(connect(), (error) => !String(error).includes(f.token))
  f.state.leak = false
  f.state.drop = 'status'
  f.runtime.timeoutMs = 80
  await assert.rejects(connect(), /연결할 수 없어요/)
  assert.deepEqual(await f.call('status'), { connected: false })
  const cancelled = new Knowledge(join(f.folder, 'closed'), f.runtime)
  const pending = cancelled.invoke('knowledge:connect', { approved: true })
  cancelled.close()
  await assert.rejects(pending)
})
test(
  'credential file must be a private regular file and never a symbolic or hard link',
  { skip: process.platform === 'win32' },
  async (t) => {
    const f = await fixture(t)
    await assert.rejects(loadCredential(join(f.folder, 'owner.token')))
    const other = join(f.folder, 'selected.token')
    await symlink(f.file, other)
    await assert.rejects(loadCredential(other))
    await rm(other)
    await link(f.file, other)
    await assert.rejects(loadCredential(f.file))
    await rm(other)
    await chmod(f.file, 0o644)
    await assert.rejects(loadCredential(f.file), /현재 사용자/)
    assert.equal(f.calls.length, 0)
  }
)

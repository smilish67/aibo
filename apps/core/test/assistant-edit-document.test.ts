// Acceptance scene: a teammate revises the meeting notes in view, then follows
// up from the last document or its exact project title. Reopening the same page
// must show the saved prose, intact canvas, attachments and links, with the
// previous revision available in history. A conflict or lost access saves nothing.

import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { sql } from '../db/connect.ts'
import { editDocument, readDocument } from '../src/assistant/edit-document.ts'
import type { Change } from '../src/assistant/undo.ts'
import { installDesk } from '../src/desk/index.ts'
import { fixture } from './fixture.ts'

async function setup(t: TestContext, initialText = '안건') {
  const f = await fixture(t, [installDesk])
  const { app, ctx, actor, p, base } = f
  const api = async (path = '', method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) => {
    const response = await app.inject({
      method,
      url: base + '/projects/' + p + '/documents' + path,
      payload
    })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const { id } = (await api('', 'POST', { title: 'Q4 회의', initialText, mode: 'edgeless' })) as {
    id: string
  }
  const view = { subject: { kind: 'document' as const, id }, blockIds: [] }
  const edit = (
    args: Parameters<typeof editDocument>[4],
    input: Parameters<typeof editDocument>[5] = view,
    step: string = randomUUID()
  ) => editDocument(ctx, actor, p, step, args, input)
  const read = () => readDocument(ctx, actor, p, undefined, view)
  return { ...f, id, view, api, read, edit, get: () => api('/' + id) }
}

test('visible, recent and unique named edits update the same body beyond the card excerpt and checkpoint each version', async (t) => {
  const start = '기록'.repeat(4500) + '\n안건'
  const { id, p, edit, read, api, events, get, ctx, actor } = await setup(t, start)
  const calls: string[] = []
  const guard = ctx.security.guard
  ctx.security.guard = async (a, input) => {
    calls.push(input.action)
    await guard(a, input)
  }
  assert.equal((await read())?.plainText, start)
  const first = await edit({ mode: 'replace_text', match: '안건', content: '검토 $&' })
  const link = first.answer.links![0]
  assert(link.kind === 'document' && link.id === id)
  assert.equal((await get()).plainText, start.slice(0, -2) + '검토 $&')
  const last = { last: link, blockIds: [] }
  const add = { mode: 'append' as const, content: '다음 일정' }
  await edit(add, last, 'same')
  await edit(add, last, 'same')
  assert.equal((await edit({ ...add, content: '다른 값' }, last, 'same')).refused, true)
  const named = { title: '  ｑ4 회의 ', mode: 'replace' as const, content: '새 본문' }
  assert.equal((await edit(named)).refused, true)
  const version = await readDocument(ctx, actor, p, named.title, { blockIds: [] })
  assert.equal(version?.revision, 3)
  assert.deepEqual((await edit({ ...named, revision: version!.revision }, { blockIds: [] })).facts, {
    revision: 4,
    changed: true
  })
  assert.equal((await get()).plainText, '새 본문')
  assert.deepEqual(calls, Array(3).fill('document.edit'))
  assert.deepEqual(events.slice(-3), Array(3).fill({ type: 'board:changed', projectId: p, blockId: id }))
  assert.deepEqual(
    (await api('/' + id + '/versions')).map((r: { revision: number }) => r.revision),
    [3, 2, 1]
  )
  const copy = await api('', 'POST', { fromId: id, fromRevision: 3 })
  assert.equal(copy.plainText, start.slice(0, -2) + '검토 $&\n다음 일정')
  assert.equal(copy.mode, 'edgeless')
})

function rich(target: string, inline = false) {
  const doc = new Y.Doc()
  const blocks = doc.getMap<Y.Map<unknown>>('blocks')
  function block(id: string, flavour: string, children: string[] = []) {
    const node = new Y.Map<unknown>()
    blocks.set(id, node)
    node.set('sys:id', id)
    node.set('sys:flavour', 'affine:' + flavour)
    node.set('sys:children', Y.Array.from(children))
    return node
  }
  block('page', 'page', ['surface', 'note'])
  block('surface', 'surface').set('prop:elements', new Y.Map())
  block('note', 'note', ['intro', 'attachment', 'live', 'end']).set('prop:xywh', '[42,17,660,128]')
  const first = block('intro', 'paragraph')
  first.set('prop:type', 'h2')
  const text = new Y.Text()
  first.set('prop:text', text)
  text.insert(0, '안건', { bold: true })
  if (inline) text.insert(2, '@', { reference: { pageId: target } })
  const file = block('attachment', 'attachment')
  file.set('prop:name', 'notes.pdf')
  file.set('prop:sourceId', 'original-blob')
  block('live', 'embed-synced-doc').set('prop:pageId', target)
  block('end', 'paragraph').set('prop:text', new Y.Text('원문'))
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  const plainText = text.toString() + '\nnotes.pdf\n원문'
  const locations = [
    {
      blockId: inline ? 'intro' : 'live',
      kind: 'block',
      targetId: target,
      preview: inline ? '안건문서 참조' : '문서 참조'
    }
  ]
  return { doc, blocks, data: { revision: 1, snapshot, plainText, references: [target], locations } }
}

test('native Yjs merge preserves geometry, attachments, live references, index and version recovery', async (t) => {
  const { edit, api, id, get, base, app, p } = await setup(t)
  const target = await api('', 'POST', { title: '연결된 문서' })
  const { data, doc, blocks } = rich(target.id)
  t.after(() => doc.destroy())
  await api('/' + id, 'PUT', data)
  const apply = async (expected: string) => {
    const saved = await get()
    assert.equal(saved.plainText, expected)
    assert.deepEqual(saved.references, [target.id])
    Y.applyUpdate(doc, Buffer.from(saved.snapshot, 'base64'))
    assert.equal(blocks.get('attachment')!.get('prop:sourceId'), 'original-blob')
    assert.equal(blocks.get('live')!.get('prop:pageId'), target.id)
    assert.equal(blocks.get('note')!.get('prop:xywh'), '[42,17,660,128]')
    assert.equal(blocks.get('intro')!.get('prop:type'), 'h2')
  }
  assert.equal(
    (await edit({ mode: 'replace', revision: 2, content: '## 회의 결과\n마무리' })).refused,
    undefined
  )
  await apply('회의 결과\nnotes.pdf\n마무리')
  assert.equal(String(blocks.get('intro')!.get('prop:text')), '회의 결과')
  await edit({ mode: 'append', content: '후속 작업\n담당자' })
  await apply('회의 결과\nnotes.pdf\n마무리\n후속 작업\n담당자')
  const ids = (blocks.get('note')!.get('sys:children') as Y.Array<string>).toArray()
  assert.deepEqual(
    ids.slice(-2).map((key) => String(blocks.get(key)!.get('prop:text'))),
    ['후속 작업', '담당자']
  )
  const board = (await app.inject({ url: base + '/projects/' + p + '/board' })).json()
  const payload = board.find((c: { id: string }) => c.id === id).payload
  assert.equal(payload.documentRevision, 4)
  assert.equal(
    payload.text,
    '## 회의 결과\n\n[파일: notes.pdf]\n\n[문서]\n\n마무리\n\n후속 작업\n\n담당자'
  )
  const old = await api('', 'POST', { fromId: id, fromRevision: 2 })
  assert.equal(old.snapshot, data.snapshot)
  assert.deepEqual(
    (await api('/' + target.id + '/backlinks')).items.find((r: { id: string }) => r.id === id).locations,
    data.locations
  )
})

test('an edit goes back alone, and what the person wrote since then stays', async (t) => {
  const { edit, api, id, get } = await setup(t)
  const target = await api('', 'POST', { title: '연결된 문서' })
  const { data, doc, blocks } = rich(target.id)
  t.after(() => doc.destroy())
  await api('/' + id, 'PUT', data)
  const backs: Change['back'][] = []
  const input = {
    subject: { kind: 'document' as const, id },
    blockIds: [],
    undoable: (change: Change) => void backs.push(change.back)
  }
  const intro = () => blocks.get('intro')!.get('prop:text') as Y.Text
  /** The open editor takes in what was saved. */
  async function sync() {
    const saved = await get()
    Y.applyUpdate(doc, Buffer.from(saved.snapshot, 'base64'))
    return saved
  }

  await edit({ mode: 'replace', revision: 2, content: '## 회의 결과\n마무리' }, input)
  assert.equal((await sync()).plainText, '회의 결과\nnotes.pdf\n마무리')
  await backs.pop()!()
  assert.equal((await sync()).plainText, data.plainText)
  assert.deepEqual(intro().toDelta(), [{ insert: '안건', attributes: { bold: true } }])
  assert.equal(blocks.get('intro')!.get('prop:type'), 'h2')

  await edit({ mode: 'replace_text', match: '원문', content: '고친 원문' }, input)
  await edit({ mode: 'append', content: '- [ ] 후속 작업' }, input)
  const { revision, plainText, references } = await sync()
  assert.equal(plainText, '안건\nnotes.pdf\n고친 원문\n후속 작업')
  intro().insert(2, ' 정리')
  await api('/' + id, 'PUT', {
    ...data,
    revision,
    references,
    snapshot: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
    plainText: plainText.replace('안건', '안건 정리')
  })
  for (const back of backs.splice(0).reverse()) await back()
  assert.equal((await sync()).plainText, '안건 정리\nnotes.pdf\n원문')
  assert.equal(String(intro()), '안건 정리')
  assert.deepEqual((blocks.get('note')!.get('sys:children') as Y.Array<string>).toArray(), [
    'intro',
    'attachment',
    'live',
    'end'
  ])

  // Words in a drawing are only known to the editor.
  const drawn = await get()
  const save = (revision: number, plainText: string) =>
    api('/' + id, 'PUT', { ...data, snapshot: drawn.snapshot, revision, plainText })
  await save(drawn.revision, drawn.plainText + '\n그림 속 글')
  await edit({ mode: 'replace_text', match: '원문', content: '본문' }, input)
  assert.equal((await get()).plainText, '안건 정리\nnotes.pdf\n본문\n그림 속 글')
  await backs.pop()!()
  assert.equal((await get()).plainText, '안건 정리\nnotes.pdf\n원문\n그림 속 글')
})

test('replace_text respects inline objects, formatting and refreshed backlink previews', async (t) => {
  const { edit, api, id, get } = await setup(t)
  const target = await api('', 'POST', { title: '대상' })
  const { doc, blocks, data } = rich(target.id, true)
  t.after(() => doc.destroy())
  await api('/' + id, 'PUT', data)
  for (const match of ['@', '안건@', 'notes.pdf'])
    assert.equal((await edit({ mode: 'replace_text', match, content: '변경' })).refused, true)
  assert.equal((await edit({ mode: 'replace', revision: 2, content: '새 본문' })).refused, true)
  assert.equal((await get()).snapshot, data.snapshot)
  assert.equal((await edit({ mode: 'replace_text', match: '안건', content: '일정' })).refused, undefined)
  Y.applyUpdate(doc, Buffer.from((await get()).snapshot, 'base64'))
  const text = blocks.get('intro')!.get('prop:text') as Y.Text
  assert.deepEqual(text.toDelta(), [
    { insert: '일정', attributes: { bold: true } },
    { insert: '@', attributes: { reference: { pageId: target.id } } }
  ])
  assert.equal(
    (await api('/' + target.id + '/backlinks')).items[0].locations[0].preview,
    '일정문서 참조'
  )
})

test('ambiguous, missing, cross-project, private and archived targets do not fall back or change data', async (t) => {
  const { edit, view, id, p, api, db, read, get, w } = await setup(t, 'aaa')
  const other = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${other},${w},'OTHER','다른 곳')`
  )
  const add = { mode: 'append' as const, content: '수정' }
  await api('', 'POST', { title: 'ｑ4 회의' })
  for (const title of ['q4 회의', '회의', ''])
    assert.equal((await edit({ ...add, title })).refused, true)
  for (const match of ['aa', 'missing', ''])
    assert.equal((await edit({ mode: 'replace_text', match, content: '수정' })).refused, true)
  const last = { kind: 'document' as const, id, label: '최근', projectId: p }
  for (const input of [
    { blockIds: [] },
    { blockIds: [id, 'other'], last },
    { blockIds: [], last: { ...last, projectId: other } }
  ])
    assert.equal((await edit(add, input)).refused, true)
  await db.rows(sql`UPDATE board_cards SET project_id=${other} WHERE id=${id}`)
  assert.equal(await read(), undefined)
  assert.equal((await edit(add, { ...view, last })).refused, true)
  await db.rows(sql`UPDATE board_cards SET project_id=${p}, personal=1 WHERE id=${id}`)
  assert.equal((await edit(add)).refused, true)
  await db.rows(sql`UPDATE board_cards SET personal=0 WHERE id=${id}`)
  assert.equal((await get()).revision, 1)
  await api('/' + id, 'PUT', { revision: 1, archived: true })
  assert.equal((await edit(add)).refused, true)
  assert.equal(await read(), undefined)
  await api('/' + id, 'PUT', { revision: 2, archived: false })
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  assert.equal((await edit(add)).refused, true)
  assert.equal(await read(), undefined)
})

test('a new title collision or an unrelated snapshot cannot redirect an edit to the card excerpt', async (t) => {
  const { edit, get, api, ctx, id } = await setup(t)
  const guard = ctx.security.guard
  ctx.security.guard = async () => {
    ctx.security.guard = guard
    await api('', 'POST', { title: 'Q4 회의' })
  }
  const append = { mode: 'append' as const, content: '정리' }
  assert.equal((await edit({ ...append, title: 'Q4 회의' })).refused, true)
  assert.equal((await get()).revision, 1)
  const doc = new Y.Doc()
  doc.getText('body').insert(0, '안건')
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  doc.destroy()
  await api('/' + id, 'PUT', { revision: 1, snapshot, plainText: '안건' })
  assert.equal((await edit(append)).refused, true)
  const row = await get()
  assert.equal(row.snapshot, snapshot)
  assert.equal(row.plainText, '안건')
  assert.equal(row.revision, 2)
})

test('stale revisions, intervening saves and revoked membership never overwrite a teammate', async (t) => {
  const { edit, get, api, id, ctx, actor, db, w, u } = await setup(t)
  const add = { mode: 'append' as const, content: '내 변경' }
  const guard = ctx.security.guard
  ctx.security.guard = async () => {
    ctx.security.guard = guard
    await api('/' + id, 'PUT', { revision: 1, title: '동료가 수정함' })
  }
  assert.equal((await edit(add)).refused, true)
  assert.equal((await edit({ ...add, revision: 1 })).refused, true)
  assert.equal((await get()).title, '동료가 수정함')
  ctx.security.guard = async () => {
    await db.rows(
      sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`
    )
  }
  await assert.rejects(edit(add), { statusCode: 403 })
  actor.role = 'guest'
  await assert.rejects(edit(add), { statusCode: 403 })
  actor.role = 'owner'
  await db.rows(sql`DELETE FROM workspace_members WHERE workspace_id=${w} AND user_id=${u}`)
  await assert.rejects(edit(add), { statusCode: 403 })
  assert.equal((await get()).revision, 2)
  assert.equal((await get()).plainText, '안건')
})

// Acceptance scene: Aibo revises the meeting notes a teammate has open. Reopening the page must
// show the saved prose, intact canvas, attachments and links, with the previous revision available
// in history. A conflict or lost access saves nothing.

import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { sql } from '../db/connect.ts'
import { changeDocument, readDocument, type Wanted } from '../src/assistant/edit-document.ts'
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
  const backs: Change['back'][] = []
  const edit = (wanted: Wanted, read?: number) =>
    changeDocument(ctx, actor, p, id, wanted, {
      undoable: (change) => void backs.push(change.back),
      read
    })
  const saves = async (wanted: Wanted, read?: number) => {
    const done = await edit(wanted, read)
    assert.ok('saved' in done, JSON.stringify(done))
    return done
  }
  const refused = async (wanted: Wanted, read?: number) => {
    const done = await edit(wanted, read)
    assert.ok('refused' in done, JSON.stringify(done))
    return done.refused
  }
  const read = () => readDocument(ctx, actor, p, id)
  return { ...f, id, api, read, edit, saves, refused, backs, get: () => api('/' + id) }
}

test('changes reach the body beyond the card excerpt, and every version stays', async (t) => {
  const start = '기록'.repeat(4500) + '\n안건'
  const { id, p, saves, refused, read, api, events, get, ctx } = await setup(t, start)
  const calls: string[] = []
  const guard = ctx.security.guard
  ctx.security.guard = async (a, input) => {
    calls.push(input.action)
    await guard(a, input)
  }
  assert.equal((await read())?.plainText, start)
  await saves({ changes: [{ old: '안건', new: '검토 $&' }] })
  assert.equal((await get()).plainText, start.slice(0, -2) + '검토 $&')
  assert.equal((await saves({ add: '다음 일정' })).saved, true)
  // The same call may come a second time.
  assert.equal((await saves({ add: '다음 일정' })).saved, false)
  assert.match(await refused({ text: '새 본문' }), /Read the document first/)
  assert.match(await refused({ text: '새 본문' }, 2), /Read the document first/)
  const version = await read()
  assert.equal(version?.revision, 3)
  assert.equal((await saves({ text: '새 본문' }, version!.revision)).revision, 4)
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
  const { saves, api, id, get, base, app, p } = await setup(t)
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
  await saves({ text: '## 회의 결과\n마무리' }, 2)
  await apply('회의 결과\nnotes.pdf\n마무리')
  assert.equal(String(blocks.get('intro')!.get('prop:text')), '회의 결과')
  await saves({ add: '후속 작업\n담당자' })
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
  const { saves, backs, api, id, get } = await setup(t)
  const target = await api('', 'POST', { title: '연결된 문서' })
  const { data, doc, blocks } = rich(target.id)
  t.after(() => doc.destroy())
  await api('/' + id, 'PUT', data)
  const intro = () => blocks.get('intro')!.get('prop:text') as Y.Text
  /** The open editor takes in what was saved. */
  async function sync() {
    const saved = await get()
    Y.applyUpdate(doc, Buffer.from(saved.snapshot, 'base64'))
    return saved
  }

  await saves({ text: '## 회의 결과\n마무리' }, 2)
  assert.equal((await sync()).plainText, '회의 결과\nnotes.pdf\n마무리')
  await backs.pop()!()
  assert.equal((await sync()).plainText, data.plainText)
  assert.deepEqual(intro().toDelta(), [{ insert: '안건', attributes: { bold: true } }])
  assert.equal(blocks.get('intro')!.get('prop:type'), 'h2')

  await saves({ changes: [{ old: '원문', new: '고친 원문' }] })
  await saves({ add: '- [ ] 후속 작업' })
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
  await saves({ changes: [{ old: '원문', new: '본문' }] })
  assert.equal((await get()).plainText, '안건 정리\nnotes.pdf\n본문\n그림 속 글')
  await backs.pop()!()
  assert.equal((await get()).plainText, '안건 정리\nnotes.pdf\n원문\n그림 속 글')
})

test('a change respects inline objects and formatting, and backlinks show the new words', async (t) => {
  const { saves, refused, api, id, get } = await setup(t)
  const target = await api('', 'POST', { title: '대상' })
  const { doc, blocks, data } = rich(target.id, true)
  t.after(() => doc.destroy())
  await api('/' + id, 'PUT', data)
  for (const old of ['@', '안건@', 'notes.pdf']) await refused({ changes: [{ old, new: '변경' }] })
  await refused({ text: '새 본문' }, 2)
  assert.equal((await get()).snapshot, data.snapshot)
  await saves({ changes: [{ old: '안건', new: '일정' }] })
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

test('ambiguous passages and documents of another project, of one person or put away change nothing', async (t) => {
  const { refused, edit, id, p, api, db, read, get, w } = await setup(t, 'aaa')
  const other = randomUUID()
  await db.rows(
    sql`INSERT INTO projects(id,workspace_id,key_prefix,name) VALUES(${other},${w},'OTHER','다른 곳')`
  )
  const add = { add: '수정' }
  for (const old of ['aa', 'missing', ' ']) await refused({ changes: [{ old, new: '수정' }] })
  await db.rows(sql`UPDATE board_cards SET project_id=${other} WHERE id=${id}`)
  assert.equal(await read(), undefined)
  await refused(add)
  await db.rows(sql`UPDATE board_cards SET project_id=${p}, personal=1 WHERE id=${id}`)
  await refused(add)
  await db.rows(sql`UPDATE board_cards SET personal=0 WHERE id=${id}`)
  assert.equal((await get()).revision, 1)
  await api('/' + id, 'PUT', { revision: 1, archived: true })
  await refused(add)
  assert.equal(await read(), undefined)
  await api('/' + id, 'PUT', { revision: 2, archived: false })
  await db.rows(sql`UPDATE projects SET archived_at='archived' WHERE id=${p}`)
  assert.ok('refused' in (await edit(add)))
  assert.equal(await read(), undefined)
})

test('a page the editor cannot read is left as it is', async (t) => {
  const { refused, get, api, id } = await setup(t)
  const doc = new Y.Doc()
  doc.getText('body').insert(0, '안건')
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  doc.destroy()
  await api('/' + id, 'PUT', { revision: 1, snapshot, plainText: '안건' })
  await refused({ add: '정리' })
  const row = await get()
  assert.equal(row.snapshot, snapshot)
  assert.equal(row.plainText, '안건')
  assert.equal(row.revision, 2)
})

test('a save in between is kept, and whoever lost their rights writes nothing', async (t) => {
  const { edit, saves, refused, get, api, id, ctx, actor, db, w, u } = await setup(t)
  const guard = ctx.security.guard
  const meanwhile = (what: () => Promise<unknown>) => {
    ctx.security.guard = async () => {
      ctx.security.guard = guard
      await what()
    }
  }
  meanwhile(() => api('/' + id, 'PUT', { revision: 1, title: '동료가 수정함' }))
  await saves({ add: '내 변경' })
  const kept = await get()
  assert.deepEqual([kept.title, kept.plainText], ['동료가 수정함', '안건\n내 변경'])
  // All of it anew only goes over what was read as it is now.
  meanwhile(() => api('/' + id, 'PUT', { revision: 3, title: '또 수정함' }))
  assert.match(await refused({ text: '새 본문' }, 3), /Read the document first/)
  const last = await get()
  assert.deepEqual([last.title, last.plainText], ['또 수정함', '안건\n내 변경'])

  const add = { add: '더' }
  meanwhile(() =>
    db.rows(sql`UPDATE workspace_members SET role='guest' WHERE workspace_id=${w} AND user_id=${u}`)
  )
  await assert.rejects(edit(add), { statusCode: 403 })
  actor.role = 'guest'
  await assert.rejects(edit(add), { statusCode: 403 })
  actor.role = 'owner'
  await db.rows(sql`DELETE FROM workspace_members WHERE workspace_id=${w} AND user_id=${u}`)
  await assert.rejects(edit(add), { statusCode: 403 })
  const { plainText } = (await db.one<{ plainText: string }>(
    sql`SELECT plain_text AS "plainText" FROM project_documents WHERE card_id=${id}`
  ))!
  assert.equal(plainText, '안건\n내 변경')
})

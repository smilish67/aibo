// Acceptance scene: Aibo leaves its findings as a page the user can edit at
// once: headings, a table and boxes to tick, not the signs that stand for them.
// Later it brings the same page up to date. What the user added stays there.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import * as Y from 'yjs'
import { editDocument, readDocument } from '../src/assistant/edit-document.ts'
import { sql } from '../db/connect.ts'
import { citeSources } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { compose, parse, print, transcript, type Block } from '../src/desk/markdown.ts'
import { fixture } from './fixture.ts'

const report = [
  '# 음성 엔진 비교',
  '',
  '**결론:** 지금 쓰는 엔진을 [유지](https://example.org/a)',
  '',
  '## 진행',
  '',
  '- [x] 속도 재기',
  '- [ ] 들어 보기',
  '  - 일본어',
  '',
  '## 수치',
  '',
  '| 엔진 | 첫말 |',
  '| --- | --- |',
  '| A | **0.3초** |',
  '| B \\| C | 0.9초 |',
  '',
  '```shellscript',
  'npm test',
  '```'
].join('\n')

async function setup(t: TestContext, markdown = report) {
  const f = await fixture(t, [installDesk])
  const { app, ctx, actor, p, base } = f
  const url = base + '/projects/' + p
  const api = async (path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) => {
    const response = await app.inject({ method, url: url + path, payload })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const { id } = await api('/documents', 'POST', { title: '음성 엔진 비교', markdown })
  const view = { subject: { kind: 'document' as const, id }, blockIds: [] }
  const edit = (args: Parameters<typeof editDocument>[4]) =>
    editDocument(ctx, actor, p, randomUUID(), args, view)
  const read = async () => (await readDocument(ctx, actor, p, undefined, view))!
  const get = () => api('/documents/' + id)
  async function open() {
    const doc = new Y.Doc()
    t.after(() => doc.destroy())
    Y.applyUpdate(doc, Buffer.from((await get()).snapshot, 'base64'))
    return { doc, blocks: doc.getMap<Block>('blocks') }
  }
  const card = async () =>
    (await api('/board')).find((c: { id: string }) => c.id === id).payload as Record<string, string>
  return { id, api, edit, read, get, open, card }
}
const kinds = (blocks: Y.Map<Block>) =>
  (blocks.get('note')!.get('sys:children') as Y.Array<string>).map((id) => {
    const block = blocks.get(id)!
    return [String(block.get('sys:flavour')).slice(7), block.get('prop:type')].filter(Boolean).join(' ')
  })

test('a page written in Markdown opens as headings, checklists, a table and code', async (t) => {
  const { open, read, get, card } = await setup(t)
  const { blocks } = await open()
  assert.deepEqual(kinds(blocks), [
    'paragraph text',
    'paragraph h2',
    'list todo',
    'list todo',
    'paragraph h2',
    'table',
    'code'
  ])
  // The title is shown above the page, so it is not repeated in the page.
  const expected = report.split('\n').slice(2).join('\n')
  assert.equal((await read()).markdown, expected)
  assert.equal((await card()).text, expected)
  assert.match(
    (await get()).plainText,
    /^결론: 지금 쓰는 엔진을 유지\n진행\n속도 재기\n들어 보기\n일본어\n/
  )
  assert.match((await get()).plainText, /엔진\t첫말\nA\t0\.3초\nB \| C\t0\.9초\nnpm test$/)
  assert.doesNotMatch((await card()).summary, /[*#]|\[x\]/)
})

test('progress is ticked and sections are rewritten in place while the user’s own blocks stay', async (t) => {
  const { id, api, open, edit, read, get } = await setup(t)
  const { doc, blocks } = await open()
  const list = blocks.get('note')!.get('sys:children') as Y.Array<string>
  const [conclusion, , , pending] = list.toArray()
  doc.transact(() => {
    const image: Block = new Y.Map()
    blocks.set('photo', image)
    image.set('sys:id', 'photo')
    image.set('sys:flavour', 'affine:image')
    image.set('sys:version', 1)
    image.set('sys:children', new Y.Array())
    image.set('prop:sourceId', 'blob')
    list.insert(1, ['photo'])
  })
  const { revision, plainText } = await get()
  await api('/documents/' + id, 'PUT', {
    revision,
    plainText,
    snapshot: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  })

  const tick = await edit({
    mode: 'replace_text',
    match: '- [ ] 들어 보기\n  - 일본어',
    content: '- [x] 들어 보기\n  - 일본어\n  - 한국어'
  })
  assert.equal(tick.refused, undefined)
  assert.match((await read()).markdown, /- \[x\] 들어 보기\n  - 일본어\n  - 한국어\n/)
  await edit({ mode: 'replace_text', match: '지금 쓰는', content: '**현재** ' })
  assert.match((await read()).markdown, /\*\*결론:\*\* \*\*현재\*\*  엔진을/)
  await edit({ mode: 'replace_text', match: '## 수치', content: '### 측정' })

  const { markdown, revision: now } = await read()
  assert.match(markdown, /\n\[이미지\]\n/)
  const next = markdown.replace('0.9초', '1.2초') + '\n\n> 다음 주에 다시 잰다'
  assert.equal((await edit({ mode: 'replace', revision: now, content: next })).refused, undefined)
  assert.equal((await read()).markdown, next)
  const after = (await open()).blocks
  const ids = (after.get('note')!.get('sys:children') as Y.Array<string>).toArray()
  assert.deepEqual(ids.slice(0, 2), [conclusion, 'photo'])
  assert.equal(after.get('photo')!.get('prop:sourceId'), 'blob')
  assert(!after.has(pending))
  assert.deepEqual(kinds(after).slice(-4), ['paragraph h3', 'table', 'code', 'paragraph quote'])
  // The same text again changes nothing, so it leaves no version behind.
  const last = (await read()).revision
  assert.deepEqual((await edit({ mode: 'replace', revision: last, content: next })).facts, {
    revision: last,
    changed: false
  })
  // Even a text that forgets the picture does not remove it.
  await edit({ mode: 'replace', revision: last, content: '짧게' })
  assert.equal((await read()).markdown, '짧게\n\n[이미지]')
})

test('a blank page takes formatted text, and addresses or markup never become active', async (t) => {
  const { api, id, get } = await setup(t, ' ')
  assert.equal((await get()).snapshot, null)
  const source =
    '1. 하나\n2. 둘\n\n[위험](javascript:alert(1)) <b>태그</b> ![그림](https://example.org/a.png)'
  await api('/documents/' + id)
  const doc = new Y.Doc()
  t.after(() => doc.destroy())
  Y.applyUpdate(doc, Buffer.from(compose(source, '').snapshot, 'base64'))
  assert.equal(transcript(doc), '1. 하나\n2. 둘\n\n위험 <b>태그</b> [그림](https://example.org/a.png)')
})

test('text survives being read and written back', () => {
  for (const source of [
    report,
    '줄 하나\n줄 둘',
    '- 가\n\n  둘째 문단\n\n  ```js\n  a()\n  ```\n- 나',
    '> 인용\n> 둘째\n\n---\n\n끝',
    '3. 셋\n4. 넷\n   - 안쪽\n',
    '~~지움~~ ***둘 다*** `a*b`'
  ]) {
    const once = print(parse(source))
    assert.equal(print(parse(once)), once)
  }
})

test('bold and struck words survive the particles and signs around them', () => {
  for (const line of [
    '**"유지"**로 결정',
    '**음성 인식(ASR)**은 됩니다',
    '**`uv`**를 씁니다',
    '~~**초저사양 PC**: `Vosk`~~ (제외)',
    '[**굵은** 링크](https://example.org/a)'
  ])
    assert.equal(print(parse(line)), line)
})

test('a document lies on the canvas with the pages it cites and keeps them', async (t) => {
  const f = await fixture(t, [installDesk])
  const { app, ctx, actor, p, base } = f
  const url = base + '/projects/' + p
  const api = async (path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) => {
    const response = await app.inject({ method, url: url + path, payload })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  const { id } = await api('/documents', 'POST', { title: '음성 엔진 비교', markdown: report })
  const card = async () =>
    (await api('/board')).find((c: { id: string }) => c.id === id) as {
      width: number
      height: number
      payload: { text: string; sources?: { url: string; image?: string }[] }
    }
  const plain = await card()
  assert.equal(plain.width, 400)
  assert.match(plain.payload.text, /## 진행/)

  await citeSources(ctx, actor, p, id, async (cited) => {
    assert.deepEqual(cited, [{ url: 'https://example.org/a', title: '유지' }])
    return cited.map((page) => ({ ...page, image: 'a'.repeat(8) + '.png' }))
  })
  const shown = await card()
  assert.equal(shown.payload.sources?.[0].url, 'https://example.org/a')
  assert.ok(shown.height > plain.height)

  // Renaming it or writing more in it does not lose them.
  const doc = await api('/documents/' + id)
  await api('/documents/' + id, 'PUT', { revision: doc.revision, title: '엔진 비교' })
  assert.deepEqual((await card()).payload.sources, shown.payload.sources)
  assert.match((await card()).payload.text, /## 진행/)

  // Records an earlier build put on the board stay stored, out of sight.
  await ctx.db.rows(
    sql`UPDATE board_cards SET id='work-old' WHERE id=${
      (await api('/board', 'POST', { cardType: 'material', payload: { title: '예전 기록' } })).id
    }`
  )
  assert.deepEqual(
    (await api('/board')).map((c: { id: string }) => c.id),
    [id]
  )
})

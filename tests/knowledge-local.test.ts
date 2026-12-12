import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, link, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Knowledge } from '../src/main/knowledge'
import {
  newDraft,
  type NoteDraft,
  type LocalNote,
  type NoteList,
  type NoteHit,
  type NoteRevision
} from '../src/shared/knowledge'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-knowledge-'))
  let shelf = new Knowledge(root, {
    chooseTokenFile: async () => {
      throw Error('unexpected credential prompt')
    }
  })
  t.after(async () => {
    shelf.close()
    await rm(root, { recursive: true, force: true })
  })
  const call = <T = LocalNote>(op: string, data: object = {}) =>
    shelf.invoke<T>('knowledge:' + op, data)
  const save = (patch: Partial<NoteDraft> = {}, ref?: LocalNote) =>
    call('save', {
      ...(ref ? { id: ref.id, revision: ref.revision } : {}),
      draft: { ...newDraft(), title: '노트 제목', body: '새 노트', ...patch }
    })
  const restart = () => {
    shelf.close()
    shelf.close()
    shelf = new Knowledge(root)
  }
  return { root, save, call, restart, shelf }
}
const ref = ({ id, revision }: LocalNote) => ({ id, revision })

test('search matches Hangul, project, mixed case, evidence and reasons while private notes stay excluded from global calls', async (t) => {
  const { call, save, restart } = await fixture(t)
  const local = await save({
    title: '가을 회의',
    project: '기획',
    kind: 'decision',
    state: 'confirmed',
    reason: '발표 시간을 줄임',
    source: 'PDF 원자료',
    body: '배경을 환하게 바꿨어요.'
  })
  const hidden = await save({
    title: '가을 회의의 추론',
    private: true,
    kind: 'memory',
    state: 'inferred',
    body: '외부 색인 금지'
  })
  const bookmark = await save({
    kind: 'bookmark',
    pinned: true,
    source: '개인 자료',
    title: '즐겨찾기',
    body: '할 일 목록'
  })
  for (const query of ['기획 발표', '가을', 'Pdf 원자료', '환하게'.normalize('NFD')]) {
    const search = await call<NoteHit[]>('search', { query, limit: 10 })
    assert.deepEqual(
      search.map((item) => item.id),
      [local.id]
    )
    assert.match(search[0].excerpt, /결정 · 직접 확인/)
    assert.equal(search[0].revision, local.revision)
    assert.deepEqual(Object.keys(search[0]).sort(), ['excerpt', 'id', 'revision', 'title'])
  }
  assert.deepEqual(await call('search', { query: '%' }), [])
  assert.deepEqual(await call('search', { query: '외부 색인 금지' }), [])
  const list = await call<NoteList>('list', { query: '가을' })
  assert.equal(list.total, 2)
  assert.ok(list.items.some((item) => item.id === hidden.id))
  assert.deepEqual(list.projects, ['기획'])
  assert.equal((await call<NoteList>('list', { limit: 1 })).items[0].id, bookmark.id)
  assert.equal((await call<NoteList>('list', { project: '', kind: 'memory' })).total, 1)
  restart()
  assert.equal((await call('read', { id: local.id })).source, 'PDF 원자료')
  assert.ok((await call<NoteHit[]>('summary')).every((item) => item.id !== hidden.id))
  for (let i = 0; i < 6; i++) await save({ title: '새 노트 ' + i })
  assert.equal((await call<NoteHit[]>('summary')).length, 5)
  assert.equal((await call<NoteHit[]>('search', { query: '노트', limit: 2 })).length, 2)
})

test('old revisions cannot replace later edits and restore preserves the stronger privacy setting', async (t) => {
  const { call, save, root } = await fixture(t)
  const note = await save({ body: '첫 문장' })
  const other = new Knowledge(root)
  t.after(() => other.close())
  const second = await save({ body: '둘째 문장', private: true }, note)
  await assert.rejects(
    other.invoke('knowledge:save', {
      ...ref(note),
      draft: { ...newDraft(), title: '변경', body: '외부' }
    }),
    /변경/
  )
  await assert.rejects(call('read', { ...ref(note), version: 1 }), /변경/)
  assert.equal((await call('read', { ...ref(second), version: 1 })).body, '첫 문장')
  await assert.rejects(call('restore', { ...ref(second), version: 1 }))
  const restored = await call('restore', { ...ref(second), version: 1, approved: true })
  assert.equal(restored.body, '첫 문장')
  assert.equal(restored.private, true)
  assert.equal(restored.revision, 3)
  assert.deepEqual(await call('summary'), [])
  const versions = await call<NoteRevision[]>('history', ref(restored))
  assert.deepEqual(
    versions.map((v) => v.revision),
    [3, 2, 1]
  )
  const same = await save({ body: '첫 문장', private: true }, restored)
  assert.equal(same.revision, restored.revision)
  await assert.rejects(call('trash', { ...ref(second), approved: true }), /변경/)
  const deleted = await call('trash', { ...ref(restored), approved: true })
  assert.equal((await call<NoteList>('list')).total, 0)
  assert.equal((await call<NoteList>('list', { trash: true })).total, 1)
  await assert.rejects(save({ body: '손실 가능성' }, deleted), /변경/)
  const back = await call('recover', { ...ref(deleted), approved: true })
  assert.equal(back.trashed, false)
  await assert.rejects(call('purge', { ...ref(back), approved: true }), /변경/)
  await assert.rejects(call('trash', { ...ref(back), approved: false }))
})

test('createBrief requires approval and is idempotent across restart, trash and purge', async (t) => {
  const { call, restart } = await fixture(t)
  const input = { title: '합성 메모', body: '승인한 내용', requestId: randomUUID(), approved: true }
  await assert.rejects(call('createBrief', { ...input, approved: false }))
  await assert.rejects(call('createBrief', { ...input, requestId: 'not-a-uuid' }))
  const [one, two] = await Promise.all([
    call<NoteHit>('createBrief', input),
    call<NoteHit>('createBrief', input)
  ])
  assert.deepEqual(one, two)
  assert.ok(one.excerpt.includes(input.body))
  restart()
  assert.deepEqual(await call('createBrief', input), one)
  await assert.rejects(call('createBrief', { ...input, body: '다른 원고' }), /같은 요청/)
  const note = await call('read', { id: one.id })
  assert.equal(note.state, 'unsure')
  const trashed = await call('trash', { ...ref(note), approved: true })
  await assert.rejects(call('createBrief', input), /휴지통/)
  await call('purge', { ...ref(trashed), approved: true })
  await assert.rejects(call('read', { id: one.id }), /찾을 수/)
  await assert.rejects(call('createBrief', input), /찾을 수/)
  assert.equal((await call<NoteList>('list')).total, 0)
  const noId = await call<NoteHit>('createBrief', {
    title: input.title,
    body: input.body,
    approved: true
  })
  assert.notEqual(noId.id, one.id)
})

test('unfinished or unsafe note payloads cannot bypass limits, confirmation or source requirements', async (t) => {
  const { call, save, shelf } = await fixture(t)
  for (const patch of [
    { kind: 'decision' },
    { kind: 'bookmark' },
    { kind: 'evidence' },
    { title: ' ' },
    { title: '가'.repeat(121) },
    { project: '길'.repeat(71) },
    { body: 'x'.repeat(36001) },
    { body: '\0' },
    { body: '\ud800' },
    { body: '\u007f' }
  ] as Partial<NoteDraft>[])
    await assert.rejects(save(patch))
  await assert.rejects(
    call('save', { draft: { ...newDraft(), title: '한글', body: '메모', path: 'file:///bad' } })
  )
  assert.equal((await call<NoteList>('list')).total, 0)
  const max = await save({ body: '가'.repeat(36000) })
  assert.equal(max.body.length, 36000)
  await assert.rejects(call('unknownOperation'))
  shelf.close()
  await assert.rejects(call('summary'), /닫혔/)
})

test(
  'a symlink or hard link cannot redirect the notebook outside an isolated profile',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-knowledge-path-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const path = join(root, 'knowledge.sqlite'),
      original = join(root, 'original')
    await writeFile(original, 'untouched')
    for (const fn of [symlink, link]) {
      await fn(original, path)
      assert.throws(() => new Knowledge(root), /안전/)
      await rm(path)
    }
  }
)

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Workroom } from '../src/main/workroom'
import { RoomStorage } from '../src/main/workroom/storage'
import { writeExport, writeGroup } from '../src/main/workroom/transfer'
import {
  ROOM_FILE_BYTES,
  ROOM_PICK_COUNT,
  ROOM_TEXT_LIMIT,
  type RoomFile,
  type RoomPreview
} from '../src/shared/workroom'

const owner = 'sample-one'
function reference({ id, revision }: RoomFile) {
  return { id, revision }
}
async function fixture(t: TestContext) {
  const temp = await mkdtemp(join(tmpdir(), 'aibo-workroom-test-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'private')
  const room = new Workroom(root)
  const put = async (name: string, bytes: string | Buffer) => {
    const path = join(temp, name)
    await writeFile(path, bytes)
    return path
  }
  const op = <T = RoomFile>(name: string, args: Record<string, unknown> = {}) =>
    room.invoke('files:' + name, { characterId: owner, ...args }) as Promise<T>
  const saveAs = (file: RoomFile, destination: string) =>
    new RoomStorage(root).run(owner, false, (session) =>
      writeExport(session, root, session.get(file.id, file.revision), destination)
    )
  return { temp, root, room, put, op, saveAs }
}

test('approved note retry across independent facades preserves the one original copy, name and owner', async (t) => {
  const { room, root, op } = await fixture(t)
  const key = randomUUID()
  const approved = (api: Workroom, id = owner) =>
    api.saveText(id, '공연.md', '공연 일정', '대화 노트', key)
  const plain = await room.saveText(owner, '공연.md', '공연 일정', '대화 노트')
  const [saved, simultaneous] = await Promise.all([approved(room), approved(new Workroom(root))])
  assert.deepEqual(saved, simultaneous)
  assert.notEqual(plain.id, saved.id)
  assert.equal(saved.name, '공연 (2).md')
  assert.deepEqual(await approved(new Workroom(root)), saved)
  assert.notEqual((await approved(room, 'other')).id, saved.id)
  assert.equal((await room.list(owner)).length, 2)
  assert.equal((await room.list('other')).length, 1)
  for (const args of [
    ['원고.md', '공연 일정', '대화 노트'],
    ['공연.md', '다른 내용', '대화 노트'],
    ['공연.md', '공연 일정', '다른 그룹']
  ]) {
    await assert.rejects(room.saveText(owner, args[0], args[1], args[2], key), /다른 노트/)
  }
  for (const invalid of ['', '../invalid', 'x'.repeat(81)])
    await assert.rejects(room.saveText(owner, 'a', 'x', '메모', invalid))
  const moved = await op('organize', { ...reference(saved), name: '첫 공연.md', group: '여름' })
  assert.deepEqual(await approved(room), moved)
  const edited = await op('edit', { ...reference(moved), text: '공연 내용' })
  await assert.rejects(approved(room), /내용이 바뀌/)
  // Even a changed input which exactly matches the current edit is a different approval.
  await assert.rejects(room.saveText(owner, '공연.md', '공연 내용', '대화 노트', key), /다른 노트/)
  assert.equal(await room.readText(owner, edited.id, edited.revision), '공연 내용')
  const restored = await op('restore', { ...reference(edited), version: moved.revision })
  assert.deepEqual(await approved(new Workroom(root)), restored)
  assert.equal((await op<RoomFile[]>('history', reference(restored))).length, 4)
})

test('trash and permanent deletion never resurrect an approved note or retain a purged signature', async (t) => {
  const { room, root, op } = await fixture(t)
  const key = randomUUID()
  const approved = () => new Workroom(root).saveText(owner, '티켓', '안내문', '메모', key)
  const saved = await approved()
  const trash = await op('trash', { ...reference(saved), confirmed: true })
  await assert.rejects(approved(), /휴지통/)
  assert.deepEqual(await room.list(owner), [])
  const restored = await op('untrash', reference(trash))
  assert.deepEqual(await approved(), restored)
  const removed = await op('trash', { ...reference(restored), confirmed: true })
  await op('purge', { ...reference(removed), confirmed: true })
  await assert.rejects(approved(), /영구 삭제/)
  assert.deepEqual(await room.list(owner), [])
  const db = new DatabaseSync(join(root, (await readdir(root))[0]), { readOnly: true })
  try {
    const receipt = db.prepare('SELECT * FROM note_receipts').get()
    assert.equal(receipt?.file, null)
    assert.equal(receipt?.signature, null)
    assert.notEqual(receipt?.request, key)
    assert.equal(db.prepare('SELECT count(*) as n FROM objects').get()?.n, 0)
  } finally {
    db.close()
  }
  const newCopy = await room.saveText(owner, '티켓', '안내문', '메모', randomUUID())
  assert.notEqual(newCopy.id, saved.id)
  await assert.rejects(approved(), /영구 삭제/)
})

test('receipt and approved copy commit atomically and resumed bytes are verified', async (t) => {
  const { room, root } = await fixture(t)
  const key = randomUUID()
  const approved = () => room.saveText(owner, '연주', '자료', '대화 노트', key)
  await room.list(owner)
  const db = new DatabaseSync(join(root, (await readdir(root))[0]))
  try {
    db.exec(
      "CREATE TRIGGER reject_receipt BEFORE INSERT ON note_receipts BEGIN SELECT RAISE(ABORT,'test-only'); END;"
    )
    await assert.rejects(approved())
    for (const table of ['objects', 'chunks', 'files', 'versions', 'note_receipts']) {
      assert.equal(db.prepare('SELECT count(*) as n FROM ' + table).get()?.n, 0)
    }
    db.exec('DROP TRIGGER reject_receipt')
    const saved = await approved()
    assert.deepEqual(await approved(), saved)
    db.prepare('UPDATE chunks SET bytes=?').run(Buffer.from('변조'))
    await assert.rejects(approved(), /내용이 바뀌/)
    assert.equal((await room.list(owner)).length, 1)
  } finally {
    db.close()
  }
})

test('imports isolated copies, keeps duplicate files distinct and survives restart', async (t) => {
  const { root, room, put, op } = await fixture(t)
  const external = await put('문서.txt', '초안')
  const files = await room.importPaths(owner, [external, external])
  assert.deepEqual(
    files.map((f) => f.name),
    ['문서.txt', '문서 (2).txt']
  )
  assert.notEqual(files[0].id, files[1].id)
  assert.equal(JSON.stringify(files).includes(external), false)
  await writeFile(external, '다른 내용')
  const reopened = new Workroom(root)
  assert.equal(await reopened.readText(owner, files[0].id, 1), '초안')
  assert.deepEqual(await reopened.list('other'), [])
  await assert.rejects(op('preview', { characterId: 'other', ...reference(files[0]) }), /바뀌/)
  assert.deepEqual((await room.list(owner)).map((f) => f.name).sort(), ['문서 (2).txt', '문서.txt'])
  const draft = await room.saveText(owner, '초안', '원문')
  assert.equal(draft.name, '초안.md')
  const longName = '유'.repeat(90) + '.txt'
  const long = await room.saveText(owner, longName, '글')
  const copy = await room.saveText(owner, longName, '글')
  assert.notEqual(copy.name, long.name)
  assert.ok(Buffer.byteLength(copy.name) <= 200)
  assert.match(copy.name, /\(2\)\.txt$/)
  assert.equal(await readFile(external, 'utf8'), '다른 내용')
})

test('failed batch rolls back all changes and rejects illegal path or size', async (t) => {
  const { temp, root, room, put, op } = await fixture(t)
  const good = await put('new.txt', '글')
  const giant = await put('large.txt', '')
  await truncate(giant, ROOM_FILE_BYTES + 1)
  for (const target of [
    temp,
    '../new.txt',
    join(temp, 'missing.txt'),
    giant,
    '//remote/data.txt'
  ]) {
    await assert.rejects(room.importPaths(owner, [good, target]))
    assert.deepEqual(await room.list(owner), [])
  }
  if (process.platform !== 'win32') {
    const soft = join(temp, 'soft.txt')
    await symlink(good, soft)
    await assert.rejects(room.importPaths(owner, [soft]), /링크/)
  }
  const hard = join(temp, 'hard.txt')
  await link(good, hard)
  await assert.rejects(room.importPaths(owner, [hard]), /링크/)
  await assert.rejects(room.importPaths(owner, [join(root, (await readdir(root))[0])]), /내부/)
  await assert.rejects(room.importPaths(owner, new Array(ROOM_PICK_COUNT + 1).fill(good)))
  await assert.rejects(op('importPaths', { paths: [good] }))
  await assert.rejects(op('preview', { id: good, revision: 1 }))
  await assert.rejects(op('list', { characterId: '../one' }))
  await assert.rejects(op('create', { name: 'test.txt', text: 'x', group: '../outside' }))
  await assert.rejects(op('create', { name: '../test.txt', text: 'x' }))
  await assert.rejects(op('create', { name: 'test.txt', text: 'x'.repeat(ROOM_TEXT_LIMIT + 1) }))
  await assert.rejects(op('create', { name: 'bad.txt', text: '\x00' }))
  await assert.rejects(op('create', { name: 'bad.txt', text: '\x85' }))
  await assert.rejects(op('create', { name: 'bad\ud800.txt', text: 'abc' }))
  await assert.rejects(op('create', { name: 'bad.exe', text: 'abc' }))
  assert.deepEqual(await room.list(owner), [])
})

test('two facades serialize duplicate names and a substituted store is rejected', async (t) => {
  const { room, root } = await fixture(t)
  const second = new Workroom(root)
  const copies = await Promise.all([room, second].map((api) => api.saveText(owner, '회의', '내용')))
  assert.deepEqual(
    copies.map((f) => f.name),
    ['회의.md', '회의 (2).md']
  )
  await rename(root, root + '-old')
  await mkdir(root)
  await assert.rejects(room.saveText(owner, '문서', '내용'), /저장소가 바뀌/)
  assert.deepEqual(await readdir(root), [])
})

test('a long text excerpt cannot be attached or saved over full content', async (t) => {
  const { room, put, op } = await fixture(t)
  const prefix = 'a'.repeat(ROOM_TEXT_LIMIT - 1)
  const [file] = await room.importPaths(owner, [await put('기록.txt', prefix + '🍎나머지')])
  const result = await op<RoomPreview>('preview', reference(file))
  assert.equal(result.text, prefix)
  assert.equal(result.file.canAttach, false)
  assert.equal(result.file.canEdit, false)
  assert.match(result.warnings[0], /앞부분/)
  await assert.rejects(room.readText(owner, file.id, 1), /앞부분/)
  await assert.rejects(op('edit', { ...reference(file), text: result.text }), /36,000/)
})

test('concurrent saves, stale history, rename and restore are version-checked', async (t) => {
  const { room, op } = await fixture(t)
  const file = await op('create', { name: '보고서', text: '원문' })
  const initial = reference(file)
  const edits = await Promise.allSettled(
    ['바뀐 글', '다른 글'].map((text) => op('edit', { ...initial, text }))
  )
  assert.deepEqual(edits.map((e) => e.status).sort(), ['fulfilled', 'rejected'])
  const [latest] = await room.list(owner)
  assert.equal(latest.revision, 2)
  for (const action of ['history', 'preview', 'edit', 'organize', 'trash'])
    await assert.rejects(op(action, initial), /바뀌/)
  await assert.rejects(room.readText(owner, file.id, 1))
  await assert.rejects(op('organize', { ...reference(latest), name: '임의.exe' }), /확장자/)
  const moved = await op('organize', { ...reference(latest), name: '검토.md', group: '재무' })
  const previous = await op<RoomPreview>('preview', { ...reference(moved), version: 1 })
  assert.equal(previous.text, '원문')
  assert.equal(previous.file.canAttach, false)
  assert.equal(previous.file.canEdit, false)
  const restored = await op('restore', { ...reference(moved), version: 1 })
  assert.equal(restored.name, file.name)
  assert.equal(restored.group, file.group)
  assert.equal(await room.readText(owner, file.id, 4), '원문')
  const history = await op<RoomFile[]>('history', reference(restored))
  assert.deepEqual(
    history.map((f) => f.change),
    ['restore', 'organize', 'edit', 'create']
  )
  await assert.rejects(op('restore', { ...reference(restored), version: 4 }))
  assert.equal((await op('edit', { ...reference(restored), text: '원문' })).revision, 4)
})

test('organizeBatch preflights every selected revision and keeps colliding names', async (t) => {
  const { room, op } = await fixture(t)
  const a = await room.saveText(owner, '리뷰.txt', '1', '가')
  const b = await room.saveText(owner, '리뷰.txt', '2', '나')
  await assert.rejects(op('organizeBatch', { group: '끝', files: [a, a] }))
  await assert.rejects(op('organizeBatch', { group: '끝', files: [a, { ...b, revision: 999 }] }))
  assert.deepEqual(
    (await room.list(owner)).map((f) => f.revision),
    [1, 1]
  )
  const changed = await op<RoomFile[]>('organizeBatch', { group: '끝', files: [a, b] })
  assert.deepEqual(
    changed.map((f) => [f.group, f.name]),
    [
      ['끝', '리뷰.txt'],
      ['끝', '리뷰 (2).txt']
    ]
  )
})

test('trash is reversible and permanent removal never touches another copy or its original', async (t) => {
  const { room, put, op } = await fixture(t)
  const original = await put('카피.txt', '본')
  const [a, b] = await room.importPaths(owner, [original, original])
  await assert.rejects(op('trash', reference(a)), /확인/)
  await assert.rejects(op('purge', { ...reference(a), confirmed: true }))
  const trash = await op('trash', { ...reference(a), confirmed: true })
  assert.equal((await room.list(owner)).length, 1)
  assert.equal((await op<RoomFile[]>('list', { trash: true }))[0].id, a.id)
  await assert.rejects(room.readText(owner, a.id, trash.revision))
  await assert.rejects(op('purge', reference(trash)), /확인/)
  await room.importPaths(owner, [original])
  const back = await op('untrash', reference(trash))
  assert.equal(back.name, '카피 (3).txt')
  const again = await op('trash', { ...reference(back), confirmed: true })
  assert.deepEqual(await op('purge', { ...reference(again), confirmed: true }), { removed: true })
  await assert.rejects(op('untrash', reference(again)))
  assert.equal(await room.readText(owner, b.id, b.revision), '본')
  assert.equal(await readFile(original, 'utf8'), '본')
})

test('group export requires exact membership, keeps projects separate and never replaces a directory', async (t) => {
  const { root, temp, room, put, op } = await fixture(t)
  const a = await room.saveText(owner, '보고서', '복사할 내용', '가')
  const [b] = await room.importPaths(owner, [await put('첨부.exe', 'sample')], '가')
  await room.saveText(owner, '비공개', '두 번째 그룹', '나')
  const storage = new RoomStorage(root)
  const refs = new Map([
    [a.id, a.revision],
    [b.id, b.revision]
  ])
  const copy = (target: string) =>
    storage.run(owner, false, (s) => writeGroup(s, root, '가', refs, target))
  await assert.rejects(op('exportGroup', { files: [a, b], group: '가' }), /목록/)
  await assert.rejects(op('exportGroup', { confirmed: true, files: [a], group: '가' }), /바뀌/)
  await assert.rejects(copy(root), /내부/)
  const first = await copy(temp)
  assert.equal(first.count, 2)
  assert.deepEqual((await readdir(join(temp, first.folder))).sort(), ['보고서.md', '첨부.exe.보관'])
  const firstFile = join(temp, first.folder, '보고서.md')
  await writeFile(firstFile, '이전 사본 편집')
  const next = await copy(temp)
  assert.equal(next.folder, first.folder + ' (2)')
  assert.equal(await readFile(firstFile, 'utf8'), '이전 사본 편집')
  assert.equal(await readFile(join(temp, next.folder, '보고서.md'), 'utf8'), '복사할 내용')
  await room.saveText(owner, '새 파일', '추가', '가')
  await assert.rejects(copy(temp), /바뀌/)
})

test('exclusive exports keep exact bytes, enforce format, preserve CRLF and fail cleanly on corruption', async (t) => {
  const { root, temp, room, put, op, saveAs } = await fixture(t)
  const original = await put('비용.txt', '\ufeff하나\r\n둘')
  const big = Buffer.alloc(800_000, 70)
  const [a, b] = await room.importPaths(owner, [original, await put('묶음.bin', big)])
  const updated = await op('edit', { ...reference(a), text: '하나\n둘\n셋' })
  await assert.rejects(saveAs(updated, original), /이미/)
  await assert.rejects(saveAs(updated, join(root, '내부.txt')), /내부/)
  await assert.rejects(saveAs(updated, join(temp, '문서.js')), /확장자/)
  await saveAs(updated, join(temp, '수정.txt'))
  assert.equal(await readFile(original, 'utf8'), '\ufeff하나\r\n둘')
  assert.equal(await readFile(join(temp, '수정.txt'), 'utf8'), '\ufeff하나\r\n둘\r\n셋')
  await assert.rejects(saveAs(b, join(temp, '묶음.bin')), /확장자/)
  await saveAs(b, join(temp, '묶음.bin.보관'))
  assert.deepEqual(await readFile(join(temp, '묶음.bin.보관')), big)
  const db = new DatabaseSync(join(root, (await readdir(root))[0]))
  try {
    db.exec('UPDATE chunks SET bytes=zeroblob(length(bytes))')
  } finally {
    db.close()
  }
  await assert.rejects(room.readText(owner, a.id, updated.revision), /바뀌/)
  await assert.rejects(saveAs(updated, join(temp, '실패.txt')), /바뀌/)
  assert.equal((await readdir(temp)).includes('실패.txt'), false)
})

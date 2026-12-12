import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Workroom } from '../src/main/workroom'
import { RoomStorage } from '../src/main/workroom/storage'
import {
  ROOM_INBOX,
  type RoomFile,
  type RoomGroupPlan,
  type RoomGroupSuggestion
} from '../src/shared/workroom'

const owner = 'organize-example'
const ref = ({ id, revision }: RoomFile) => ({ id, revision })
const move = (file: RoomFile, toGroup: string) => ({ ...ref(file), toGroup })
async function fixture(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'aibo-organize-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const root = join(folder, 'copies')
  const room = new Workroom(root)
  const invoke = <T = RoomFile>(operation: string, args: object = {}) =>
    room.invoke('files:' + operation, { characterId: owner, ...args }) as Promise<T>
  const create = (name: string, group = ROOM_INBOX, body = '보관함 사본') =>
    room.saveText(owner, name, body, group)
  const preview = (...files: ReturnType<typeof move>[]) =>
    invoke<RoomGroupPlan>('previewGroups', { files })
  const apply = (plan: RoomGroupPlan, args: object = {}) =>
    invoke<RoomFile[]>('applyGroups', { ...plan, confirmed: true, ...args })
  const undo = (plan: RoomGroupPlan) =>
    invoke<RoomFile[]>('undoGroups', { ...plan, confirmed: true })
  const list = () => room.list(owner)
  return { room, folder, root, invoke, create, preview, apply, undo, list }
}

test('organization suggestions use local names and kinds only, selected revisions or the entire inbox of one character', async (t) => {
  const { room, folder, create, invoke, list } = await fixture(t)
  const existing = await create('작업.md', '여름 캠페인')
  await create('상위.md', '여름')
  await room.saveText('other', '다른 캐릭터의 사본.md', '외부', '다른 보관함')
  const expected: Record<string, string> = {
    '[겨울] 회의록.hwpx': '겨울',
    '[최종] 영수증.PDF': '정산·회계',
    '2026-12-03 여름 캠페인_보고서.docx': '여름 캠페인',
    '초록_도안.png': '초록',
    '초록-비용.xlsx': '초록',
    'IMG_1046.png': '이미지',
    'IMG_2048.png': '이미지',
    '03-거래명세.csv': '정산·회계',
    '원본.pptx': '발표 자료',
    '목록.tsv': '표와 데이터',
    '복사본.md': '메모',
    '자유.unknown': '기타'
  }
  const privateData = '회의록이나 계약서 본문을 읽어선 안 됩니다'
  const paths = await Promise.all(
    Object.keys(expected).map(async (name) => {
      const path = join(folder, name)
      await writeFile(path, privateData)
      return path
    })
  )
  const imported = await room.importPaths(owner, paths)
  const hidden = await create('지운 사본.txt')
  await invoke('trash', { ...ref(hidden), confirmed: true })
  const before = await list()
  const ideas = await invoke<RoomGroupSuggestion[]>('suggestGroups')
  assert.deepEqual(Object.fromEntries(ideas.map((row) => [row.file.name, row.suggested])), expected)
  assert.ok(ideas.every((row) => row.reason.length && row.file.group === ROOM_INBOX))
  assert.ok(!JSON.stringify(ideas).includes(privateData))
  assert.ok(!JSON.stringify(ideas).includes(folder))
  const explicit = await invoke<RoomGroupSuggestion[]>('suggestGroups', {
    files: [ref(existing), ref(imported[0])]
  })
  assert.deepEqual(
    explicit.map((row) => row.file.id),
    [existing.id, imported[0].id]
  )
  assert.deepEqual(await list(), before)
  await assert.rejects(invoke('suggestGroups', { files: [] }), /선택/)
  await assert.rejects(invoke('suggestGroups', { files: [ref(hidden)] }), /바뀌었/)
  await assert.rejects(
    invoke('suggestGroups', { files: [ref(existing)], characterId: 'other' }),
    /바뀌었/
  )
  await assert.rejects(invoke('suggestGroups', { files: [ref(existing), ref(existing)] }), /두 번/)
  assert.equal(await readFile(paths[0], 'utf8'), privateData)
})

test('edited project destinations preview exact case-insensitive collisions and undo as new revisions', async (t) => {
  const { room, create, invoke, list, preview, apply, undo, root } = await fixture(t)
  const original = await create('자료.MD', '정산', '기존 파일')
  const first = await create('자료.md', ROOM_INBOX, '첫 번째')
  const second = await create('자료.md', '기획', '두 번째')
  const untouched = await create('제외한 파일.md')
  const before = await list()
  const plan = await preview(move(first, ' 정산 '), move(second, '정산'))
  assert.deepEqual(
    plan.moves.map((m) => m.toName),
    ['자료 (2).md', '자료 (3).md']
  )
  assert.deepEqual(await list(), before)
  await assert.rejects(apply(plan, { confirmed: false }), /먼저 확인/)
  await assert.rejects(apply(plan, { token: '' }), /다시 확인/)
  await assert.rejects(apply(plan, { characterId: 'other' }), /다시 확인/)
  await assert.rejects(apply(plan, { moves: plan.moves.slice(0, 1) }), /다시 확인/)
  await assert.rejects(
    apply(plan, { moves: plan.moves.map((m) => ({ ...m, toGroup: '다른 이름' })) }),
    /다시 확인/
  )
  const saved = await apply(plan)
  assert.deepEqual(
    saved.map((f) => [f.name, f.revision, f.group, f.change]),
    [
      ['자료 (2).md', 2, '정산', 'organize'],
      ['자료 (3).md', 2, '정산', 'organize']
    ]
  )
  assert.equal(await room.readText(owner, first.id, 2), '첫 번째')
  await assert.rejects(apply(plan), /바뀌었/)
  const restored = await undo(plan)
  assert.deepEqual(
    restored.map((f) => [f.name, f.group, f.change, f.revision]),
    [
      ['자료.md', ROOM_INBOX, 'restore', 3],
      ['자료.md', '기획', 'restore', 3]
    ]
  )
  assert.equal(await room.readText(owner, second.id, 3), '두 번째')
  await assert.rejects(undo(plan), /바뀌었/)
  const files = await list()
  for (const file of [untouched, original])
    assert.deepEqual(
      files.find((item) => item.id === file.id),
      file
    )
  const history = await invoke<RoomFile[]>('history', ref(restored[0]))
  assert.deepEqual(
    history.map((f) => f.change),
    ['restore', 'organize', 'create']
  )
  const reopened = new Workroom(root)
  const onceMore = (await reopened.invoke('files:restore', {
    characterId: owner,
    ...ref(restored[0]),
    version: 2
  })) as RoomFile
  assert.equal(onceMore.name, '자료 (2).md')
  assert.equal(onceMore.revision, 4)
  assert.equal(await reopened.readText(owner, first.id, 4), '첫 번째')
})

test('a swap reserves both sources and cannot overwrite later edits, new siblings or stale copies', async (t) => {
  const { create, preview, apply, undo, list, invoke } = await fixture(t)
  const first = await create('기록.md', '가', '가')
  const second = await create('기록.md', '나', '나')
  const swap = await preview(move(first, '나'), move(second, '가'))
  const result = await apply(swap)
  assert.deepEqual(
    result.map((f) => [f.name, f.group]),
    [
      ['기록.md', '나'],
      ['기록.md', '가']
    ]
  )
  const restored = await undo(swap)
  const conflict = await preview(move(restored[0], '다'), move(restored[1], '라'))
  await create('기록.md', '라')
  const before = await list()
  await assert.rejects(apply(conflict), /다시 확인/)
  assert.deepEqual(await list(), before)
  const newPlan = await preview(move(restored[0], '다'), move(restored[1], '라'))
  await invoke('edit', { ...ref(restored[1]), text: '다른 창의 편집' })
  const afterEdit = await list()
  await assert.rejects(apply(newPlan), /바뀌었/)
  assert.deepEqual(await list(), afterEdit)
  const live = await preview(move(restored[0], '다'))
  await apply(live)
  await create('기록.md', '가')
  const beforeUndo = await list()
  await assert.rejects(undo(live), /이전 위치/)
  assert.deepEqual(await list(), beforeUndo)
})

test('invalid destinations and a database failure on the last change leave the whole operation untouched', async (t) => {
  const { create, preview, list, root, apply } = await fixture(t)
  const first = await create('하나.md'),
    second = await create('둘.md')
  const before = await list()
  for (const value of [
    ROOM_INBOX,
    '',
    ' ',
    '.',
    '..',
    '../escape',
    '하위\\경로',
    '개행\n',
    '\u202e',
    '아'.repeat(71)
  ]) {
    await assert.rejects(preview(move(first, '목표'), move(second, value)), /프로젝트/)
  }
  await assert.rejects(preview(move(first, '목표'), move(first, '다른 목표')), /두 번/)
  const plan = await preview(move(first, '하나'), move(second, '둘'))
  const db = new DatabaseSync(join(root, (await readdir(root))[0]))
  try {
    db.exec(
      "CREATE TRIGGER reject_second BEFORE INSERT ON versions WHEN NEW.folder='둘' BEGIN SELECT RAISE(ABORT, 'fake error'); END"
    )
  } finally {
    db.close()
  }
  await assert.rejects(apply(plan), /처리하지 못/)
  assert.deepEqual(await list(), before)
})

test('one full inbox can span multiple drop batches without load or approval truncation', async (t) => {
  const { root, invoke, preview, apply, undo } = await fixture(t)
  const files = await new RoomStorage(root).run(owner, true, async (session) => {
    const object = await session.put(1, Buffer.from('x'))
    const files: RoomFile[] = []
    for (let i = 0; i < 125; i++)
      files.push(await session.record(null, object, '일정_' + i + '.txt', ROOM_INBOX, 'import'))
    return files
  })
  const suggestions = await invoke<RoomGroupSuggestion[]>('suggestGroups')
  assert.equal(suggestions.length, 125)
  const plan = await preview(...files.map((file) => move(file, '일정 관리')))
  assert.equal((await apply(plan)).length, 125)
  assert.ok((await undo(plan)).every((file) => file.revision === 3 && file.group === ROOM_INBOX))
})

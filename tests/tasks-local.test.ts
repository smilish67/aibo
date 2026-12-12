import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Tasks } from '../src/main/tasks'
import {
  isTaskMutation,
  newTaskColumns,
  type TaskDraft,
  type TaskItem,
  type TaskWorkspace
} from '../src/shared/tasks'

const get = (t: Tasks) => t.invoke('tasks:get', {}) as Promise<TaskWorkspace>
const ref = (x: { id: string; rev: number }) => ({ id: x.id, rev: x.rev })
function draft(w: TaskWorkspace, title = '동네 산책', extra: Partial<TaskDraft> = {}): TaskDraft {
  return {
    board: w.board,
    column: w.boards.find((b) => b.id === w.board)!.columns[0].id,
    title,
    notes: '',
    priority: 'none',
    checks: [],
    ...extra
  }
}
const save = (t: Tasks, d: TaskDraft, old?: TaskItem) =>
  t.invoke('tasks:save', { draft: d, original: old && ref(old) }) as Promise<TaskItem>

test('a reviewed destination must still be active under the same name when adding a ticket', async () => {
  const t = new Tasks(':memory:')
  try {
    const first = await get(t)
    const b = first.boards[0]
    const expectedProject = await t.invoke('tasks:destination')
    assert.deepEqual(expectedProject, { id: b.id, name: b.name })
    assert.equal(isTaskMutation('tasks:destination'), false)
    await assert.rejects(t.invoke('tasks:destination', { board: b.id }))
    const request = {
      title: '검토 중인 새 제안',
      approved: true,
      requestId: randomUUID(),
      expectedProject
    }
    await t.invoke('tasks:boardSave', {
      name: '다른 프로젝트',
      color: 1,
      columns: newTaskColumns()
    })
    const second = await t.invoke('tasks:destination', {})
    assert.notEqual(expectedProject.id, second.id)
    await assert.rejects(t.invoke('tasks:createBrief', request), /프로젝트가 바뀌었어요/)
    await t.invoke('tasks:boardSave', {
      original: ref(b),
      name: '이름을 바꾼 프로젝트',
      color: 1,
      columns: b.columns
    })
    await assert.rejects(t.invoke('tasks:createBrief', request), /프로젝트가 바뀌었어요/)
    assert.deepEqual(await t.invoke('tasks:listBrief'), [])
    const confirmed = { ...request, expectedProject: await t.invoke('tasks:destination') }
    const added = await t.invoke('tasks:createBrief', confirmed)
    await t.invoke('tasks:choose', { board: second.id })
    assert.deepEqual(await t.invoke('tasks:createBrief', confirmed), added)
    assert.equal((await get(t)).tasks.length, 0)
    assert.deepEqual(await t.invoke('tasks:listBrief'), [added])
  } finally {
    t.close()
  }
})

test('stale completion rejects the same title after edits, and approval replay cannot complete a later revision', async () => {
  const t = new Tasks(':memory:')
  try {
    const w = await get(t)
    const item = await save(t, draft(w, '할 일 검토', { due: '2027-09-10', assignee: 'first' }))
    const reviewed = (await t.invoke('tasks:search', { query: item.title, limit: 1 }))[0]
    assert.equal(reviewed.rev, item.rev)
    assert.equal((await t.invoke('tasks:summary'))[0].rev, item.rev)
    assert.equal((await t.invoke('tasks:listBrief'))[0].rev, item.rev)
    const request = {
      id: item.id,
      title: item.title,
      approved: true,
      requestId: randomUUID(),
      expectedRev: reviewed.rev
    }
    const revised = await save(
      t,
      draft(w, item.title, { due: '2028-01-02', assignee: 'second', notes: '범위 확대' }),
      item
    )
    await assert.rejects(t.invoke('tasks:finishBrief', request), /바뀐 할 일/)
    await assert.rejects(t.invoke('tasks:finishBrief', { ...request, expectedRev: 0 }))
    assert.deepEqual((await get(t)).tasks, [revised])
    const confirmed = { ...request, expectedRev: revised.rev }
    const completed = await t.invoke('tasks:finishBrief', confirmed)
    assert.equal(completed.rev, revised.rev + 1)
    assert.deepEqual(await t.invoke('tasks:finishBrief', confirmed), completed)
    const done = (await get(t)).tasks[0]
    const modified = await save(
      t,
      draft(w, item.title, { column: done.column, notes: '다시 논의' }),
      done
    )
    await assert.rejects(t.invoke('tasks:finishBrief', confirmed), /바뀐 할 일/)
    assert.deepEqual((await get(t)).tasks, [modified])
  } finally {
    t.close()
  }
})

test('local approval, title match, stale replay and idempotent character proposals', async () => {
  const t = new Tasks(':memory:')
  try {
    const request = {
      title: '포스터 다듬기',
      due: '2028-02-29',
      assignee: 'character-1',
      approved: true,
      requestId: randomUUID()
    }
    await assert.rejects(t.invoke('tasks:createBrief', { ...request, approved: false }), /승인/)
    await assert.rejects(t.invoke('tasks:createBrief', { ...request, due: '2027-02-29' }), /날짜/)
    const entry = await t.invoke('tasks:createBrief', request)
    assert.deepEqual(await t.invoke('tasks:createBrief', request), entry)
    await assert.rejects(t.invoke('tasks:createBrief', { ...request, title: '다른 제목' }), /다른/)
    assert.deepEqual(await t.invoke('tasks:listBrief'), [entry])
    assert.equal(entry.assignee, request.assignee)
    assert.equal(entry.due, request.due)
    const finish = { id: entry.id, title: entry.title, approved: true, requestId: randomUUID() }
    await assert.rejects(t.invoke('tasks:finishBrief', { ...finish, title: '제목이 바뀜' }), /바뀐/)
    await assert.rejects(t.invoke('tasks:finishBrief', { ...finish, approved: false }), /승인/)
    const done = await t.invoke('tasks:finishBrief', finish)
    assert.equal(done.done, true)
    assert.deepEqual(await t.invoke('tasks:finishBrief', finish), done)
    assert.deepEqual(await t.invoke('tasks:listBrief'), [])
    assert.deepEqual(await t.invoke('tasks:summary'), [])
    assert.equal((await t.invoke('tasks:search', { query: '포스터', limit: 4 }))[0].done, true)
    await assert.rejects(
      t.invoke('tasks:finishBrief', { ...finish, requestId: randomUUID() }),
      /이미/
    )
    assert.ok(
      isTaskMutation('tasks:finishBrief') &&
        isTaskMutation('tasks:planeCommit') &&
        !isTaskMutation('tasks:planeRead')
    )
  } finally {
    t.close()
    t.close()
  }
  await assert.rejects(t.invoke('tasks:get', {}), /닫힌/)
})

test('editable boards, drag target, order, version, archive and permanent deletion', async () => {
  const t = new Tasks(':memory:')
  try {
    const w = await get(t)
    const b = w.boards[0]
    const first = await save(t, draft(w, '정리'))
    const second = await save(t, draft(w, '확인'))
    const moved = (await t.invoke('tasks:move', {
      ...ref(second),
      column: first.column,
      before: first.id
    })) as TaskItem
    assert.deepEqual(
      (await get(t)).tasks.map((x) => x.id),
      [second.id, first.id]
    )
    await assert.rejects(t.invoke('tasks:move', { ...ref(second), column: first.column }), /바뀐/)
    const edited = await save(t, draft(w, '확인하기'), moved)
    const boardInput = { name: '작은 전시', original: ref(b), color: 2, columns: b.columns }
    await assert.rejects(
      t.invoke('tasks:boardSave', { ...boardInput, columns: b.columns.slice(1) }),
      /없앨 열/
    )
    await assert.rejects(
      t.invoke('tasks:boardSave', { ...boardInput, columns: [...b.columns].reverse() }),
      /완료 열/
    )
    const extra = { id: randomUUID(), name: '의견 받기' }
    const updated = (await t.invoke('tasks:boardSave', {
      ...boardInput,
      columns: [...b.columns.slice(0, -1), extra, b.columns.at(-1)]
    })) as TaskWorkspace
    assert.equal(updated.boards[0].columns.length, 4)
    await assert.rejects(t.invoke('tasks:boardSave', boardInput), /프로젝트가/)
    assert.equal((await t.invoke('tasks:search', { query: '작은 전시', limit: 3 })).length, 2)
    await assert.rejects(
      t.invoke('tasks:boardSave', { name: ' 작은 전시 ', color: 3, columns: newTaskColumns() }),
      /같은 이름/
    )
    const another = (await t.invoke('tasks:boardSave', {
      name: '둘째',
      color: 3,
      columns: newTaskColumns()
    })) as TaskWorkspace
    const other = another.boards.at(-1)!
    const transitioned = await save(t, draft(another, '확인하기'), edited)
    assert.equal(
      ((await t.invoke('tasks:get', { task: edited.id })) as TaskWorkspace).board,
      other.id
    )
    await assert.rejects(
      t.invoke('tasks:move', { ...ref(transitioned), column: extra.id }),
      /프로젝트가/
    )
    await assert.rejects(t.invoke('tasks:delete', { ...ref(transitioned), approved: true }), /보관/)
    const archived = (await t.invoke('tasks:archive', {
      ...ref(transitioned),
      archived: true
    })) as TaskItem
    assert.deepEqual(
      (await t.invoke('tasks:summary')).map((x) => x.id),
      [first.id]
    )
    await assert.rejects(t.invoke('tasks:boardRemove', ref(other)), /빈 프로젝트/)
    await assert.rejects(t.invoke('tasks:delete', { ...ref(archived), approved: false }))
    const restored = (await t.invoke('tasks:archive', {
      ...ref(archived),
      archived: false
    })) as TaskItem
    const archivedAgain = (await t.invoke('tasks:archive', {
      ...ref(restored),
      archived: true
    })) as TaskItem
    await t.invoke('tasks:delete', { ...ref(archivedAgain), approved: true })
    await t.invoke('tasks:boardRemove', ref(other))
    assert.equal((await get(t)).board, b.id)
    await assert.rejects(t.invoke('tasks:boardRemove', ref(updated.boards[0])), /하나 이상/)
  } finally {
    t.close()
  }
})

test('offline search, due order, 12 suggestions, 500 unfinished and no renderer metadata leakage', async () => {
  const t = new Tasks(':memory:')
  try {
    const w = await get(t)
    for (let i = 0; i < 501; i++) await save(t, draft(w, '일상 ' + i))
    const important = await save(
      t,
      draft(w, '중요', {
        priority: 'high',
        due: '2027-01-02',
        notes: '카페',
        checks: [{ text: '발표장 확인', done: false }]
      })
    )
    const first = await save(t, draft(w, '먼저', { priority: 'high', due: '2027-01-01' }))
    const summary = await t.invoke('tasks:summary')
    assert.equal(summary.length, 12)
    assert.deepEqual(
      summary.slice(0, 2).map((x) => x.id),
      [first.id, important.id]
    )
    assert.equal((await t.invoke('tasks:listBrief')).length, 500)
    const hits = await t.invoke('tasks:search', {
      query: '발표장  확인'.normalize('NFD'),
      limit: 2
    })
    assert.equal(hits[0].id, important.id)
    assert.equal('checks' in hits[0], false)
    assert.equal((await t.invoke('tasks:search', { query: '%', limit: 4 })).length, 0)
    await assert.rejects(save(t, draft(w, '잘못된 날짜', { due: '2027-02-30' })))
    await assert.rejects(save(t, draft(w, '할 일', { column: randomUUID() })))
  } finally {
    t.close()
  }
})

test('reopen synthetic profile and restore task order, project, view and checklist', async () => {
  const root = mkdtempSync(join(tmpdir(), 'aibo-tasks-local-'))
  try {
    const first = new Tasks(root)
    const w = await get(first)
    await first.invoke('tasks:choose', { board: w.board, layout: 'list' })
    const item = await save(
      first,
      draft(w, '목록 유지', { checks: [{ text: '검토', done: true }] })
    )
    first.close()
    const next = new Tasks(root)
    try {
      const saved = await get(next)
      assert.equal(saved.layout, 'list')
      assert.deepEqual(saved.tasks, [item])
    } finally {
      next.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Sekai selected ticket copy validates active board, reserves receipts and never overwrites user changes', async () => {
  const t = new Tasks(':memory:')
  try {
    const w = await get(t)
    const b = w.boards[0]
    const args = {
      requestId: 'sekai_' + 'c'.repeat(64),
      board: b.id,
      revision: b.rev,
      column: b.columns[1].id,
      title: '동네 산책',
      due: '2027-02-27',
      assignee: 'fox'
    }
    assert.equal(t.personalCopy(args.requestId), undefined)
    assert.throws(() => t.copyPersonal({ ...args, revision: 2 }), /프로젝트/)
    assert.throws(() => t.copyPersonal({ ...args, column: randomUUID() }), /프로젝트/)
    await t.invoke('tasks:boardSave', {
      name: '다른 프로젝트',
      color: 1,
      columns: newTaskColumns()
    })
    assert.throws(() => t.copyPersonal(args), /프로젝트/)
    await t.invoke('tasks:choose', { board: b.id })
    await save(t, draft(w, args.title))
    await assert.rejects(t.invoke('tasks:copyPersonal', args), /지원하지/)
    await assert.rejects(
      t.invoke('tasks:createBrief', {
        title: args.title,
        requestId: args.requestId,
        approved: true
      })
    )
    const item = t.copyPersonal(args)
    assert.equal(item.column, args.column)
    assert.equal(item.due, args.due)
    assert.equal(item.assignee, args.assignee)
    assert.deepEqual(t.copyPersonal(args), item)
    assert.deepEqual(t.personalCopy(args.requestId), item)
    assert.throws(() => t.copyPersonal({ ...args, title: '다른 일' }), /바뀐/)
    const archived = (await t.invoke('tasks:archive', { ...ref(item), archived: true })) as TaskItem
    assert.throws(() => t.copyPersonal(args), /바뀐/)
    assert.equal(t.personalCopy(args.requestId)?.archived, true)
    await t.invoke('tasks:delete', { ...ref(archived), approved: true })
    assert.throws(() => t.copyPersonal(args), /찾지 못/)
    assert.equal((await get(t)).tasks.length, 1)
  } finally {
    t.close()
  }
})

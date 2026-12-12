import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  completed,
  newTaskColumns,
  normalizeTask,
  taskColors,
  taskPriorities,
  taskTerms,
  type TaskWorkspace,
  type TaskBoard,
  type TaskDestination,
  type TaskBrief,
  type TaskItem
} from '../../shared/tasks'
import { day, draft, id, parse, rev, title, uuid, TaskError } from './schema'

const ref = { id: uuid, rev }
const save = z.strictObject({ draft, original: z.strictObject(ref).optional() })
const move = z.strictObject({ ...ref, column: uuid, before: uuid.optional() })
const boardSave = z.strictObject({
  original: z.strictObject(ref).optional(),
  name: title.max(48),
  color: z
    .number()
    .int()
    .min(0)
    .max(taskColors.length - 1),
  columns: z
    .array(z.strictObject({ id: uuid, name: title.max(24) }))
    .min(2)
    .max(10)
})
const approval = {
  approved: z.literal(true),
  requestId: id.refine((v) => !v.startsWith('sekai_')).optional()
}
const copyId = z.string().regex(/^sekai_[a-f0-9]{64}$/)
const personalInput = z.strictObject({
  requestId: copyId,
  board: uuid,
  revision: rev,
  column: uuid,
  title: title.max(180),
  due: day.optional(),
  assignee: id
})
export type PersonalInput = z.infer<typeof personalInput>
const addBrief = z.strictObject({
  ...approval,
  title,
  due: day.optional(),
  assignee: id.optional(),
  expectedProject: z.strictObject({ id: uuid, name: title.max(48) }).optional()
})
const finishBrief = z.strictObject({
  ...approval,
  id: uuid,
  title: z.string().min(1).max(255),
  expectedRev: rev.optional()
})
const changed = '다른 곳에서 바뀐 할 일이에요. 새로고침하고 확인해 주세요.'
const changedBoard = '프로젝트가 바뀌었어요. 새로고침하고 다시 확인해 주세요.'
function checkDestination(actual: TaskBoard, reviewed?: TaskDestination) {
  if (reviewed && (actual.id !== reviewed.id || actual.name !== reviewed.name))
    throw new TaskError(changedBoard)
}

export class LocalTasks {
  private db: DatabaseSync
  constructor(root: string) {
    if (root !== ':memory:') mkdirSync(root, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(root === ':memory:' ? root : join(root, 'tasks.sqlite'))
    this.db.exec(`
      PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS prefs(k TEXT PRIMARY KEY,v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks(
        id TEXT PRIMARY KEY,board TEXT NOT NULL,lane TEXT NOT NULL,position INTEGER NOT NULL,
        archived INTEGER NOT NULL,done INTEGER NOT NULL,rank INTEGER NOT NULL,
        due TEXT NOT NULL,updated INTEGER NOT NULL,terms TEXT NOT NULL,value TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS lanes ON tasks(board,lane,position);
      CREATE INDEX IF NOT EXISTS recent ON tasks(archived,done,rank,due);
      CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,signature TEXT NOT NULL,task TEXT NOT NULL);`)
    if (this.readPref('format') !== '1' && this.readPref('format') !== undefined) {
      this.db.close()
      throw new TaskError('더 최신 버전의 아이보에서 만든 할 일 목록이에요.')
    }
    this.tx(() => {
      if (this.readPref('format') === undefined) {
        const b = {
          id: randomUUID(),
          rev: 1,
          name: '내 할 일',
          color: 0,
          columns: newTaskColumns()
        }
        this.putBoard(b)
        this.writePref('format', '1')
        this.writePref('active', b.id)
      }
    })
  }
  close() {
    this.db.close()
  }
  readPref(key: string) {
    return this.db.prepare('SELECT v FROM prefs WHERE k=?').get(key)?.v as string | undefined
  }
  writePref(key: string, value: string) {
    this.db.prepare('INSERT OR REPLACE INTO prefs(k,v) VALUES (?,?)').run(key, value)
  }
  dropPref(key: string) {
    this.db.prepare('DELETE FROM prefs WHERE k=?').run(key)
  }
  private tx<T>(action: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw e
    }
  }
  private boards(): TaskBoard[] {
    return this.db
      .prepare('SELECT value FROM boards ORDER BY rowid')
      .all()
      .map((r) => JSON.parse(r.value as string))
  }
  private putBoard(b: TaskBoard) {
    this.db
      .prepare('INSERT INTO boards VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(b.id, JSON.stringify(b))
  }
  private board(key = this.readPref('active'), expected?: number): TaskBoard {
    const b = this.boards().find((b) => b.id === key)
    if (!b || (expected !== undefined && b.rev !== expected)) throw new TaskError(changedBoard)
    return b
  }
  private task(key: string, expected?: number): TaskItem {
    const record = this.db.prepare('SELECT value FROM tasks WHERE id=?').get(key)
    if (!record) throw new TaskError('할 일을 찾지 못했어요. 새로고침해 주세요.')
    const item = JSON.parse(record.value as string) as TaskItem
    if (expected !== undefined && item.rev !== expected) throw new TaskError(changed)
    return item
  }
  private workspace(b = this.board()): TaskWorkspace {
    return {
      board: b.id,
      boards: this.boards(),
      layout: this.readPref('layout') === 'list' ? 'list' : 'board',
      tasks: this.db
        .prepare('SELECT value FROM tasks WHERE board=? ORDER BY position,rowid')
        .all(b.id)
        .map((r) => JSON.parse(r.value as string))
    }
  }
  private putTask(item: TaskItem, previous?: TaskItem, before?: string, append = false): TaskItem {
    const b = this.board(item.board)
    if (!b.columns.some((c) => c.id === item.column)) throw new TaskError(changedBoard)
    if (!previous || previous.board !== b.id) {
      const count = this.db.prepare('SELECT count(*) AS n FROM tasks WHERE board=?').get(b.id)
      if (Number(count?.n) >= 1000)
        throw new TaskError(
          '한 프로젝트에는 보관한 항목을 포함해 1,000개까지 넣을 수 있어요. 새 프로젝트를 만들어 주세요.'
        )
    }
    let position: number | undefined
    if (before) {
      const target = this.task(before)
      if (
        target.id === item.id ||
        target.archived ||
        target.board !== b.id ||
        target.column !== item.column
      )
        throw new TaskError(changed)
      position = Number(
        this.db.prepare('SELECT position FROM tasks WHERE id=?').get(before)?.position
      )
      this.db
        .prepare('UPDATE tasks SET position=position+1 WHERE board=? AND lane=? AND position>=?')
        .run(b.id, item.column, position)
    } else if (
      !append &&
      previous &&
      previous.board === item.board &&
      previous.column === item.column &&
      !previous.archived
    ) {
      position = Number(
        this.db.prepare('SELECT position FROM tasks WHERE id=?').get(item.id)?.position
      )
    }
    position ??= Number(
      this.db
        .prepare('SELECT coalesce(max(position),0)+1 AS n FROM tasks WHERE board=? AND lane=?')
        .get(b.id, item.column)?.n
    )
    this.db
      .prepare('INSERT OR REPLACE INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        item.id,
        b.id,
        item.column,
        position,
        +item.archived,
        +completed(b, item),
        taskPriorities.indexOf(item.priority),
        item.due ?? '9999-12-31',
        item.updated,
        taskTerms(item),
        JSON.stringify(item)
      )
    return item
  }
  private brief(item: TaskItem, b: TaskBoard): TaskBrief {
    const lane = b.columns.find((c) => c.id === item.column)?.name
    const sample = item.notes.split(/\r?\n/)[0] || item.checks.find((c) => !c.done)?.text
    const excerpt = [b.name, lane, sample].filter(Boolean).join(' · ')
    return {
      id: item.id,
      rev: item.rev,
      title: item.title,
      excerpt: Array.from(excerpt).slice(0, 160).join(''),
      ...(item.due && { due: item.due }),
      ...(item.assignee && { assignee: item.assignee }),
      done: completed(b, item)
    }
  }
  /** Counts are sufficient for a workspace reminder. Never collect titles or open Plane. */
  deadlines(day: string) {
    const row = this.db
      .prepare(
        'SELECT count(*) total,sum(due=?) today FROM tasks WHERE archived=0 AND done=0 AND due<=?'
      )
      .get(day, day)!
    return { today: Number(row.today ?? 0), late: Number(row.total) - Number(row.today ?? 0) }
  }
  private search(op: string, data: unknown): TaskBrief[] {
    const open = op !== 'tasks:search'
    const { query, limit } = open
      ? { query: '', limit: op === 'tasks:summary' ? 12 : 500 }
      : parse(
          z.strictObject({ query: z.string().max(512), limit: z.number().int().min(1).max(500) }),
          data
        )
    const term = normalizeTask(query)
    const boards = this.boards()
    const matching = boards.filter((b) => normalizeTask(b.name).includes(term)).map((b) => b.id)
    const params = term ? [term, ...matching] : []
    const clause = term
      ? 'AND (instr(terms,?)>0' +
        (matching.length ? ' OR board IN (' + matching.map(() => '?').join(',') + ')' : '') +
        ')'
      : ''
    return this.db
      .prepare(
        `SELECT value FROM tasks WHERE archived=0 ${open ? 'AND done=0' : ''} ${clause}
      ORDER BY done,rank,due,updated DESC,rowid DESC LIMIT ?`
      )
      .all(...params, limit)
      .map((row) => {
        const item = JSON.parse(row.value as string) as TaskItem
        return this.brief(
          item,
          boards.find((b) => b.id === item.board)!
        )
      })
  }
  /** For Sekai's local import transaction only. Never route through renderer IPC. */
  personalCopy(requestId: string): TaskItem | undefined {
    const receipt = this.db
      .prepare('SELECT task FROM approvals WHERE id=?')
      .get(parse(copyId, requestId))
    return receipt ? this.task(String(receipt.task)) : undefined
  }
  copyPersonal(data: PersonalInput): TaskItem {
    const input = parse(personalInput, data)
    const signature = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    return this.tx(() => {
      const saved = this.personalCopy(input.requestId)
      if (saved) {
        const receipt = this.db
          .prepare('SELECT signature FROM approvals WHERE id=?')
          .get(input.requestId)
        if (receipt?.signature !== signature || saved.rev !== 1 || saved.archived)
          throw new TaskError(changed)
        return saved
      }
      const b = this.board(input.board, input.revision)
      if (this.readPref('active') !== b.id || !b.columns.some((c) => c.id === input.column))
        throw new TaskError(changedBoard)
      const now = Date.now()
      const result = this.putTask({
        id: randomUUID(),
        rev: 1,
        board: b.id,
        column: input.column,
        title: input.title,
        assignee: input.assignee,
        due: input.due,
        priority: 'none',
        notes: '',
        checks: [],
        created: now,
        updated: now,
        archived: false
      })
      this.db
        .prepare('INSERT INTO approvals VALUES(?,?,?)')
        .run(input.requestId, signature, result.id)
      return this.task(result.id)
    })
  }
  private approve(value: z.infer<typeof addBrief> | z.infer<typeof finishBrief>): TaskBrief {
    const { requestId } = value
    const signature = createHash('sha256').update(JSON.stringify(value)).digest('hex')
    if (requestId) {
      const r = this.db.prepare('SELECT signature,task FROM approvals WHERE id=?').get(requestId)
      if (r) {
        if (r.signature !== signature) throw new TaskError('이미 다른 할 일에 사용한 승인입니다.')
        const task = this.task(String(r.task))
        const b = this.board(task.board)
        if (task.archived || task.title !== value.title || ('id' in value && !completed(b, task)))
          throw new TaskError(changed)
        // A retry may arrive after the board committed but before the chat did.
        // A completed item advances exactly one version from the reviewed item.
        if ('id' in value) {
          if (value.expectedRev !== undefined && task.rev !== value.expectedRev + 1)
            throw new TaskError(changed)
        } else checkDestination(b, value.expectedProject)
        return this.brief(task, b)
      }
    }
    const now = Date.now()
    let saved: TaskItem
    if ('id' in value) {
      const item = this.task(value.id, value.expectedRev)
      if (item.archived || item.title !== value.title) throw new TaskError(changed)
      const b = this.board(item.board)
      if (completed(b, item)) throw new TaskError('이미 완료한 할 일이에요.')
      saved = this.putTask(
        { ...item, column: b.columns.at(-1)!.id, rev: item.rev + 1, updated: now },
        item
      )
    } else {
      const b = this.board()
      checkDestination(b, value.expectedProject)
      saved = this.putTask({
        id: randomUUID(),
        rev: 1,
        board: b.id,
        column: b.columns[0].id,
        title: value.title,
        notes: '',
        priority: 'none',
        checks: [],
        due: value.due,
        assignee: value.assignee,
        archived: false,
        created: now,
        updated: now
      })
    }
    if (requestId)
      this.db.prepare('INSERT INTO approvals VALUES(?,?,?)').run(requestId, signature, saved.id)
    const stored = this.task(saved.id)
    const brief = this.brief(stored, this.board(stored.board))
    if (brief.done !== 'id' in value) throw new TaskError(changed)
    return brief
  }
  invoke(
    op: string,
    data: unknown
  ): TaskWorkspace | TaskBrief | TaskBrief[] | TaskItem | TaskDestination | undefined {
    if (['tasks:search', 'tasks:summary', 'tasks:listBrief'].includes(op))
      return this.search(op, data)
    if (op === 'tasks:destination') {
      parse(z.strictObject({}), data ?? {})
      const { id, name } = this.board()
      return { id, name }
    }
    if (op === 'tasks:get') {
      const { task, board } = parse(
        z.strictObject({ task: uuid.optional(), board: uuid.optional() }),
        data ?? {}
      )
      return this.workspace(this.board(task ? this.task(task).board : board))
    }
    return this.tx(() => {
      switch (op) {
        case 'tasks:choose': {
          const choice = parse(
            z.strictObject({ board: uuid, layout: z.enum(['list', 'board']).optional() }),
            data
          )
          const b = this.board(choice.board)
          this.writePref('active', b.id)
          if (choice.layout) this.writePref('layout', choice.layout)
          return this.workspace(b)
        }
        case 'tasks:createBrief':
          return this.approve(
            parse(addBrief, data, '할 일을 추가하려면 제목과 날짜를 확인하고 승인해 주세요.')
          )
        case 'tasks:finishBrief':
          return this.approve(parse(finishBrief, data, '완료할 할 일을 확인하고 승인해 주세요.'))
        case 'tasks:boardSave': {
          const { original, name, color, columns } = parse(
            boardSave,
            data,
            '프로젝트 이름과 2~10개의 열 이름을 적어 주세요.'
          )
          const old = original && this.board(original.id, original.rev)
          const boards = this.boards()
          if (!old && boards.length >= 48)
            throw new TaskError('프로젝트는 48개까지 만들 수 있어요.')
          if (boards.some((b) => b.id !== old?.id && normalizeTask(b.name) === normalizeTask(name)))
            throw new TaskError('같은 이름의 프로젝트가 있어요.')
          if (
            new Set(columns.map((c) => normalizeTask(c.name))).size !== columns.length ||
            new Set(columns.map((c) => c.id)).size !== columns.length
          )
            throw new TaskError('열 이름을 서로 다르게 정해 주세요.')
          if (old) {
            if (old.columns.at(-1)!.id !== columns.at(-1)!.id)
              throw new TaskError('완료 열은 마지막에 남겨 주세요.')
            const used = this.db
              .prepare('SELECT DISTINCT lane FROM tasks WHERE board=?')
              .all(old.id)
            if (used.some((lane) => !columns.some((c) => c.id === lane.lane)))
              throw new TaskError(
                '없앨 열의 할 일을 먼저 옮겨 주세요. 보관한 항목도 확인해 주세요.'
              )
          }
          const b = { id: old?.id ?? randomUUID(), rev: (old?.rev ?? 0) + 1, name, color, columns }
          this.putBoard(b)
          this.writePref('active', b.id)
          return this.workspace(b)
        }
        case 'tasks:boardRemove': {
          const { id, rev } = parse(z.strictObject(ref), data)
          this.board(id, rev)
          const other = this.boards().find((b) => b.id !== id)
          if (!other) throw new TaskError('프로젝트는 하나 이상 남겨 주세요.')
          if (this.db.prepare('SELECT 1 FROM tasks WHERE board=? LIMIT 1').get(id))
            throw new TaskError('빈 프로젝트만 삭제할 수 있어요. 보관한 항목도 확인해 주세요.')
          this.db.prepare('DELETE FROM boards WHERE id=?').run(id)
          if (this.readPref('active') === id) this.writePref('active', other.id)
          return this.workspace()
        }
        case 'tasks:save': {
          const { draft, original } = parse(
            save,
            data,
            '제목과 마감일, 체크리스트를 확인해 주세요.'
          )
          const previous = original && this.task(original.id, original.rev)
          if (previous?.archived) throw new TaskError('보관한 할 일은 먼저 복원해 주세요.')
          const now = Date.now()
          return this.putTask(
            {
              ...draft,
              id: previous?.id ?? randomUUID(),
              rev: (previous?.rev ?? 0) + 1,
              created: previous?.created ?? now,
              updated: now,
              archived: false
            },
            previous
          )
        }
        case 'tasks:move': {
          const { id, rev, column, before } = parse(move, data)
          const item = this.task(id, rev)
          if (item.archived) throw new TaskError(changed)
          const next = { ...item, column, updated: Date.now(), rev: item.rev + 1 }
          return this.putTask(next, item, before, true)
        }
        case 'tasks:archive': {
          const { id, rev, archived } = parse(
            z.strictObject({ ...ref, archived: z.boolean() }),
            data
          )
          const item = this.task(id, rev)
          if (item.archived === archived) throw new TaskError(changed)
          return this.putTask({ ...item, rev: item.rev + 1, updated: Date.now(), archived }, item)
        }
        case 'tasks:delete': {
          const { id, rev } = parse(z.strictObject({ ...ref, approved: z.literal(true) }), data)
          if (!this.task(id, rev).archived) throw new TaskError('먼저 보관한 다음 삭제해 주세요.')
          this.db.prepare('DELETE FROM tasks WHERE id=?').run(id)
          return undefined
        }
        default:
          throw new TaskError('지원하지 않는 할 일 동작이에요.')
      }
    })
  }
}

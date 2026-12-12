import { blankEvent, dayOf, dayTime, shift, type EventDraft } from '../../../shared/schedule'
import {
  completed,
  normalizeTask,
  priorityLabels,
  taskTerms,
  type TaskBoard,
  type TaskDraft,
  type TaskItem
} from '../../../shared/tasks'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export const ref = (x: { id: string; rev: number }) => ({ id: x.id, rev: x.rev })
export function localDraft(
  b: TaskBoard,
  assignee?: string,
  input = '',
  column = b.columns[0].id
): TaskDraft {
  const [first, ...rest] = input.trim().split(/\r?\n/)
  const title = sliceAtCodeUnitLimit(first, 255)
  return {
    board: b.id,
    column,
    assignee,
    title,
    notes: sliceAtCodeUnitLimit([first.slice(title.length), ...rest].join('\n').trim(), 6000),
    checks: [],
    priority: 'none'
  }
}
export function editable(t: TaskItem): TaskDraft {
  return {
    board: t.board,
    column: t.column,
    title: t.title,
    notes: t.notes,
    checks: t.checks,
    priority: t.priority,
    assignee: t.assignee,
    due: t.due
  }
}
export function taskText(t: TaskItem, b: TaskBoard) {
  return [
    t.title,
    '프로젝트 · ' + b.name + ' / ' + b.columns.find((c) => c.id === t.column)?.name,
    t.due && '마감일 · ' + t.due,
    t.priority !== 'none' && '우선순위 · ' + priorityLabels[t.priority],
    t.notes,
    ...t.checks.map((c) => (c.done ? '[x] ' : '[ ] ') + c.text)
  ]
    .filter(Boolean)
    .join('\n')
}
export function scheduleDraft(
  t: TaskItem,
  b: TaskBoard,
  owner: string,
  zone: string,
  now: number
): EventDraft {
  const day = dayOf(now, zone)
  const date = t.due && t.due > day ? t.due : day
  const event = blankEvent(owner, zone, date)
  const short = sliceAtCodeUnitLimit(t.title, 120)
  return {
    ...event,
    taskId: t.id,
    title: short,
    notes: [
      short !== t.title && t.title,
      '할 일 · ' + b.name,
      t.due && '마감일 · ' + t.due,
      t.notes
    ]
      .filter(Boolean)
      .join('\n'),
    color: b.color
  }
}
export function collaborationDraft(t: TaskItem, b: TaskBoard, zone: string, now: number) {
  const due = t.due && dayTime(t.due, '23:59', zone)
  return {
    brief: sliceAtCodeUnitLimit(taskText(t, b), 12000),
    due: due && due > now ? due : undefined
  }
}
export const initialFilters = { text: '', assignee: '', priority: '', due: '', onlyOpen: false }
export type Filters = typeof initialFilters
export function matchesFilters(t: TaskItem, b: TaskBoard, f: Filters, today: string) {
  if (f.onlyOpen && completed(b, t)) return false
  if (f.assignee && f.assignee !== (t.assignee ?? '*')) return false
  if (f.priority && t.priority !== f.priority) return false
  if (f.text && !taskTerms(t).includes(normalizeTask(f.text))) return false
  switch (f.due) {
    case 'today':
      return t.due === today
    case 'late':
      return !!t.due && t.due < today && !completed(b, t)
    case 'week':
      return !!t.due && t.due >= today && t.due <= shift(today, 6)
    case 'empty':
      return !t.due
    default:
      return true
  }
}
export function relativeDue(due: string, day: string) {
  if (due === day) return '오늘'
  if (due === shift(day, 1)) return '내일'
  return (
    (due.slice(0, 4) !== day.slice(0, 4) ? due.slice(0, 4) + '. ' : '') +
    +due.slice(5, 7) +
    '월 ' +
    +due.slice(8) +
    '일'
  )
}

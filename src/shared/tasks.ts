/** Shared by the local board, weekly schedule and user-reviewed character proposals. */
export const taskMime = 'application/x-aibo-task'
export const taskColors = [
  '#e17448',
  '#408c77',
  '#9071be',
  '#5385c6',
  '#c58c28',
  '#c8658c'
] as const
export const taskPriorities = ['urgent', 'high', 'medium', 'low', 'none'] as const
export type TaskPriority = (typeof taskPriorities)[number]
export const priorityLabels: Record<TaskPriority, string> = {
  urgent: '긴급',
  high: '높음',
  medium: '보통',
  low: '낮음',
  none: '우선순위 없음'
}
export type TaskBrief = {
  id: string
  /** Local results carry the version used to confirm a pending action. */
  rev?: number
  title: string
  excerpt: string
  due?: string
  assignee?: string
  done: boolean
}
export type TaskColumn = { id: string; name: string }
export type TaskBoard = {
  id: string
  rev: number
  name: string
  color: number
  /** The final column always represents completion. Its id is stable across edits. */
  columns: TaskColumn[]
}
export type TaskDestination = Pick<TaskBoard, 'id' | 'name'>
export type TaskDraft = {
  board: string
  column: string
  title: string
  notes: string
  priority: TaskPriority
  due?: string
  assignee?: string
  checks: { text: string; done: boolean }[]
}
export type TaskItem = TaskDraft & {
  id: string
  rev: number
  archived: boolean
  created: number
  updated: number
}
export type TaskWorkspace = {
  boards: TaskBoard[]
  board: string
  tasks: TaskItem[]
  layout: 'board' | 'list'
}
export function completed(board: TaskBoard, task: TaskItem) {
  return board.id === task.board && board.columns.at(-1)?.id === task.column
}
export const normalizeTask = (text: string) =>
  text.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
export function taskTerms(item: TaskDraft) {
  return normalizeTask([item.title, item.notes, ...item.checks.map((x) => x.text)].join(' '))
}
export function newTaskColumns(): TaskColumn[] {
  return ['할 일', '진행 중', '완료'].map((name) => ({ id: crypto.randomUUID(), name }))
}
export function isTaskMutation(op: string): boolean {
  return [
    'tasks:createBrief',
    'tasks:finishBrief',
    'tasks:save',
    'tasks:move',
    'tasks:archive',
    'tasks:delete',
    'tasks:boardSave',
    'tasks:boardRemove',
    'tasks:planeCommit'
  ].includes(op)
}

export type PlaneConnection = {
  origin: string
  workspace: string
  api: 'v1' | 'v2'
  allowCreate: boolean
  allowEdit: boolean
}
export type PlaneInfo = {
  config?: PlaneConnection & { id: string }
  ready: boolean
  remembered: boolean
  canRemember: boolean
}
export type PlaneProject = { id: string; name: string; code: string }
export type PlaneState = { id: string; name: string; group: string; preferred: boolean }
export type PlaneValues = { title: string; priority: TaskPriority; due?: string; state: string }
export type PlaneItem = PlaneValues & { id: string; updated: string; code: string }
export type PlaneCatalog = { token: string; projects: PlaneProject[]; more: boolean }
export type PlaneView = {
  token: string
  project: PlaneProject
  states: PlaneState[]
  items: PlaneItem[]
  more: boolean
  readAt: number
}
export type PlanePreview = {
  token: string
  expires: number
  url: string
  project: PlaneProject
  method: 'POST' | 'PATCH'
  before?: PlaneItem
  after: PlaneValues
  fields: ('title' | 'priority' | 'due' | 'state')[]
}
export type PlaneResult = { item: PlaneItem; view: PlaneView }

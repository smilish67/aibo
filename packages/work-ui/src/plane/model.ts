/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Native issue properties, two-axis patches, named storage scopes and React state.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/utils.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/expanded-issues-storage.ts
 */
import { Priority, type Issue, type IssueState, type Project, type Role } from '@aibo/protocol'
import { useState } from 'react'
import { language, tr } from '@aibo/words'
import type { Person } from '../shared.tsx'

export const groupNames = {
  state: tr('Status'),
  priority: tr('Priority'),
  assignee: tr('Assignees'),
  reporter: tr('Created by'),
  label: tr('Labels'),
  cycle: tr('Cycle'),
  module: tr('Module')
}
export const propNames = {
  key: tr('Number'),
  ...groupNames,
  startDate: tr('Start date'),
  dueDate: tr('Due date'),
  updatedAt: tr('Changed'),
  createdAt: tr('Created'),
  parent: tr('Parent issue')
}
export const filterNames = {
  ...groupNames,
  q: tr('Search'),
  due: tr('Due date'),
  subscription: tr('Follow'),
  archive: tr('Archive§place')
}
export const orderNames = {
  updatedAt: tr('Changed'),
  createdAt: tr('Created'),
  priority: tr('Priority'),
  state: tr('Status'),
  title: tr('Title'),
  dueDate: tr('Due date'),
  startDate: tr('Start date'),
  sequenceId: tr('Number'),
  sortOrder: tr('By hand')
}
export const layouts = {
  list: tr('List'),
  kanban: tr('Kanban'),
  calendar: tr('Calendar§layout'),
  sheet: tr('Table'),
  gantt: tr('Gantt')
}
export const priorities = {
  urgent: tr('Urgent'),
  high: tr('High'),
  medium: tr('Medium'),
  low: tr('Low'),
  none: tr('No priority')
}
export const stateNames = {
  backlog: tr('Backlog'),
  unstarted: tr('To do'),
  started: tr('In progress'),
  check: tr('Please check'),
  completed: tr('Done'),
  cancelled: tr('Cancel')
}
export type Step = keyof typeof stateNames
/** Where an issue stands. What Aibo has done and somebody has yet to look at is a step of its own to
 * whoever reads the list, and still in progress for everything that counts. */
export const stepOf = ({ name, stateGroup }: Pick<IssueState, 'name' | 'stateGroup'>): Step =>
  stateGroup === 'started' && name === stateNames.check ? 'check' : stateGroup
export const keys = <T extends object>(value: T) => Object.keys(value) as (keyof T)[]
export const priorityOptions = Priority.options.map((id) => ({ id, name: priorities[id] }))
export type Group = keyof typeof groupNames | ''
export type Prop = keyof typeof propNames
export type Config = {
  layout: keyof typeof layouts
  group: Group
  subGroup: Group
  order: keyof typeof orderNames
  desc: boolean
  empty: boolean
  properties: Prop[]
  filters: Partial<Record<keyof typeof filterNames, string>>
}
export const defaults: Config = {
  layout: 'list',
  group: 'state',
  subGroup: '',
  order: 'updatedAt',
  desc: true,
  empty: false,
  properties: ['key', 'priority', 'state', 'label', 'dueDate', 'assignee'],
  filters: {}
}
export type View = { id: string; name: string; ownerId: string; locked: boolean; config: Config }
export type Item = Person & {
  color?: string
  startDate?: string
  endDate?: string
  status?: string
  leadId?: string
  description?: string
}
export type Settings = {
  intake: number
  cycles: number
  modules: number
  views: number
  timezone: string
}
export type Library = {
  id: string
  states: IssueState[]
  cycles: Item[]
  modules: Item[]
  labels: Item[]
  settings: Settings
  views: View[]
}
export type Catalog = {
  deviceId: string
  userId: string
  role: Role
  projects: Project[]
  people: Person[]
  libraries: Library[]
}
export type Row = Issue & {
  startDate: string | null
  parentId: string | null
  assigneeIds: string[]
  labelIds: string[]
  links: string[]
  attachments: { id: string; filename: string }[]
  relatedIds: string[]
  sortOrder: number
  archivedAt: string | null
  subscribed: boolean
}
export type Patch = Partial<
  Pick<
    Row,
    | 'title'
    | 'descriptionMd'
    | 'stateId'
    | 'priority'
    | 'assigneeIds'
    | 'labelIds'
    | 'cycleId'
    | 'moduleId'
    | 'startDate'
    | 'dueDate'
    | 'parentId'
    | 'links'
    | 'relatedIds'
    | 'sortOrder'
  >
> & { archived?: boolean; attachmentIds?: string[] }
export type Editor = {
  project: string
  seed?: Patch
  editId?: string
  draftId?: string
  original?: Patch
  fromQuick?: boolean
  accept?: { id: string; done?: () => void }
}
export const validTitle = (value: string) =>
  !value.trim()
    ? tr('Enter a title.')
    : value.length > 255
      ? tr('A title can have up to 255 characters.')
      : ''
export const day = (date = new Date(), timeZone?: string) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone }).format(date)
export const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10)
export function toggle<T>(values: T[], value: T) {
  return values.includes(value) ? values.filter((i) => i !== value) : [...values, value]
}
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function useStored<T>(key: string, fallback: T) {
  const [value, set] = useState<T>(() => read(key, fallback))
  return [
    value,
    (next: T, requireStorage = false) => {
      const stored = persist(key, next)
      if (stored || !requireStorage) set(next)
      return stored
    }
  ] as const
}
const EXPANDED_BLOCKS_STORAGE_KEY = 'list_layout_expanded_issue_blocks'
const MAX_PERSISTED_BLOCKS = 100
export const getExpandedBlockKey = (issueId: string, groupId: string, nestingLevel: number) =>
  JSON.stringify([issueId, groupId, nestingLevel])
function readExpandedBlockKeys(scope: string): string[] {
  const stored = read(scope + EXPANDED_BLOCKS_STORAGE_KEY, [])
  return Array.isArray(stored) ? stored : []
}
export function useExpanded(scope: string, key: string) {
  const [expanded, set] = useState(() => readExpandedBlockKeys(scope).includes(key))
  return [
    expanded,
    () => {
      const keys = readExpandedBlockKeys(scope).filter((k) => k !== key)
      if (!expanded) keys.push(key)
      persist(scope + EXPANDED_BLOCKS_STORAGE_KEY, keys.slice(-MAX_PERSISTED_BLOCKS))
      set(!expanded)
    }
  ] as const
}

export function options(catalog: Catalog) {
  const none = { id: 'None', name: tr('Not set') }
  const libraries = catalog.libraries
  const merge = (kind: 'modules' | 'cycles' | 'labels') =>
    libraries
      .filter((lib) => kind === 'labels' || lib.settings[kind])
      .flatMap((lib) =>
        lib[kind].map((item) => ({
          ...item,
          projectId: lib.id,
          name:
            (libraries.length > 1
              ? catalog.projects.find((p) => p.id === lib.id)?.keyPrefix + ' · '
              : '') + item.name
        }))
      )
  const states = new Map(libraries.flatMap((l) => l.states).map((s) => [s.id, s]))
  const values = {
    state: keys(stateNames).map((id) => ({
      id,
      name: stateNames[id],
      color: libraries[0]?.states.find((s) => stepOf(s) === id)?.color
    })),
    priority: priorityOptions,
    assignee: [...catalog.people, none],
    reporter: catalog.people,
    label: [...merge('labels'), none],
    cycle: [...merge('cycles'), none],
    module: [...merge('modules'), none],
    '': [{ id: 'all', name: tr('All issues§filter') }],
    due: [
      { id: 'late', name: tr('Overdue') },
      { id: 'today', name: tr('Today') },
      { id: 'week', name: tr('Within 7 days') },
      none
    ],
    archive: [
      { id: 'only', name: tr('Archived') },
      { id: 'all', name: tr('With archived') }
    ],
    subscription: [{ id: 'mine', name: tr('Following') }],
    q: []
  }
  const date = day()
  function matches(row: Row, group: keyof typeof values, value: string) {
    const state = states.get(row.stateId)
    switch (group) {
      case 'state':
        return !!state && stepOf(state) === value
      case 'priority':
        return row.priority === value
      case 'assignee':
        return value === 'None' ? !row.assigneeIds.length : row.assigneeIds.includes(value)
      case 'reporter':
        return row.reporterId === value
      case 'label':
        return value === 'None' ? !row.labelIds.length : row.labelIds.includes(value)
      case 'cycle':
        return (row.cycleId ?? 'None') === value
      case 'module':
        return (row.moduleId ?? 'None') === value
      case 'q':
        return [row.issueKey, row.title, row.descriptionMd].some((s) =>
          s.toLowerCase().includes(value.toLowerCase())
        )
      case 'due':
        return !row.dueDate
          ? value === 'None'
          : value === 'late'
            ? row.dueDate < date && !['completed', 'cancelled'].includes(state?.stateGroup ?? '')
            : value === 'today'
              ? row.dueDate === date
              : value === 'week' && row.dueDate >= date && row.dueDate <= plusDays(date, 6)
      case 'archive':
        return value === 'all' || !!row.archivedAt
      case 'subscription':
        return row.subscribed
      default:
        return true
    }
  }
  function apply(rows: Row[], view: Config) {
    const { filters, order, desc } = view
    function get(r: Row) {
      return order === 'priority'
        ? Priority.options.indexOf(r.priority)
        : order === 'state'
          ? states.get(r.stateId)?.position
          : r[order]
    }
    return rows
      .filter(
        (r) =>
          (!r.archivedAt || filters.archive) &&
          keys(filters).every((k) => !filters[k] || matches(r, k, filters[k]!))
      )
      .sort((a, b) => {
        const av = get(a),
          bv = get(b)
        if (av == null || bv == null) return Number(av == null) - Number(bv == null)
        const diff = typeof av === 'number' ? av - Number(bv) : av.localeCompare(String(bv), language())
        return diff * (desc && order !== 'sortOrder' ? -1 : 1)
      })
  }
  return { values, states, matches, apply }
}
export type Axis = { group: Group; id: string }
export function dropPatch(
  sourceIssue: Partial<Row>,
  library: Library,
  source: Axis[],
  destination: Axis[]
): Patch | null {
  const updatedIssue: Patch = {}
  for (const { group, id } of destination) {
    const from = source.find((s) => s.group === group)?.id
    if (!group || from === id) continue
    if (group === 'reporter') return null
    if (group === 'state') updatedIssue.stateId = library.states.find((s) => stepOf(s) === id)?.id
    else if (group === 'priority') updatedIssue.priority = Priority.parse(id)
    else if (group === 'assignee' || group === 'label') {
      const groupKey = group === 'assignee' ? 'assigneeIds' : 'labelIds'
      const groupValue = (sourceIssue[groupKey] ?? []).filter((v) => v !== from)
      if (id !== 'None') groupValue.push(id)
      updatedIssue[groupKey] = [...new Set(groupValue)]
    } else updatedIssue[group === 'cycle' ? 'cycleId' : 'moduleId'] = id === 'None' ? null : id
  }
  return updatedIssue
}
// Plane handleSortOrder, adapted to hydrated rows and native pointer hit-testing.
// Filter out the source first so dropping back onto itself never moves it to the end.
export function handleSortOrder(
  destinationIssues: Row[],
  destinationIssueId: string | undefined,
  canAddIssueBelow = false
) {
  const sortOrderDefaultValue = 1024
  const index = destinationIssueId
    ? destinationIssues.findIndex((issue) => issue.id === destinationIssueId)
    : -1
  const destinationIndex = index < 0 ? destinationIssues.length : index + Number(canAddIssueBelow)
  if (!destinationIssues.length) return sortOrderDefaultValue
  if (destinationIndex === 0) return destinationIssues[0].sortOrder - sortOrderDefaultValue
  if (destinationIndex === destinationIssues.length)
    return destinationIssues[destinationIndex - 1].sortOrder + sortOrderDefaultValue
  const destinationTopIssue = destinationIssues[destinationIndex - 1]
  const destinationBottomIssue = destinationIssues[destinationIndex]
  return (destinationTopIssue.sortOrder + destinationBottomIssue.sortOrder) / 2
}

export const calculateIdentifierWidth = (
  projectIdentifierLength: number,
  maxSequenceId: number
): number => {
  const sequenceDigits = Math.max(1, Math.floor(Math.log10(maxSequenceId)) + 1)
  return projectIdentifierLength * 7 + 7 + sequenceDigits * 7 // project identifier chars + dash + sequence digits
}

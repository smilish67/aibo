/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Core group and subgroup patches, native drag events, bounded hierarchy expansion and reversible deletion.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/block.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/list/block-root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/base-kanban-root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/kanban-group.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/kanban/kanban-delete-drop-zone.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/utils.tsx
 * 2026-12-24 Aibo contributors: a place in the row and on the card for who is at the issue.
 */
import { useState, type DragEvent } from 'react'
import { ChevronDown, ChevronRight, GitFork, Trash2 } from 'lucide-react'
import { tr } from '@aibo/words'
import { usePlane } from './context.tsx'
import { Actions, Property, symbols, priorityIcons } from './properties.tsx'
import { QuickAdd } from './create.tsx'
import {
  dropPatch,
  getExpandedBlockKey,
  handleSortOrder,
  calculateIdentifierWidth,
  toggle,
  useExpanded,
  useStored,
  type Axis,
  type Row,
  type Item
} from './model.ts'

type Drag = { row: Row; source: Axis[] }
type BlockProps = { row: Row; axes: Axis[]; depth?: number; drag: (d?: Drag) => void }
export function OpenRow({ row }: { row: Row }) {
  const { open, view } = usePlane()
  return (
    <button className="aw-open" title={row.title} onClick={(e) => open(row.id, false, e.currentTarget)}>
      {view.properties.includes('key') && <small>{row.issueKey}</small>}
      <span>{row.title}</span>
    </button>
  )
}
function IssueBlock({ row, axes, depth = 0, drag }: BlockProps) {
  const { p, view, selected, open, children, canWrite, storage } = usePlane()
  const board = view.layout === 'kanban',
    subIssues = children.get(row.id) ?? []
  const blockKey = getExpandedBlockKey(row.id, JSON.stringify(axes), depth)
  const [isExpanded, toggleExpand] = useExpanded(storage, blockKey)
  const allowed = canWrite && !row.archivedAt && axes.every((a) => a.group !== 'reporter') && !depth
  const handleToggleExpand = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    e.preventDefault()
    if (depth >= 3) open(row.id, false, e.currentTarget)
    else toggleExpand()
  }
  return (
    <>
      <article
        data-issue={row.id}
        data-selected={selected === row.id}
        data-archived={!!row.archivedAt}
        style={{ '--depth': depth } as React.CSSProperties}
        className="aw-issue"
        draggable={allowed}
        onClick={(e) => {
          if (!(e.target as Element).closest('button,select,label,input,[popover],.aw-status'))
            open(row.id, false, e.currentTarget.querySelector<HTMLElement>('.aw-open'))
        }}
        onContextMenu={(e) => {
          if (!(e.target as Element).closest('input,select,[popover]')) {
            e.preventDefault()
            e.currentTarget.querySelector<HTMLButtonElement>('.pl-actions')?.click()
          }
        }}
        onDragStart={(e) => {
          if (!allowed || (e.target as Element).closest('[popover]')) {
            e.preventDefault()
            return
          }
          e.dataTransfer.setData('text/plain', row.id)
          e.dataTransfer.effectAllowed = 'move'
          drag({ row, source: axes })
        }}
        onDragEnd={() => drag()}
      >
        {!board && (
          <span className="pl-branch">
            {subIssues.length > 0 && (
              <button
                aria-label={tr('Sub-issues of {issueKey}', { issueKey: row.issueKey })}
                aria-expanded={isExpanded}
                onClick={handleToggleExpand}
              >
                {isExpanded ? <ChevronDown /> : <ChevronRight />}
              </button>
            )}
          </span>
        )}
        <OpenRow row={row} />
        {p.atWork?.(row.id, true)}
        {subIssues.length > 0 && (
          <small className="pl-children">
            <GitFork />
            {subIssues.length}
          </small>
        )}
        <div className="pl-props">
          {view.properties
            .filter((k) => k !== 'key')
            .map((name) => (
              <div
                key={name}
                data-prop={name}
                data-empty={
                  name === 'dueDate'
                    ? !row.dueDate
                    : name === 'startDate'
                      ? !row.startDate
                      : name === 'label'
                        ? !row.labelIds.length
                        : name === 'assignee'
                          ? !row.assigneeIds.length
                          : name === 'priority' && row.priority === 'none'
                }
              >
                <Property row={row} name={name} />
              </div>
            ))}
        </div>
        <Actions row={row} />
      </article>
      {!board &&
        isExpanded &&
        depth < 3 &&
        subIssues.map((child) => (
          <IssueBlock key={child.id} row={child} axes={axes} drag={drag} depth={depth + 1} />
        ))}
    </>
  )
}
function KanbanDeleteDropZone({ source, end }: { source: Drag; end: () => void }) {
  const { removeIssue } = usePlane()
  const [isDragOverDelete, setIsDragOverDelete] = useState(false)
  return (
    <div
      className="pl-delete"
      data-over={isDragOverDelete}
      onDragOver={(e) => {
        e.preventDefault()
        setIsDragOverDelete(true)
      }}
      onDragLeave={() => setIsDragOverDelete(false)}
      onDrop={(e) => {
        e.preventDefault()
        end()
        void removeIssue(source.row)
      }}
    >
      <Trash2 />
      {tr('Move {issueKey} to the trash', { issueKey: source.row.issueKey })}
    </div>
  )
}
function Heading({ axis, item }: { axis: Axis; item: Item }) {
  const Icon =
    axis.group === 'state'
      ? symbols[axis.id as keyof typeof symbols]
      : axis.group === 'priority'
        ? priorityIcons[axis.id as keyof typeof priorityIcons]
        : null
  return (
    <>
      {Icon ? (
        <Icon style={{ color: item.color }} data-priority={axis.id} />
      ) : item.color ? (
        <i style={{ background: item.color }} />
      ) : null}
      <span>{item.name}</span>
    </>
  )
}
export function ListBoard() {
  const c = usePlane()
  const { rows, view, opt, storage, canWrite } = c
  const board = view.layout === 'kanban',
    group = view.group,
    subGroup = board ? view.subGroup : ''
  const [collapsed, collapse] = useStored<string[]>(storage + 'collapsed', [])
  const [drag, setDrag] = useState<Drag>()
  const [target, setTarget] = useState('')
  const manual = view.order === 'sortOrder'
  const identifierWidth = rows.reduce(
    (width, row) =>
      Math.max(width, calculateIdentifierWidth(row.issueKey.split('-')[0].length, row.sequenceId)),
    54
  )
  // Nobody has to see the place for what waits to be looked at before something does.
  const groups = opt.values[group].filter(
    (v) => (view.empty && v.id !== 'check') || rows.some((r) => opt.matches(r, group, v.id))
  )
  const lanes = opt.values[subGroup].filter(
    (v) => !subGroup || view.empty || rows.some((r) => opt.matches(r, subGroup, v.id))
  )
  function end() {
    setDrag(undefined)
    setTarget('')
  }
  function destination(rows: Row[], axes: Axis[], e: DragEvent) {
    if (!drag) return
    e.preventDefault()
    const article = (e.target as Element).closest<HTMLElement>('[data-issue]')
    const changes = dropPatch(drag.row, c.library(drag.row.projectId), drag.source, axes)
    end()
    if (!changes) return
    if (manual) {
      const otherRows = rows.filter((r) => r.id !== drag.row.id)
      if (article?.dataset.issue === drag.row.id) return
      const below =
        !!article && e.clientY > article.getBoundingClientRect().top + article.offsetHeight / 2
      changes.sortOrder = handleSortOrder(otherRows, article?.dataset.issue, below)
    }
    if (Object.keys(changes).length) void c.patch(drag.row, changes)
  }
  function cell(axis: Axis, items: Row[], lane: Item) {
    const axes = [axis, ...(subGroup ? [{ group: subGroup, id: lane.id }] : [])]
    const key = JSON.stringify(axes)
    const matches = items.filter((r) => opt.matches(r, subGroup, lane.id))
    const refs = axes.flatMap((a) =>
      a.group === 'label' || a.group === 'cycle' || a.group === 'module'
        ? opt.values[a.group].flatMap((v) =>
            v.id === a.id && 'projectId' in v ? [String(v.projectId)] : []
          )
        : []
    )
    const project = refs[0] ?? c.project
    const valid = refs.every((id) => id === project)
    const seed =
      valid && project && axes.every((a) => a.group !== 'reporter' || a.id === c.p.userId)
        ? dropPatch(
            {},
            c.library(project),
            [],
            axes.filter((a) => a.group !== 'reporter')
          )
        : null
    return (
      <div
        key={lane.id}
        className="pl-cell"
        data-group={axis.id}
        data-lane={lane.id}
        data-over={target === key}
        onDragOver={(e) => {
          if (drag && valid && (!refs.length || drag.row.projectId === project)) {
            e.preventDefault()
            setTarget(key)
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            setTarget('')
        }}
        onDrop={(e) => {
          if (valid && (!refs.length || drag?.row.projectId === project)) destination(matches, axes, e)
        }}
      >
        {subGroup && (
          <div className="pl-lane">
            <Heading item={lane} axis={axes[1]} />
            <small>{matches.length}</small>
          </div>
        )}
        {matches.map((row) => (
          <IssueBlock key={row.id} row={row} axes={axes} drag={(d) => (d ? setDrag(d) : end())} />
        ))}
        {seed && canWrite && <QuickAdd projectId={project} seed={seed} />}
      </div>
    )
  }
  return (
    <>
      <div
        className={'aw-scroll ' + (board ? 'aw-kanban' : 'pl-list')}
        data-by={group || undefined}
        style={
          board
            ? {
                gridTemplateColumns: groups
                  .map((g) => (collapsed.includes(group + g.id) ? '42px' : 'minmax(248px,1fr)'))
                  .join(' '),
                gridTemplateRows: '42px repeat(' + Math.max(1, lanes.length) + ',minmax(100px,auto))'
              }
            : ({ '--key-width': identifierWidth + 'px' } as React.CSSProperties)
        }
      >
        {groups.map((item) => {
          const axis = { group, id: item.id },
            key = group + item.id
          const items = rows.filter((r) => opt.matches(r, group, item.id)),
            hidden = collapsed.includes(key)
          return (
            <section key={key} data-collapsed={hidden}>
              {group && (
                <button
                  className="pl-group"
                  aria-expanded={!hidden}
                  aria-label={tr('Group {name}', { name: item.name })}
                  onClick={() => collapse(toggle(collapsed, key))}
                >
                  {hidden ? <ChevronRight /> : <ChevronDown />}
                  <Heading axis={axis} item={item} />
                  <small>{items.length}</small>
                </button>
              )}
              {(!group || !hidden) && lanes.map((lane) => cell(axis, items, lane))}
            </section>
          )
        })}
        {!groups.length && (
          <div className="pl-empty">
            {tr('Nothing to show.')}
            <QuickAdd />
          </div>
        )}
      </div>
      {drag && <KanbanDeleteDropZone source={drag} end={end} />}
    </>
  )
}

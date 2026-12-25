/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Scope the sequence handler to the mounted workspace, preserve IME input and search Core.
 * 2026-12-20 Aibo contributors: make first-project creation reachable by keyboard.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/power-k/core/shortcut-handler.ts
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/power-k/ui/pages/context-based/work-item/commands.ts
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, useData } from '../shared.tsx'
import { Alert, usePlane } from './context.tsx'
import { priorityOptions, toggle, type Row } from './model.ts'

export function useShortcuts() {
  const c = usePlane()
  const sequence = useRef(0)
  const cursor = useRef(0)
  // The scope remounts after project creation. Install C before the first
  // frame and read the latest pending selection even on consecutive keys.
  useLayoutEffect(() => {
    const resetSequence = () => {
      sequence.current = 0
    }
    function handleKeyDown(e: KeyboardEvent) {
      const root = c.root.current
      if (!root?.getClientRects().length || e.isComposing || e.keyCode === 229 || e.repeat) return
      const target = e.target as HTMLElement
      const key = e.key.toLowerCase()
      const modal = document.querySelector('dialog[open]')
      const handled = () => {
        e.preventDefault()
        e.stopPropagation()
      }
      if ((e.metaKey || e.ctrlKey) && key === 'k' && (!modal || root.contains(modal))) {
        handled()
        resetSequence()
        c.setPalette(!c.palette)
        return
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        key === 'z' &&
        !e.shiftKey &&
        !e.altKey &&
        !e.defaultPrevented &&
        c.undo &&
        (target === document.body || root.contains(target)) &&
        (!modal || c.manage === 'catalog') &&
        !target.closest?.('input,textarea,select,[contenteditable=true]')
      ) {
        handled()
        c.notify('')
        c.undo.run()
        return
      }
      // Keys pressed in what an issue went by belong to it.
      if (
        modal ||
        target.closest?.('.along') ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      ) {
        resetSequence()
        return
      }
      const typing = target.closest?.('input,textarea,select,[contenteditable=true]')
      if (e.key === 'Escape') {
        const pending = sequence.current > performance.now()
        resetSequence()
        if (root.querySelector(':popover-open')) {
          e.stopPropagation()
          return
        }
        if (pending) {
          handled()
          return
        }
        if (target.closest?.('.pl-quick')) return
        if (c.handoff.current && !c.handoff.current()) {
          handled()
          return
        }
        if (
          typing &&
          typing.matches(
            'textarea,input:not([type=date],[type=checkbox],[type=radio],[type=file],[type=color]),[contenteditable=true]'
          )
        )
          return
        if (typing && CSS.supports('selector(:open)') && typing.matches(':open')) {
          e.stopPropagation()
          return
        }
        if (c.selected) {
          handled()
          c.close()
        } else if (c.intake) {
          handled()
          c.setIntake(false)
        }
        return
      }
      if (typing || e.shiftKey || root.querySelector(':popover-open')) {
        resetSequence()
        return
      }
      if (key === 'delete' && c.canWrite && root.contains(target)) {
        const row = target.matches('.pl-detail')
          ? c.row
          : target.matches('.aw-open,td,[data-issue]')
            ? c.index.get(target.closest<HTMLElement>('[data-issue]')?.dataset.issue ?? '')
            : undefined
        if (row) {
          handled()
          void c.removeIssue(row)
          return
        }
      }
      const pair = sequence.current > performance.now()
      resetSequence()
      if (key === 'n') {
        sequence.current = performance.now() + 1200
        handled()
        return
      }
      if (pair && key !== 'i') return
      if ((key === 'c' || (pair && key === 'i')) && c.canWrite) {
        handled()
        if (!c.project) c.setManage('newProject')
        else if (!c.handoff.current || c.handoff.current()) c.edit({ project: c.project })
        return
      }
      if (key === 'v' && !c.locked && !c.intake) {
        handled()
        if (c.handoff.current && !c.handoff.current()) return
        c.configure({ layout: c.view.layout === 'list' ? 'kanban' : 'list' })
        cursor.current = 0
        return
      }
      const r = c.row
      if (r && c.canWrite && !r.archivedAt) {
        if (key === 'i' && c.enabled('assignee')) {
          handled()
          void c.patch(r, { assigneeIds: toggle(r.assigneeIds, c.p.userId) })
          return
        }
        if (key === 's' || key === 'p' || (key === 'a' && c.enabled('assignee'))) {
          handled()
          c.pick(key === 's' ? 'state' : key === 'p' ? 'priority' : 'assignee')
          return
        }
      }
      if (c.intake) return
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-issue] .aw-open')]
      if ((key === 'j' || key === 'k') && buttons.length) {
        handled()
        const current = c.selected
          ? buttons.findIndex(
              (b) => b.closest<HTMLElement>('[data-issue]')?.dataset.issue === c.selected
            )
          : buttons.indexOf(target as HTMLButtonElement)
        cursor.current = Math.min(
          buttons.length - 1,
          Math.max(0, (current < 0 ? cursor.current : current) + (key === 'j' ? 1 : -1))
        )
        const button = buttons[cursor.current]
        if (c.selected) c.open(button.closest<HTMLElement>('[data-issue]')!.dataset.issue!, c.full)
        else button.focus()
      }
      if (
        key === 'enter' &&
        !c.selected &&
        !target.closest?.('button,a,td,th,summary,[tabindex="0"]') &&
        buttons[cursor.current]
      ) {
        handled()
        buttons[cursor.current].click()
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  })
}
type Hit = {
  kind: 'issue' | 'board' | 'thread'
  id: string
  title: string
  issueKey?: string
  summary: string
  projectId?: string
}
export function Commands() {
  const c = usePlane()
  const [query, setQuery] = useState('')
  const [term, search] = useState('')
  const [index, move] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const picker = c.palette ? undefined : c.picker
  const row = c.row
  const close = () => (c.palette ? c.setPalette(false) : c.pick(undefined))
  const url =
    term && !picker
      ? c.path + '/search?q=' + encodeURIComponent(term) + (c.scope ? '&projectId=' + c.scope : '')
      : undefined
  const hits = useData<Hit[]>(c.client, url, c.version)
  useEffect(() => {
    const timer = setTimeout(() => search(query.trim()), 100)
    move(0)
    return () => clearTimeout(timer)
  }, [query])
  const actions: { label: string; shortcut?: string; selected?: boolean; run: () => void; hit?: Hit }[] =
    []
  const names = {
    state: tr('Change status'),
    priority: tr('Change priority'),
    assignee: tr('Change assignees'),
    help: tr('Shortcuts')
  }
  function edit(r: Row, key: typeof picker, value: string) {
    if (key === 'assignee') void c.patch(r, { assigneeIds: toggle(r.assigneeIds, value) })
    else {
      void c.patch(r, key === 'state' ? { stateId: value } : { priority: value as Row['priority'] })
      close()
    }
  }
  if (picker && row) {
    const values =
      picker === 'state'
        ? c.library(row.projectId).states
        : picker === 'priority'
          ? priorityOptions
          : c.catalog.people
    for (const v of values)
      actions.push({
        label: v.name,
        selected:
          picker === 'state'
            ? v.id === row.stateId
            : picker === 'priority'
              ? v.id === row.priority
              : row.assigneeIds.includes(v.id),
        run: () => edit(row, picker, v.id)
      })
  } else {
    if (term === query.trim())
      for (const hit of hits.data ?? [])
        actions.push({
          label: [hit.issueKey, hit.title].join(' '),
          hit,
          run: () => {
            close()
            if (c.handoff.current && !c.handoff.current()) return
            if (hit.kind === 'issue') c.open(hit.id)
            c.p.onOpen?.(hit.kind, hit.id, hit.projectId)
          }
        })
    if (!c.editor && !c.manage && !c.trashProject && !c.saveView && !c.picker) {
      if (c.canWrite)
        actions.push({
          label: c.project ? tr('New issue') : tr('New project'),
          shortcut: 'N I · C',
          run: () => {
            close()
            if (c.handoff.current && !c.handoff.current()) return
            if (c.project) c.edit({ project: c.project })
            else c.setManage('newProject')
          }
        })
      if (row && c.canWrite && !row.archivedAt) {
        for (const k of (['state', 'priority', 'assignee'] as const).filter(c.enabled))
          actions.push({
            label: names[k],
            shortcut: k[0].toUpperCase(),
            run: () => {
              close()
              c.pick(k)
            }
          })
        if (c.enabled('assignee'))
          actions.push({
            label: row.assigneeIds.includes(c.p.userId) ? tr('Unassign me') : tr('Assign to me'),
            shortcut: 'I',
            run: () => {
              close()
              void c.patch(row, { assigneeIds: toggle(row.assigneeIds, c.p.userId) })
            }
          })
      }
      if (!c.locked && !c.intake)
        actions.push({
          label: c.view.layout === 'list' ? tr('Kanban view') : tr('List view'),
          shortcut: 'V',
          run: () => {
            close()
            if (c.handoff.current && !c.handoff.current()) return
            c.configure({ layout: c.view.layout === 'list' ? 'kanban' : 'list' })
          }
        })
    }
  }
  const shown = actions.filter(
    (a) => a.hit || a.label.toLowerCase().includes(query.trim().toLowerCase())
  )
  function step(n: number) {
    if (!shown.length) return
    const next = (index + n + shown.length) % shown.length
    move(next)
    list.current?.querySelectorAll('button')[next]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <Overlay title={picker ? names[picker] : tr('Search commands')} close={close}>
      <Alert />
      <div className="pl-commands" ref={list}>
        <input
          data-autofocus
          aria-label={picker ? tr('Find a property') : tr('Search everything')}
          maxLength={200}
          placeholder={picker ? tr('Find by name') : tr('Search issues, conversations or commands')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              shown[index]?.run()
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              step(e.key === 'ArrowDown' ? 1 : -1)
            }
          }}
        />
        {shown.map((item, i) => (
          <button
            className={item.hit ? 'aw-hit' : ''}
            aria-selected={i === index}
            aria-pressed={item.selected}
            key={i}
            onClick={item.run}
          >
            <span>
              {item.label}
              {item.hit && <small>{item.hit.summary}</small>}
            </span>
            {item.selected && <Check />}
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        ))}
        {!shown.length && (
          <small>
            {hits.error
              ? tr("Couldn't search")
              : url && !hits.data
                ? tr('Searching…')
                : tr('Nothing found.')}
          </small>
        )}
        <small>{tr('↑ ↓ move · Enter choose · Esc close · J K go through issues')}</small>
      </div>
    </Overlay>
  )
}

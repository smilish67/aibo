/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Controlled forms with Core payloads, device drafts, Korean notifications and native focus.
 * 2026-12-20 Aibo contributors: guard title submission during IME composition.
 * 2026-12-24 Aibo contributors: give the focus back once the form can be used again.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/form/root.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/quick-add/form/list.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/base.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/form.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-modal/components/title-input.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/confirm-issue-discard.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/create-issue-toast-action-items.tsx
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, CornerDownLeft, Link2, Maximize2, Plus, X } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, useFocusBack, write } from '../shared.tsx'
import { Alert, Pop, usePlane } from './context.tsx'
import { changed, useHandoff } from './drafts.ts'
import { BodyInput } from './markdown.tsx'
import { Multi, Options } from './properties.tsx'
import { priorityOptions, validTitle, type Editor, type Row, type Patch } from './model.ts'

export function QuickAdd({ seed = {}, projectId }: { seed?: Patch; projectId?: string }) {
  const c = usePlane()
  const project = projectId ?? c.project
  const [isOpen, setIsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const ref = useRef<HTMLFormElement>(null)
  const identity = useRef('')
  function snapshot() {
    return { project, seed: { ...seed, title: name }, draftId: identity.current }
  }
  function reset() {
    release()
    setIsOpen(false)
    setName('')
    setError('')
  }
  function onClose() {
    if (busy) return false
    if (name.trim() && project && !c.preserve(snapshot())) return false
    reset()
    return true
  }
  const release = useHandoff(c.handoff, isOpen, onClose, () => {
    if (name.trim() && project) c.recoverDraft(snapshot())
  })
  useEffect(() => {
    if (!isOpen || c.palette) return
    const el = ref.current?.querySelector('input')
    if (el && document.activeElement !== el) el.focus()
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !onClose()) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    // Cancelling pointerdown alone does not cancel the subsequent click.
    document.addEventListener('click', outside, true)
    return () => document.removeEventListener('click', outside, true)
  }, [isOpen, c.palette, name, busy])
  if (!project || !c.canWrite) return null
  const prefix = c.catalog.projects.find((p) => p.id === project)?.keyPrefix
  return isOpen ? (
    <form
      ref={ref}
      className="pl-quick"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          e.preventDefault()
          onClose()
        }
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (busy) return
        const issue = validTitle(name)
        setError(issue)
        if (issue) return
        setBusy(true)
        void c
          .run(async () => {
            const row = await write<Row>(c.client, c.path + '/projects/' + project + '/issues', {
              ...seed,
              title: name
            })
            c.finish(snapshot())
            identity.current = crypto.randomUUID()
            c.toast(row)
            setName('')
            c.reload()
            ref.current?.querySelector('input')?.focus()
          })
          .finally(() => setBusy(false))
      }}
    >
      <small>{prefix}</small>
      <input
        autoComplete="off"
        aria-label={tr('Quick title')}
        aria-invalid={!!error}
        placeholder={tr('Issue title')}
        readOnly={busy}
        value={name}
        onChange={(e) => {
          setName(e.target.value)
          setError('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
        }}
      />
      <button
        type="button"
        disabled={busy}
        aria-label={tr('Open the full form')}
        onClick={() => {
          reset()
          c.edit({ project, seed: { ...seed, title: name }, fromQuick: true })
        }}
      >
        <Maximize2 />
      </button>
      <button disabled={busy} aria-label={tr('Save quick issue')}>
        <CornerDownLeft />
      </button>
      {error && <small role="alert">{error}</small>}
    </form>
  ) : (
    <button
      className="pl-add"
      onClick={() => {
        identity.current = crypto.randomUUID()
        setIsOpen(true)
      }}
      title={tr('Quick add to {prefix}', { prefix })}
    >
      <Plus />
      {tr('Quick add')}
    </button>
  )
}
export function Created() {
  const { created: r, toast, copy, link, success, notify, undo } = usePlane()
  if (!r && !success) return null
  return (
    <div className="pl-toast" role="status">
      <Check />
      {success || tr('Issue created')}
      {undo && (
        <button
          onClick={() => {
            notify('')
            undo.run()
          }}
        >
          {tr('Undo')}
        </button>
      )}
      {r && !undo && (
        <>
          <button onClick={() => copy(link(r))} aria-label={tr('Copy link to the new issue')}>
            <Link2 />
            {tr('Copy link')}
          </button>
          <button onClick={() => copy(r.issueKey)} title={tr('Copy number')}>
            {r.issueKey}
          </button>
          <a href={link(r)} target="_blank" rel="noopener noreferrer">
            {tr('Open')}
            <ArrowUpRight />
          </a>
        </>
      )}
      <button
        onClick={() => {
          toast(undefined)
          notify('')
        }}
        aria-label={tr('Close notice')}
      >
        <X />
      </button>
    </div>
  )
}
export function IssueForm({ initial }: { initial: Editor }) {
  const c = usePlane()
  const { accept, editId } = initial
  const [draftId, setDraftId] = useState(initial.draftId)
  const [baseline, resetBaseline] = useState<Patch>(
    initial.fromQuick ? { ...initial.seed, title: undefined } : (initial.seed ?? {})
  )
  const issueTitleRef = useRef<HTMLInputElement>(null)
  const [project, setProject] = useState(initial.project)
  const [data, setData] = useState<Patch>(initial.seed ?? {})
  const [busy, setBusy] = useState(false)
  const back = useFocusBack(busy)
  const [createMore, setCreateMore] = useState(false)
  const [attempted, attempt] = useState(false)
  const library = c.library(project)
  const title = data.title ?? ''
  const error = validTitle(title)
  const dates = data.startDate && data.dueDate && data.startDate > data.dueDate
  const set = (patch: Patch) => {
    setData((d) => ({ ...d, ...patch }))
  }
  const identity = useRef('')
  const draft = () => ({
    project,
    seed: data,
    draftId: draftId ?? (identity.current ||= crypto.randomUUID()),
    editId,
    original: editId ? (initial.original ?? initial.seed) : undefined,
    accept: accept ? { id: accept.id } : undefined
  })
  const done = () => {
    release()
    c.edit(undefined)
    c.setError('')
  }
  const close = () => {
    if (busy) return false
    const modified = changed(data, baseline, library.states[0]?.id)
    if (modified && !c.preserve(draft())) return false
    done()
    return true
  }
  const release = useHandoff(c.handoff, true, close, () => {
    if (changed(data, baseline, library.states[0]?.id)) c.recoverDraft(draft())
  })
  const candidates = c.all
    .filter((r) => r.projectId === project && r.id !== editId && !r.archivedAt)
    .map((r) => ({ id: r.id, name: r.issueKey + ' ' + r.title }))
  async function submit() {
    attempt(true)
    if (error || dates || busy) return
    back.current = document.activeElement as HTMLElement
    setBusy(true)
    await c.run(async () => {
      const endpoint = c.path + '/projects/' + project
      if (accept) {
        await write(
          c.client,
          endpoint + '/issue-intake/' + accept.id,
          { action: 'accept', issue: data },
          'PATCH'
        )
        accept.done?.()
        c.finish(draft())
        c.reload()
        done()
        return
      }
      const payload = editId
        ? Object.fromEntries(
            Object.entries(data).filter(
              ([key, value]) =>
                JSON.stringify((initial.original ?? initial.seed)?.[key as keyof Patch]) !==
                JSON.stringify(value)
            )
          )
        : data
      if (editId && !Object.keys(payload).length) {
        c.finish(draft())
        done()
        return
      }
      const original = initial.original ?? initial.seed
      const expected = editId
        ? {
            deviceId: c.catalog.deviceId,
            title: 'title' in payload ? original?.title : undefined,
            descriptionMd: 'descriptionMd' in payload ? original?.descriptionMd : undefined
          }
        : undefined
      const saved = await write<Row>(
        c.client,
        editId ? c.path + '/issues/' + editId : endpoint + '/issues',
        { ...payload, expected },
        editId ? 'PATCH' : 'POST'
      )
      c.reload()
      if (!editId) c.toast(saved)
      c.finish(draft())
      if (createMore) {
        setData({})
        attempt(false)
        resetBaseline({})
        setDraftId(undefined)
        identity.current = ''
        back.current = issueTitleRef.current
      } else {
        done()
        if (!editId) c.open(saved.id)
      }
    })
    setBusy(false)
  }
  return (
    <Overlay
      title={editId ? tr('Edit issue') : accept ? tr('Accept request') : tr('New issue')}
      close={close}
    >
      <Alert />
      <form
        className="pl-form"
        inert={busy}
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          if (e.nativeEvent.isComposing || e.keyCode === 229) {
            e.preventDefault()
            return
          }
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault()
            void submit()
          }
        }}
      >
        <input
          data-autofocus
          ref={issueTitleRef}
          className="pl-title"
          aria-label={tr('Title')}
          name="title"
          placeholder={tr('Issue title')}
          value={title}
          aria-invalid={!!error && attempted}
          onChange={(e) => set({ title: e.target.value })}
        />
        {error && (attempted || title.length > 0) && <small role="alert">{error}</small>}
        <BodyInput value={data.descriptionMd ?? ''} change={(descriptionMd) => set({ descriptionMd })} />
        <div className="pl-wrap">
          {c.catalog.projects.length > 1 && (
            <select
              aria-label={tr('Project')}
              value={project}
              disabled={!!editId || !!accept || !!c.scope || !!draftId}
              onChange={(e) => {
                setProject(e.target.value)
                setData({
                  title,
                  descriptionMd: data.descriptionMd,
                  priority: data.priority,
                  startDate: data.startDate,
                  dueDate: data.dueDate,
                  assigneeIds: data.assigneeIds
                })
              }}
            >
              <Options items={c.catalog.projects} />
            </select>
          )}
          <select
            aria-label={tr('Status')}
            value={data.stateId ?? library.states[0]?.id}
            onChange={(e) => set({ stateId: e.target.value })}
          >
            <Options items={library.states} />
          </select>
          <select
            aria-label={tr('Priority')}
            value={data.priority ?? 'none'}
            onChange={(e) => set({ priority: e.target.value as Row['priority'] })}
          >
            <Options items={priorityOptions} />
          </select>
          {c.enabled('assignee') && (
            <Pop
              label={tr('Assignees')}
              trigger={tr('Assignees {note}', { note: data.assigneeIds?.length || '＋' })}
            >
              {() => (
                <Multi
                  items={c.catalog.people}
                  values={data.assigneeIds ?? []}
                  onChange={(assigneeIds) => set({ assigneeIds })}
                />
              )}
            </Pop>
          )}
          {!!library.labels.length && (
            <Pop
              label={tr('Labels')}
              trigger={tr('Labels {note}', { note: data.labelIds?.length || '＋' })}
            >
              {() => (
                <Multi
                  items={library.labels}
                  values={data.labelIds ?? []}
                  onChange={(labelIds) => set({ labelIds })}
                />
              )}
            </Pop>
          )}
        </div>
        <details open={!!data.parentId || !!data.startDate || !!data.dueDate || !!dates}>
          <summary>{tr('Dates and more')}</summary>
          <div className="aw-form">
            <label>
              {tr('Start date')}
              <input
                type="date"
                value={data.startDate ?? ''}
                onChange={(e) => set({ startDate: e.target.value || null })}
              />
            </label>
            <label>
              {tr('Due date')}
              <input
                type="date"
                value={data.dueDate ?? ''}
                onChange={(e) => set({ dueDate: e.target.value || null })}
              />
            </label>
            {dates && (
              <small role="alert" className="aw-wide">
                {tr("The due date can't be before the start date.")}
              </small>
            )}
            {c.used('cycle', [library]) && (
              <label>
                {tr('Cycle')}
                <select
                  value={data.cycleId ?? ''}
                  onChange={(e) => set({ cycleId: e.target.value || null })}
                >
                  <option value="">{tr('None')}</option>
                  <Options items={library.cycles} />
                </select>
              </label>
            )}
            {c.used('module', [library]) && (
              <label>
                {tr('Module')}
                <select
                  value={data.moduleId ?? ''}
                  onChange={(e) => set({ moduleId: e.target.value || null })}
                >
                  <option value="">{tr('None')}</option>
                  <Options items={library.modules} />
                </select>
              </label>
            )}
            <label className="aw-wide">
              {tr('Parent issue')}
              <select
                value={data.parentId ?? ''}
                onChange={(e) => set({ parentId: e.target.value || null })}
              >
                <option value="">{tr('None')}</option>
                <Options items={candidates} />
              </select>
            </label>
          </div>
        </details>
        <footer className="pl-line">
          {!accept && !editId && (
            <label>
              <input type="checkbox" checked={createMore} onChange={() => setCreateMore(!createMore)} />{' '}
              {tr('Create another')}
            </label>
          )}
          <div className="pl-spacer" />
          <button type="button" onClick={close}>
            {tr('Cancel')}
          </button>
          <button className="aw-primary" disabled={busy} title="Ctrl / ⌘ Enter">
            {editId
              ? tr('Save changes§issue')
              : accept
                ? tr('Accept and create')
                : tr('Create issue§form')}
          </button>
        </footer>
      </form>
    </Overlay>
  )
}

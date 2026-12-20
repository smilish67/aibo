/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Controlled forms with Core payloads, device drafts, Korean notifications and native focus.
 * 2026-12-20 Aibo contributors: guard title submission during IME composition.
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
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CornerDownLeft,
  Link2,
  Maximize2,
  Plus,
  X
} from 'lucide-react'
import { Overlay, write } from '../shared.tsx'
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
        aria-label="빠른 제목"
        aria-invalid={!!error}
        placeholder="이슈 제목"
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
        aria-label="작성 창으로 전환"
        onClick={() => {
          reset()
          c.edit({ project, seed: { ...seed, title: name }, fromQuick: true })
        }}
      >
        <Maximize2 />
      </button>
      <button disabled={busy} aria-label="빠른 추가 저장">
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
      title={prefix + '에 빠른 추가'}
    >
      <Plus />
      빠른 추가
    </button>
  )
}
export function Created() {
  const { created: r, toast, copy, link, success, notify, undo } = usePlane()
  if (!r && !success) return null
  return (
    <div className="pl-toast" role="status">
      <Check />
      {success || '이슈 생성됨'}
      {undo && (
        <button
          onClick={() => {
            notify('')
            undo.run()
          }}
        >
          실행 취소
        </button>
      )}
      {r && !undo && (
        <>
          <button onClick={() => copy(link(r))} aria-label="새 이슈 링크 복사">
            <Link2 />
            링크 복사
          </button>
          <button onClick={() => copy(r.issueKey)} title="식별번호 복사">
            {r.issueKey}
          </button>
          <a href={link(r)} target="_blank" rel="noopener noreferrer">
            열기
            <ArrowUpRight />
          </a>
        </>
      )}
      <button
        onClick={() => {
          toast(undefined)
          notify('')
        }}
        aria-label="알림 닫기"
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
        requestAnimationFrame(() => issueTitleRef.current?.focus())
      } else {
        done()
        if (!editId) c.open(saved.id)
      }
    })
    setBusy(false)
  }
  return (
    <Overlay title={editId ? '이슈 수정' : accept ? '접수 수락' : '새 이슈'} close={close}>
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
        <div className="pl-line">
          <select
            aria-label="프로젝트"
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
          <ChevronRight />
          <small>이슈</small>
        </div>
        <input
          data-autofocus
          ref={issueTitleRef}
          className="pl-title"
          aria-label="제목"
          name="title"
          placeholder="이슈 제목"
          value={title}
          aria-invalid={!!error && attempted}
          onChange={(e) => set({ title: e.target.value })}
        />
        {error && (attempted || title.length > 0) && <small role="alert">{error}</small>}
        <BodyInput value={data.descriptionMd ?? ''} change={(descriptionMd) => set({ descriptionMd })} />
        <div className="pl-wrap">
          <select
            aria-label="상태"
            value={data.stateId ?? library.states[0]?.id}
            onChange={(e) => set({ stateId: e.target.value })}
          >
            <Options items={library.states} />
          </select>
          <select
            aria-label="우선순위"
            value={data.priority ?? 'none'}
            onChange={(e) => set({ priority: e.target.value as Row['priority'] })}
          >
            <Options items={priorityOptions} />
          </select>
          <Pop label="담당자" trigger={'담당자 ' + (data.assigneeIds?.length || '＋')}>
            {() => (
              <Multi
                items={c.catalog.people}
                values={data.assigneeIds ?? []}
                onChange={(assigneeIds) => set({ assigneeIds })}
              />
            )}
          </Pop>
          {!!library.labels.length && (
            <Pop label="라벨" trigger={'라벨 ' + (data.labelIds?.length || '＋')}>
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
          <summary>일정 및 추가 속성</summary>
          <div className="aw-form">
            <label>
              시작일
              <input
                type="date"
                value={data.startDate ?? ''}
                onChange={(e) => set({ startDate: e.target.value || null })}
              />
            </label>
            <label>
              마감일
              <input
                type="date"
                value={data.dueDate ?? ''}
                onChange={(e) => set({ dueDate: e.target.value || null })}
              />
            </label>
            {dates && (
              <small role="alert" className="aw-wide">
                마감일은 시작일보다 빠를 수 없습니다.
              </small>
            )}
            {!!library.settings.cycles && (
              <label>
                사이클
                <select
                  value={data.cycleId ?? ''}
                  onChange={(e) => set({ cycleId: e.target.value || null })}
                >
                  <option value="">없음</option>
                  <Options items={library.cycles} />
                </select>
              </label>
            )}
            {!!library.settings.modules && (
              <label>
                모듈
                <select
                  value={data.moduleId ?? ''}
                  onChange={(e) => set({ moduleId: e.target.value || null })}
                >
                  <option value="">없음</option>
                  <Options items={library.modules} />
                </select>
              </label>
            )}
            <label className="aw-wide">
              상위 이슈
              <select
                value={data.parentId ?? ''}
                onChange={(e) => set({ parentId: e.target.value || null })}
              >
                <option value="">없음</option>
                <Options items={candidates} />
              </select>
            </label>
          </div>
        </details>
        <footer className="pl-line">
          {!accept && !editId && (
            <label>
              <input type="checkbox" checked={createMore} onChange={() => setCreateMore(!createMore)} />{' '}
              연속 작성
            </label>
          )}
          <div className="pl-spacer" />
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="aw-primary" disabled={busy} title="Ctrl / ⌘ Enter">
            {editId ? '변경사항 저장' : accept ? '수락 및 생성' : '이슈 생성'}
          </button>
        </footer>
      </form>
    </Overlay>
  )
}

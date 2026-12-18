/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Controlled forms with Core payloads, device drafts, Korean notifications and native focus.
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
  function onClose() {
    setIsOpen(false)
    setName('')
    setError('')
  }
  useEffect(() => {
    if (!isOpen) return
    ref.current?.querySelector('input')?.focus()
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [isOpen])
  if (!project || !c.canWrite) return null
  const prefix = c.catalog.projects.find((p) => p.id === project)?.keyPrefix
  return isOpen ? (
    <form
      ref={ref}
      className="pl-quick"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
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
        aria-label="작성 창으로 전환"
        onClick={() => {
          onClose()
          c.edit({ project, seed: { ...seed, title: name } })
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
    <button className="pl-add" onClick={() => setIsOpen(true)} title={prefix + '에 빠른 추가'}>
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
  const { accept, editId, draftId } = initial
  const issueTitleRef = useRef<HTMLInputElement>(null)
  const [project, setProject] = useState(initial.project)
  const [data, setData] = useState<Patch>(initial.seed ?? {})
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const [createMore, setCreateMore] = useState(false)
  const [attempted, attempt] = useState(false)
  const [changed, dirty] = useState(false)
  const library = c.library(project)
  const title = data.title ?? ''
  const error = validTitle(title)
  const dates = data.startDate && data.dueDate && data.startDate > data.dueDate
  const set = (patch: Patch) => {
    setData((d) => ({ ...d, ...patch }))
    dirty(true)
  }
  const done = () => {
    c.edit(undefined)
    c.setError('')
  }
  const close = () => {
    if (!busy) {
      if (changed && !accept && !editId) setConfirm(true)
      else done()
    }
  }
  const others = c.drafts.filter((d) => d.draftId !== draftId)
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
        accept.done()
        c.reload()
        done()
        return
      }
      const payload = editId
        ? Object.fromEntries(
            Object.entries(data).filter(
              ([key, value]) =>
                JSON.stringify(initial.seed?.[key as keyof Patch]) !== JSON.stringify(value)
            )
          )
        : data
      if (editId && !Object.keys(payload).length) {
        done()
        return
      }
      const saved = await write<Row>(
        c.client,
        editId ? c.path + '/issues/' + editId : endpoint + '/issues',
        payload,
        editId ? 'PATCH' : 'POST'
      )
      c.reload()
      if (!editId) c.toast(saved)
      if (draftId) c.setDrafts(others)
      if (createMore) {
        setData({})
        attempt(false)
        dirty(false)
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
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void submit()
          }
        }}
      >
        <div className="pl-line">
          <select
            aria-label="프로젝트"
            value={project}
            disabled={!!editId || !!accept || !!c.scope}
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
              dirty(true)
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
      {confirm && (
        <Overlay title="초안을 저장할까요?" close={() => setConfirm(false)}>
          <div className="aw-pad">
            <p>이 기기의 내 계정에서 나중에 이어서 작성할 수 있습니다.</p>
            {storageError && (
              <p role="alert">
                초안을 저장할 수 없습니다. 브라우저 저장 공간을 확인하거나 작성을 계속하세요.
              </p>
            )}
            <div className="aw-actions">
              <button
                onClick={() => {
                  c.setDrafts(others)
                  done()
                }}
              >
                변경 폐기
              </button>
              <button onClick={() => setConfirm(false)}>작성 계속</button>
              <button
                className="aw-primary"
                onClick={() => {
                  const stored = c.setDrafts(
                    [...others, { project, seed: data, draftId: draftId ?? crypto.randomUUID() }],
                    true
                  )
                  if (stored) done()
                  else setStorageError(true)
                }}
              >
                초안 저장
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </Overlay>
  )
}

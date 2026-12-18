import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { type Catalog, type Editor, type Patch, read, persist } from './model.ts'

type Notify = (text: string, undo?: () => void) => void
type Draft = Editor & { draftId: string }
export type Handoff = RefObject<(() => boolean) | null>

export function useDraftBook(
  catalog: Catalog,
  workspace: string,
  notify: Notify,
  setError: (text: string) => void
) {
  const [version, refresh] = useState(0)
  const handoff = useRef<(() => boolean) | null>(null)
  const key = (project: string) =>
    'aibo.plane.v2.' + JSON.stringify([catalog.userId, workspace, project]) + '.drafts'
  function entries(project: string) {
    const items = read<Draft[]>(key(project), [])
    return Array.isArray(items)
      ? items.filter((d) => d?.draftId && d.project && d.seed && changed(d.seed, {}, undefined))
      : []
  }
  // Include legacy drafts written while viewing the whole workspace.
  const drafts = useMemo(() => {
    const projects = new Set(catalog.libraries.map((l) => l.id))
    return ['', ...projects]
      .flatMap(entries)
      .filter((d) => projects.has(d.project) && (!d.accept || catalog.role === 'owner'))
  }, [catalog, workspace, version])
  useEffect(() => {
    const update = (e: StorageEvent) => {
      if (e.key?.endsWith('.drafts')) refresh((v) => v + 1)
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  function update(draft: Draft, next?: Draft) {
    const slot = entries('').some((d) => d.draftId === draft.draftId) ? '' : draft.project
    const items = entries(slot).filter((d) => d.draftId !== draft.draftId)
    if (next) items.unshift(next)
    if (!persist(key(slot), items)) {
      setError('초안을 저장할 수 없습니다. 브라우저 저장 공간을 확인하거나 작성을 계속하세요.')
      return false
    }
    refresh((v) => v + 1)
    return true
  }
  function preserve(draft: Draft) {
    const previous = drafts.find((d) => d.draftId === draft.draftId)
    if (!changed(draft.seed ?? {}, {}, undefined)) {
      if (!previous) return true
      return discard(previous)
    }
    if (!update(draft, draft)) return false
    notify('이 기기에 초안을 저장했습니다.', () => update(draft, previous))
    return true
  }
  function discard(draft: Draft) {
    if (!update(draft)) return false
    notify('초안을 삭제했습니다.', () => update(draft, draft))
    return true
  }
  function finish(id?: string) {
    const draft = drafts.find((d) => d.draftId === id)
    if (draft) update(draft)
  }
  return { drafts, discard, preserve, finish, handoff }
}

// Empty text, absent optional values and a cleared picker mean the same
// thing as untouched form defaults. Compare actual values, not input events.
export function changed(data: Patch, baseline: Patch, defaultState: string | undefined) {
  function comparable(patch: Patch) {
    return JSON.stringify(
      Object.entries(patch)
        .filter(([key, value]) => {
          if ((key === 'stateId' && value === defaultState) || (key === 'priority' && value === 'none'))
            return false
          return typeof value === 'string'
            ? !!value.trim()
            : Array.isArray(value)
              ? !!value.length
              : value != null
        })
        .sort(([a], [b]) => a.localeCompare(b))
    )
  }
  return comparable(data) !== comparable(baseline)
}

// Search can unmount the issue surface in a single event. Persist synchronously
// before routing, and keep the form mounted if the browser rejects the write.
export function useHandoff(ref: Handoff, active: boolean, close: () => boolean) {
  const last = useRef(close)
  useLayoutEffect(() => {
    last.current = close
  })
  useLayoutEffect(() => {
    if (!active) return
    const save = () => last.current()
    ref.current = save
    const leave = (e: BeforeUnloadEvent) => {
      if (!save()) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      if (ref.current === save) ref.current = null
    }
  }, [active, ref])
}

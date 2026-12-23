import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { type Catalog, type Editor, type Patch, read, persist } from './model.ts'

import { checkpoint, recover } from './recovery.ts'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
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
    return Array.isArray(items) ? items.filter((d) => safe(d)) : []
  }
  const fallbackKey =
    'aibo.plane.recovery.' + JSON.stringify([catalog.userId, workspace, catalog.deviceId])
  function safe(d: Draft) {
    return (
      d &&
      Id.safeParse(d.draftId).success &&
      Id.safeParse(d.project).success &&
      (!d.editId || Id.safeParse(d.editId).success) &&
      (!d.accept || Id.safeParse(d.accept.id).success) &&
      d.seed &&
      changed(d.seed, {}, undefined)
    )
  }
  function backups() {
    const items = recover<Draft[]>(fallbackKey, [])
    return Array.isArray(items) ? items.filter(safe) : []
  }
  function recoverDraft(draft: Draft) {
    if (!safe(draft)) return
    if (update(draft, draft)) return
    checkpoint(fallbackKey, [draft, ...backups().filter((d) => d.draftId !== draft.draftId)])
  }
  // Include legacy drafts written while viewing the whole workspace.
  const drafts = useMemo(() => {
    const projects = new Set(catalog.libraries.map((l) => l.id))
    const all = new Map([...['', ...projects].flatMap(entries), ...backups()].map((d) => [d.draftId, d]))
    return [...all.values()].filter(
      (d) => projects.has(d.project) && (!d.accept || catalog.role === 'owner')
    )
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
      setError(tr("Can't save the draft. Check the browser's storage, or keep writing."))
      return false
    }
    const backup = backups()
    if (backup.some((d) => d.draftId === draft.draftId)) {
      const rest = backup.filter((d) => d.draftId !== draft.draftId)
      checkpoint(fallbackKey, rest.length ? rest : null)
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
    notify(tr('Saved the draft on this device.'), () => update(draft, previous))
    return true
  }
  function discard(draft: Draft) {
    if (!update(draft)) return false
    notify(tr('Deleted the draft.'), () => update(draft, draft))
    return true
  }
  // A route can be replaced between submission and response. Remove
  // only the submitted snapshot or the draft it originally resumed.
  function finish(submitted: Draft) {
    const match = (d: Draft) => d.draftId === submitted.draftId
    const latest =
      backups().find(match) ?? entries(submitted.project).find(match) ?? entries('').find(match)
    if (!latest) return
    const same = (d?: Draft) => JSON.stringify(d?.seed) === JSON.stringify(latest.seed)
    if (same(submitted) || same(drafts.find(match))) update(latest)
  }
  return { drafts, discard, preserve, finish, handoff, recoverDraft }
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
export function useHandoff(ref: Handoff, active: boolean, close: () => boolean, backup: () => void) {
  const last = useRef(close)
  const latestBackup = useRef(backup)
  const released = useRef(false)
  useLayoutEffect(() => {
    last.current = close
    latestBackup.current = backup
  })
  useLayoutEffect(() => {
    if (!active) return
    released.current = false
    const save = () => released.current || last.current()
    ref.current = save
    const leave = (e: BeforeUnloadEvent) => {
      if (!save()) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    const snapshot = () => {
      if (!released.current) latestBackup.current()
    }
    window.addEventListener('pagehide', snapshot)
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      window.removeEventListener('pagehide', snapshot)
      if (ref.current === save) ref.current = null
      snapshot()
    }
  }, [active, ref])
  return () => {
    released.current = true
  }
}

import { useSyncExternalStore } from 'react'
import { Id } from '@aibo/protocol'
import { usePlane } from './context.tsx'

// The displayed list scope may change while visiting the inbox. Keep the
// original login + exact API resource, never a project-wide "last approval".
const volatile = new Map<string, string>()
// A modal can close and reopen before the first response arrives.
const pending = new Set<string>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function publish() {
  for (const fn of listeners) fn()
}
function recall(key: string) {
  try {
    return sessionStorage.getItem(key) || volatile.get(key)
  } catch {
    return volatile.get(key)
  }
}
function remember(key: string, id?: string) {
  if (id) volatile.set(key, id)
  else volatile.delete(key)
  try {
    if (id) sessionStorage.setItem(key, id)
    else sessionStorage.removeItem(key)
  } catch {
    /* The same window still has its in-memory retry. */
  }
}

export function useDeletion(projectId: string, url: string) {
  const c = usePlane()
  const key =
    'aibo.plane.delete.' +
    JSON.stringify([c.catalog.deviceId, c.p.userId, c.p.workspaceId, projectId, url])
  const state = useSyncExternalStore(subscribe, () => (pending.has(key) ? null : (recall(key) ?? '')))
  const busy = state === null
  const approval = state ?? recall(key)
  async function remove(success: () => void) {
    if (busy || pending.has(key)) return
    pending.add(key)
    publish()
    try {
      await c.run(async () => {
        try {
          await c.client.request(url + (approval ? '?approvalId=' + encodeURIComponent(approval) : ''), {
            method: 'DELETE'
          })
        } catch (e) {
          const { code, details } = e as { code?: string; details?: { approvalId?: string } }
          const parsed = Id.safeParse(details?.approvalId)
          if (code === 'approval_required' && parsed.success) remember(key, parsed.data)
          else if (code === 'invalid_approval' || code === 'not_found') remember(key)
          throw e
        }
        remember(key)
        c.reload()
        c.refresh()
        success()
      })
    } finally {
      pending.delete(key)
      publish()
    }
  }
  return { busy, remove, label: approval ? '승인 후 삭제' : '삭제 요청' }
}

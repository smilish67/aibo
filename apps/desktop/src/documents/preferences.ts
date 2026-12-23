import type { DocumentMode } from '@aibo/canvas-bridge'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Id } from '@aibo/protocol'
import { locale } from '@aibo/words'

// One independent key so a stale star or template change in another area
// cannot overwrite home. Project IDs are shared across local worktrees.
const homeKey = (user: string, project: string) => 'aibo:home:' + JSON.stringify([user, project])

export function getProjectHome(user: string, project: string) {
  try {
    return Id.safeParse(localStorage.getItem(homeKey(user, project))).data
  } catch {
    return undefined
  }
}

function subscribeHome(refresh: () => void) {
  window.addEventListener('storage', refresh)
  window.addEventListener('aibo:home-changed', refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener('aibo:home-changed', refresh)
  }
}

export function useProjectHome(user: string, project: string) {
  const home = useSyncExternalStore(subscribeHome, () => getProjectHome(user, project))
  function setHome(id?: string) {
    const key = homeKey(user, project)
    try {
      if (id) localStorage.setItem(key, id)
      else localStorage.removeItem(key)
    } catch {
      return false
    }
    // Browsers send storage only to other windows.
    window.dispatchEvent(new Event('aibo:home-changed'))
    return true
  }
  return { home, setHome }
}

export type Preferences = {
  mode: DocumentMode | 'ask'
  template?: string
  starred: string[]
  pinned: boolean
}

export function getPreferences(scope: string): Preferences {
  const fallback: Preferences = { mode: 'page', starred: [], pinned: false }
  try {
    const user = JSON.parse(localStorage.getItem(scope) || '{}')
    const { mode, template, starred, pinned } = user
    return {
      mode: mode === 'ask' || mode === 'edgeless' ? mode : 'page',
      template: Id.safeParse(template).success ? template : undefined,
      starred: Array.isArray(starred) ? starred.filter((value) => Id.safeParse(value).success) : [],
      pinned: pinned === true
    }
  } catch {
    return fallback
  }
}

export function useDocumentPreferences(scope: string) {
  const key = 'aibo:pages:' + scope
  const [settings, apply] = useState(() => getPreferences(key))
  // Every mounted area edits the same set of project preferences. A stale
  // list must not overwrite a star or default template from another area.
  useEffect(() => {
    function refresh(event: Event) {
      if (event instanceof StorageEvent && event.key !== null && event.key !== key) return
      apply(getPreferences(key))
    }
    window.addEventListener('storage', refresh)
    window.addEventListener(key, refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener(key, refresh)
    }
  }, [key])
  const change = (patch: Partial<Preferences>) => {
    const next = { ...settings, ...patch }
    apply(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      window.dispatchEvent(new Event(key))
    } catch {
      /* Keep in this window. */
    }
  }
  const star = (id: string) =>
    change({
      starred: settings.starred.includes(id)
        ? settings.starred.filter((k) => k !== id)
        : [id, ...settings.starred]
    })
  return { settings, change, star }
}
export type PreferenceActions = ReturnType<typeof useDocumentPreferences>
export const date = (value: string) =>
  new Intl.DateTimeFormat(locale(), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(value))

import type { DocumentMode } from '@aibo/canvas-bridge'
import { useState } from 'react'
import { Id } from '@aibo/protocol'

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
  const change = (patch: Partial<Preferences>) => {
    const next = { ...settings, ...patch }
    apply(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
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
  new Intl.DateTimeFormat('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(value))

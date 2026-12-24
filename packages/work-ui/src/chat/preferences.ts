/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Extended the device preference store for account/workspace JSON preferences, drafts and local focus deadlines.
 * 2026-12-20: Respect an explicit share choice on an empty reply until content is cleared.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/device-preference.ts
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/focus/state.ts
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useMemo, useSyncExternalStore, useState, useEffect, useRef } from 'react'
import type { Props } from '../shared.tsx'
import type { FileInfo, Room } from '../feed.ts'

export const FAVORITES = 'starred'
export type Preferences = {
  compact: boolean
  narrow: boolean
  modEnter: boolean
  format: boolean
  viewing: boolean
  thread: 'sheet' | 'right' | 'main'
  focusUntil: number
  groups: { id: string; name: string }[]
  /** The folder a conversation was put into, or the favourites. */
  placement: Record<string, string>
  hidden: Record<string, boolean>
  manual: Record<string, string>
  mutedThreads: Record<string, boolean>
  sections: Record<string, SectionFilter>
}
export type SectionFilter = {
  limit?: number
  sort?: 'latest' | 'name'
  unreadFirst?: boolean
  onlyUnread?: boolean
  days?: number
  collapsed?: boolean
}
const defaults: Preferences = {
  compact: false,
  narrow: false,
  modEnter: false,
  format: true,
  viewing: false,
  thread: 'sheet',
  focusUntil: 0,
  groups: [],
  placement: {},
  hidden: {},
  manual: {},
  mutedThreads: {},
  sections: {}
}
export type Settings = ReturnType<typeof useSettings>
export function scope(p: Props) {
  return 'aibo.buzz.v1.' + JSON.stringify([p.userId, p.workspaceId])
}
// Rejoining a private conversation creates a new grant, including when
// revocation happened while this window was showing a different app.
export function accessKey(room: Room) {
  return JSON.stringify([
    room.id,
    room.kind === 'public' ? null : room.joinedAt,
    room.projectId,
    room.viewerGuest
  ])
}
export function draftKey(p: Props, room: Room, parent?: string) {
  return scope(p) + '.draft.' + JSON.stringify([accessKey(room), parent])
}
export function pruneDrafts(p: Props, rooms: Room[], project?: string) {
  const prefix = scope(p) + '.draft.'
  const valid = new Set(rooms.map(accessKey))
  const keys = new Set(unsavedPreference.keys())
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) keys.add(key)
  } catch {
    /* storage unavailable */
  }
  for (const key of keys) {
    if (!key.startsWith(prefix)) continue
    try {
      const [access] = JSON.parse(key.slice(prefix.length))
      if (valid.has(access)) continue
      const [, , ownerProject] = JSON.parse(access)
      if (project && project !== ownerProject) continue
    } catch {
      if (project) continue
    }
    save(key, '')
  }
}
export type Draft = { text: string; files: FileInfo[]; target?: string; share?: boolean }
const blank: Draft = { text: '', files: [] }

// Keep a choice active in this window when storage is disabled or full.
const unsavedPreference = new Map<string, string>()
function read(key: string) {
  try {
    return unsavedPreference.get(key) ?? localStorage.getItem(key) ?? ''
  } catch {
    return unsavedPreference.get(key) ?? ''
  }
}
function parse<T>(raw: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(raw) }
  } catch {
    return fallback
  }
}
function subscribe(key: string, listener: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    unsavedPreference.delete(key)
    listener()
  }
  window.addEventListener(key, listener)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener(key, listener)
    window.removeEventListener('storage', storage)
  }
}
function save(key: string, raw: string) {
  try {
    if (raw) localStorage.setItem(key, raw)
    else localStorage.removeItem(key)
    unsavedPreference.delete(key)
  } catch {
    unsavedPreference.set(key, raw)
  }
  window.dispatchEvent(new Event(key))
}
function usePreference(key: string) {
  const watch = useMemo(() => (fn: () => void) => subscribe(key, fn), [key])
  return useSyncExternalStore(watch, () => read(key))
}
export function useSettings(p: Props) {
  const key = scope(p)
  const raw = usePreference(key)
  const saved = useMemo(() => parse<Partial<Preferences>>(raw, {}), [raw])
  const prefs = useMemo(() => ({ ...defaults, ...saved }), [saved])
  const update = (changes: Partial<Preferences> | ((current: Preferences) => Partial<Preferences>)) => {
    // An unrelated edit must not turn the thread default into a saved choice.
    const current = parse<Partial<Preferences>>(read(key), {})
    const patch = typeof changes === 'function' ? changes({ ...defaults, ...current }) : changes
    save(key, JSON.stringify({ ...current, ...patch }))
  }
  useEffect(() => {
    if (!prefs.focusUntil) return
    const timer = setTimeout(
      () => update({ focusUntil: 0 }),
      Math.max(0, Math.min(prefs.focusUntil - Date.now(), 2 ** 31 - 1))
    )
    return () => clearTimeout(timer)
  }, [prefs.focusUntil])
  return {
    prefs,
    update,
    savedThread: saved.thread,
    unsaved: unsavedPreference.has(key),
    focusing: prefs.focusUntil > Date.now()
  }
}
export const useHasDraft = (key: string) => !!usePreference(key)

// Sensitive or authentication-like text must never go to disk.
export function privateText(text: string) {
  return /(?:\p{Nd}[ .-]*){6}|암호|비밀\s*번호|인증\s*(번호|코드)|토큰|パスワード|パスコード|暗証|認証(?:番号|コード|キー)|確認コード|トークン|秘密鍵|ワンタイム|密码|口令|验证码|校验码|动态码|令牌|密钥|私钥|password|passcode|bearer|(?:api|private)[ _-]?key|secret|authorization|token\b|\botp\b|(?:sk-|ghp_|github_pat_|eyJ)[\w-]{8,}|[\w-]{43,}/iu.test(
    text.normalize('NFKC').replace(/\p{Cf}/gu, '')
  )
}
export function useDraft(key: string) {
  const [draft, setDraft] = useState(() => parse(read(key), blank))
  const current = useRef(draft)
  const last = useRef(read(key))
  const editing = useRef(false)
  const [conflict, setConflict] = useState(false)
  const [temporary, setTemporary] = useState(false)
  function accept() {
    last.current = read(key)
    current.current = parse(last.current, blank)
    setDraft(current.current)
    setConflict(false)
    setTemporary(unsavedPreference.has(key))
    editing.current = false
  }
  useEffect(
    () =>
      subscribe(key, () => {
        if (read(key) === last.current) return
        if (editing.current) setConflict(true)
        else accept()
      }),
    [key]
  )
  function persist(next: Draft, force = false) {
    current.current = next
    setDraft(next)
    if (!force && (conflict || read(key) !== last.current)) {
      setConflict(true)
      return
    }
    setConflict(false)
    const sensitive = privateText(next.text) || next.files.some((f) => privateText(f.filename))
    const raw = next.text || next.files.length || next.target ? JSON.stringify(next) : ''
    last.current = raw
    if (sensitive) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* storage disabled */
      }
      unsavedPreference.set(key, raw)
      window.dispatchEvent(new Event(key))
    } else save(key, raw)
    setTemporary(unsavedPreference.has(key))
  }
  function change(patch: Partial<Draft>) {
    const next = { ...current.current, ...patch }
    if ((!next.text && !next.files.length && !patch.share) || next.target) next.share = false
    editing.current = !!(next.text || next.files.length || next.target)
    persist(next)
  }
  return {
    draft,
    change,
    current,
    temporary,
    conflict,
    load: accept,
    keep: () => persist(current.current, true),
    ready: () => {
      if (read(key) !== last.current) {
        setConflict(true)
        return false
      }
      return !conflict
    },
    clear: () => {
      editing.current = false
      persist(blank)
    }
  }
}

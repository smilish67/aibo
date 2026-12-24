import { useSyncExternalStore } from 'react'

// Pages this PC visited, for the start page, suggestions and tab icons. Kept in
// the window's own storage: no server, no sync, no query strings.
export type Visit = { url: string; title: string; icon?: string; count: number; at: number }
const key = 'aibo-web-history'
let visits: Visit[] = []
try {
  const saved = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (Array.isArray(saved)) visits = saved.filter((v) => typeof v?.url === 'string').slice(0, 300)
} catch {}
const watchers = new Set<() => void>()
function save(next: Visit[]) {
  visits = next.sort((a, b) => b.at - a.at).slice(0, 300)
  try {
    localStorage.setItem(key, JSON.stringify(visits))
  } catch {}
  for (const f of watchers) f()
}
/** Query strings can carry sign-in answers. Search pages keep only their words. */
export function plain(value: string) {
  const url = new URL(value)
  const query = url.searchParams.get('q')
  return (
    url.origin +
    url.pathname +
    (query && /\/search$/.test(url.pathname) ? '?q=' + encodeURIComponent(query) : '')
  )
}
/** How an address is read. A page in the folder of the project has one that says nothing, so there
 * it is its file. */
export const readable = (url: string) =>
  /^http:\/\/[0-9a-f]{20}\.localhost:\d+\//.test(url)
    ? decodeURIComponent(new URL(url).pathname.slice(1)) || 'index.html'
    : url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
export function visited(value: string, title: string, icon?: string) {
  const url = plain(value)
  const before = visits.find((v) => v.url === url)
  const fresh = !before || Date.now() - before.at > 60_000
  if (before && !fresh && before.title === title && (before.icon ?? icon) === icon) return
  save([
    {
      url,
      title: title || before?.title || new URL(url).hostname,
      icon: icon ?? before?.icon,
      count: (before?.count ?? 0) + (fresh ? 1 : 0),
      at: Date.now()
    },
    ...visits.filter((v) => v !== before)
  ])
}
export function forget(url: string) {
  const before = visits
  save(visits.filter((v) => v.url !== url))
  return () => save(before)
}
export function useVisits() {
  return useSyncExternalStore(
    (f) => {
      watchers.add(f)
      return () => watchers.delete(f)
    },
    () => visits
  )
}
export function iconOf(url: string | undefined) {
  if (!url || !URL.canParse(url)) return
  const { origin } = new URL(url)
  return visits.find((v) => v.icon && v.url.startsWith(origin + '/'))?.icon
}
/** The pages someone actually returns to, one per site. */
export function favourites(all: Visit[], limit = 8) {
  const sites = new Map<string, Visit & { score: number }>()
  for (const v of all) {
    const { host, pathname } = new URL(v.url)
    if (pathname.endsWith('/search')) continue
    const days = (Date.now() - v.at) / 86_400_000
    const score = v.count / (1 + days / 4)
    const best = sites.get(host)
    if (!best || best.score < score) sites.set(host, { ...v, score })
  }
  return [...sites.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}
export function matching(all: Visit[], query: string, limit = 6) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return all
    .filter((v) => words.every((w) => (v.url + ' ' + v.title).toLowerCase().includes(w)))
    .sort((a, b) => b.count - a.count || b.at - a.at)
    .slice(0, limit)
}

/** What typing in an address bar means: an address when it looks like one, otherwise a search. */
export function address(value: string): string | undefined {
  const raw = value.trim()
  if (!raw || /[\\\u0000-\u001f]/.test(raw)) return
  const check = (text: string) => {
    if (!URL.canParse(text)) return
    const url = new URL(text)
    return /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      url.origin !== location.origin &&
      url.href.length <= 4096
      ? url.href
      : undefined
  }
  if (/^https?:\/\//i.test(raw)) return check(raw)
  const local = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?(?:[/?#]|$)/i
  if (local.test(raw)) return check('http://' + raw)
  if (/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?::\d+)?(?:[/?#]\S*)?$/u.test(raw))
    return check('https://' + raw)
  if (/^[a-z][\w+.-]*:\S*$/i.test(raw)) return
  return 'https://www.google.com/search?q=' + encodeURIComponent(raw.slice(0, 1000))
}

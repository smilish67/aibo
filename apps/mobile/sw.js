// The app itself opens without a network. What it shows always comes from the person's own PC, and
// only the character is kept, because she is large and rarely changes.
const looks = 'aibo-looks'
const to = 'aibo-to'
const scope = self.registration.scope

self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(shell)
      .then((cache) => cache.addAll(assets))
      .then(() => self.skipWaiting())
  )
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (![shell, looks, to].includes(name)) await caches.delete(name)
      await self.clients.claim()
    })()
  )
)

const soon = (ms) => new Promise((_, fail) => setTimeout(fail, ms, Error('slow')))
async function page(request) {
  const cache = await caches.open(shell)
  try {
    const fresh = await Promise.race([fetch(request), soon(3000)])
    if (fresh.ok) return fresh
    throw Error()
  } catch {
    return (await cache.match(scope, { ignoreVary: true })) ?? fetch(request)
  }
}
async function file(request) {
  const cache = await caches.open(shell)
  const known = await cache.match(request, { ignoreVary: true })
  if (known) return known
  const fresh = await fetch(request)
  if (fresh.ok) await cache.put(request, fresh.clone())
  return fresh
}
// She appears at once, and what is new about her is there the next time. A phone that is no
// longer let in forgets her.
async function look(request, event) {
  const cache = await caches.open(looks)
  const known = await cache.match(request, { ignoreVary: true })
  const etag = known?.headers.get('etag')
  const again = fetch(request, {
    ...(etag ? { headers: { 'if-none-match': etag } } : {}),
    cache: 'no-store'
  }).then(async (fresh) => {
    if (fresh.ok) await cache.put(request, fresh.clone())
    else if (fresh.status !== 304) await cache.delete(request)
    return fresh
  })
  if (!known) return again
  event.waitUntil(again.catch(() => {}))
  return known
}
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (request.mode === 'navigate' && url.href.startsWith(scope)) event.respondWith(page(request))
  else if (url.href.startsWith(scope + 'assets/')) event.respondWith(file(request))
  else if (/^\/api\/workspaces\/[^/]+\/characters\/[^/]+\/assets\//.test(url.pathname))
    event.respondWith(look(request, event))
})

self.addEventListener('push', (event) => {
  let letter = {}
  try {
    letter = event.data.json()
  } catch {}
  const { title = '아이보', body = '', tag, badge = 0 } = letter
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        tag,
        icon: 'icon-192.png',
        data: { to: letter.to }
      }),
      badge ? navigator.setAppBadge?.(badge) : navigator.clearAppBadge?.()
    ]).catch(() => {})
  )
})
// The page may be starting, asleep or in front. It finds the note in every case.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = event.notification.data?.to ?? ''
  event.waitUntil(
    (async () => {
      const cache = await caches.open(to)
      await cache.put('to', new Response(target))
      const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (!open) return self.clients.openWindow(scope)
      open.postMessage({ aibo: 'to' })
      await open.focus()
    })()
  )
})

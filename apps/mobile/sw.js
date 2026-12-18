// Authenticated data, voice, and mounted assets stay under Core's own cache policy.
self.addEventListener('install', (event) =>
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(assets)))
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('aibo-mobile-') && name !== cacheName) await caches.delete(name)
      await self.clients.claim()
    })()
  )
)
const files = new Set(assets.map((path) => new URL(path, self.registration.scope).href))
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !files.has(event.request.url)) return
  // Only immutable local build assets and the public shell are listed here. Module
  // fetches may set Origin even though the install fetch did not (Vary: Origin).
  event.respondWith(
    caches
      .open(cacheName)
      .then(
        async (cache) =>
          (await cache.match(event.request.url, { ignoreVary: true })) || fetch(event.request)
      )
  )
})

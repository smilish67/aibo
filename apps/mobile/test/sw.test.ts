import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8')
const home = 'https://pc.example/mobile/'
const books = { ko: './assets/ko.js', ja: './assets/ja.js' }
type Handler = (event: any) => void

/** The worker of the app, with caches in memory and a network that can be taken away. */
function worker(shell = 'aibo-1', kept = new Map<string, Map<string, Response>>()) {
  const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, home).href
  const cache = (name: string) => {
    const files = kept.get(name) ?? new Map<string, Response>()
    kept.set(name, files)
    return {
      match: async (r: Request | string) => files.get(key(r))?.clone(),
      put: async (r: Request | string, value: Response) => void files.set(key(r), value),
      delete: async (r: Request | string) => files.delete(key(r)),
      add: async (path: string) => void files.set(key(path), await net(new Request(key(path)))),
      addAll: async (list: string[]) => {
        for (const path of list) files.set(key(path), await net(new Request(key(path))))
      }
    }
  }
  const caches = {
    open: async (name: string) => cache(name),
    keys: async () => [...kept.keys()],
    delete: async (name: string) => kept.delete(name)
  }
  const asked: Request[] = []
  let answer: (r: Request) => Response | Promise<Response> = (r) => new Response('new ' + r.url)
  const net = async (r: Request, init?: RequestInit) => {
    const request = new Request(r, init)
    asked.push(request)
    return answer(request)
  }
  const handlers: Record<string, Handler> = {}
  const windows: { said: object[]; focused: number; postMessage(m: object): void; focus(): void }[] = []
  const shown: { title: string; options: any }[] = []
  const opened: string[] = []
  let badge: number | undefined
  const self = {
    registration: {
      scope: home,
      showNotification: async (title: string, options: object) => void shown.push({ title, options })
    },
    addEventListener: (name: string, handler: Handler) => (handlers[name] = handler),
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: async (url: string) => void opened.push(url)
    }
  }
  const navigator = {
    setAppBadge: async (n: number) => void (badge = n),
    clearAppBadge: async () => void (badge = 0)
  }
  Function(
    ...['self', 'caches', 'fetch', 'location', 'navigator'],
    `const shell = ${JSON.stringify(shell)}, assets = ['./', './assets/app.js'], books = ${JSON.stringify(books)}\n${source}`
  )(self, caches, net, { origin: 'https://pc.example' }, navigator)
  const fire = async (name: string, event: object) => {
    const work: Promise<unknown>[] = []
    let reply: Promise<Response> | undefined
    handlers[name]!({
      ...event,
      waitUntil: (p: Promise<unknown>) => work.push(p),
      respondWith: (p: Promise<Response>) => (reply = p)
    })
    const response = await reply
    await Promise.all(work)
    return response
  }
  return {
    kept,
    asked,
    windows,
    shown,
    opened,
    fire,
    badge: () => badge,
    answers: (next: typeof answer) => void (answer = next),
    get: (path: string, mode = 'cors') => {
      const request = new Request(new URL(path, home))
      Object.defineProperty(request, 'mode', { value: mode })
      return fire('fetch', { request })
    }
  }
}

test('the app opens without the PC, and is fresh when the PC is there', async () => {
  const w = worker()
  await w.fire('install', {})
  assert.equal(await (await w.get('./?k=1', 'navigate'))!.text(), 'new ' + home + '?k=1')
  w.answers(() => Promise.reject(Error('no network')))
  assert.equal(await (await w.get('./', 'navigate'))!.text(), 'new ' + home)
  assert.equal(await (await w.get('./assets/app.js'))!.text(), 'new ' + home + 'assets/app.js')
  // The PC answers, but Aibo is not running there.
  w.answers(() => new Response('bad gateway', { status: 502 }))
  assert.equal(await (await w.get('./', 'navigate'))!.text(), 'new ' + home)
})

test('without the PC it still speaks the language that was chosen, also after a change', async () => {
  const w = worker()
  let lang = 'ko'
  w.answers((r) => {
    const { pathname } = new URL(r.url)
    if (!pathname.endsWith('/')) return new Response(pathname)
    return new Response(`<html lang="${lang}"><script src="./assets/app.js"></script>`)
  })
  await w.fire('install', {})
  const kept = () => [...w.kept.get('aibo-1')!.keys()].map((url) => url.replace(home, './')).sort()
  assert.deepEqual(kept(), ['./', './assets/app.js', './assets/ko.js'], 'and only that one')

  // The page comes anew after a change, and asks for its own words.
  lang = 'ja'
  await w.get('./', 'navigate')
  await w.get('./assets/ja.js')
  w.answers(() => Promise.reject(Error('no network')))
  assert.match(await (await w.get('./', 'navigate'))!.text(), /lang="ja"/)
  assert.equal(await (await w.get('./assets/ja.js'))!.text(), '/mobile/assets/ja.js')

  // A page of a newer app waits for that app, or it would ask for files nobody has kept.
  w.answers(() => new Response('<html lang="en"><script src="./assets/newer.js"></script>'))
  await w.get('./', 'navigate')
  w.answers(() => Promise.reject(Error('no network')))
  assert.match(await (await w.get('./', 'navigate'))!.text(), /lang="ja"/)
})

test('a new version leaves nothing of the old one', async () => {
  const old = worker('aibo-1')
  await old.fire('install', {})
  const next = worker('aibo-2', old.kept)
  await next.fire('install', {})
  await next.fire('activate', {})
  assert.deepEqual([...next.kept.keys()], ['aibo-2'])
})

test('what is on the PC is never kept, except how she looks', async () => {
  const w = worker()
  for (const path of ['/api/workspaces', '/api/workspaces/w/projects/p/conversation', '/other/'])
    assert.equal(await w.get(path), undefined, path)
  assert.equal(await w.fire('fetch', { request: new Request(home, { method: 'POST' }) }), undefined)
  assert.equal(
    await w.get('https://elsewhere.example/api/workspaces/w/characters/c/assets/a'),
    undefined
  )
  assert.equal(w.kept.size, 0)

  const look = '/api/workspaces/w/characters/c/assets/model.moc3'
  w.answers(() => new Response('one', { headers: { etag: '"1"' } }))
  assert.equal(await (await w.get(look))!.text(), 'one')
  // Known, so shown at once. The change is there the next time.
  w.answers(() => new Response('two', { headers: { etag: '"2"' } }))
  assert.equal(await (await w.get(look))!.text(), 'one')
  assert.equal(w.asked.at(-1)!.headers.get('if-none-match'), '"1"')
  w.answers(() => new Response(null, { status: 304 }))
  assert.equal(await (await w.get(look))!.text(), 'two')
  w.answers(() => Promise.reject(Error('no network')))
  assert.equal(await (await w.get(look))!.text(), 'two')
  // Sent away at the PC.
  w.answers(() => new Response('{}', { status: 401 }))
  await w.get(look)
  assert.equal((await w.get(look))!.status, 401)
})

test('a letter is shown, and a touch on it leads to its place', async () => {
  const w = worker()
  const data = { title: '아이보', body: '끝났어요', tag: 't', badge: 2, to: 'work/s1' }
  await w.fire('push', { data: { json: () => data } })
  assert.equal(w.shown[0]!.title, '아이보')
  assert.deepEqual(w.shown[0]!.options.data, { to: 'work/s1' })
  assert.equal(w.badge(), 2)
  // One that cannot be read is still shown: the phone takes the right away from an app that stays silent.
  await w.fire('push', { data: null })
  assert.equal(w.shown.length, 2)
  assert.equal(w.badge(), 0)

  const notification = { close() {}, data: { to: 'work/s1' } }
  await w.fire('notificationclick', { notification })
  assert.deepEqual(w.opened, [home])
  const left = async () =>
    (await w.kept
      .get('aibo-to')!
      .get(home + 'to')!
      .clone()
      .text()) as string
  assert.equal(await left(), 'work/s1')
  const page = {
    said: [] as object[],
    focused: 0,
    postMessage: (m: object) => void page.said.push(m),
    focus: () => void page.focused++
  }
  w.windows.push(page)
  await w.fire('notificationclick', { notification: { close() {}, data: {} } })
  assert.deepEqual([page.said, page.focused, w.opened.length], [[{ aibo: 'to' }], 1, 1])
  assert.equal(await left(), '')
})

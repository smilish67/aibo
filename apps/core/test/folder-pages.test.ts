import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import type { TabSpace } from '@aibo/protocol'
import { installAssistant } from '../src/assistant/index.ts'
import type { Context } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import {
  fileOfPage,
  forPerson,
  installFolderPages,
  onTrial,
  pagesOfFolders,
  reached
} from '../src/desktop/folder-pages.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

// A web page in the folder of a project opens as the page it is (docs/policy.md, H7).

let restore: () => void
let root: string
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-folder-pages-'))
  restore = await fakeAgent(root, 'agy')
})
after(async () => {
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

const page =
  '<!doctype html>\n<title>대여 장부</title>\n<script src="/app.js"></script>\n<h1>대여</h1>\n'
async function place(t: TestContext) {
  const pc = windowProcess()
  const app = await live(t, [
    async (c) => void c.app.decorate('pcTerminals', pc),
    installWork,
    installDesk,
    installDesktop,
    installAssistant
  ])
  const { owner, project, ctx } = app
  const [area] = await owner.api(project + '/areas')
  const folder = area.folder as string
  const put = async (path: string, text: string) => {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), text)
  }
  await put('index.html', page)
  await put('app.js', 'let n = 1\n')
  return { ...app, pc, folder, put, pages: pagesOfFolders(ctx)! }
}
/** What a browser gets. A name that ends in localhost leads every browser to this PC, and Node not. */
function get(url: string, { method = 'GET', host = new URL(url).host, path = '' } = {}) {
  const at = new URL(url)
  return new Promise<{ status: number; type: string; head: NodeJS.Dict<unknown>; text: string }>(
    (done, failed) =>
      request(
        { host: '127.0.0.1', port: at.port, method, path: path || at.pathname, headers: { host } },
        (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (text += chunk))
          res.on('end', () =>
            done({
              status: res.statusCode!,
              type: String(res.headers['content-type'] ?? ''),
              head: res.headers,
              text
            })
          )
        }
      )
        .on('error', failed)
        .end()
  )
}

test('H7, S2: a page of the folder comes with what lies beside it, and with nothing else', async (t) => {
  const { folder, put, pages } = await place(t)
  await put('.env', 'KEY=1')
  await put('docs/.notes/a.html', 'x')
  await put('docs/index.html', 'docs')
  await put('data.json', '{}')
  await put('style.css', 'h1{}')
  const keys = ['credentials.json', 'service-account.json', 'server.key', 'id_rsa', 'secrets/live.txt']
  for (const path of keys) await put(path, 'x')
  await symlink(join(folder, 'server.key'), join(folder, 'plain.txt'))
  await put('tokens/index.html', 'colors')
  const outside = join(root, 'outside.html')
  await writeFile(outside, 'secret')
  await symlink(outside, join(folder, 'link.html'))
  await symlink(root, join(folder, 'way-out'))

  const found = await pages.find(folder, 'index.html')
  assert.equal(found!.title, '대여 장부')
  assert.match(found!.url, /^http:\/\/[0-9a-f]{20}\.localhost:\d+\/index\.html$/)
  // However somebody writes where it is, it is the same page.
  const whole = join(folder, 'index.html')
  for (const path of ['./index.html', whole, 'file://' + encodeURI(whole)])
    assert.equal((await pages.find(folder, path))?.url, found!.url, path)
  for (const path of [
    'app.js',
    'gone.html',
    '../index.html',
    outside,
    'link.html',
    'docs/.notes/a.html'
  ])
    assert.equal(await pages.find(folder, path), undefined, path)

  const got = await get(found!.url)
  assert.deepEqual([got.status, got.type], [200, 'text/html; charset=utf-8'])
  assert.ok(got.text.startsWith(page))
  const from = (path: string) => get(found!.url, { path })
  const kinds = {
    '/app.js': 'text/javascript; charset=utf-8',
    '/style.css': 'text/css; charset=utf-8',
    '/data.json': 'application/json; charset=utf-8',
    '/': 'text/html; charset=utf-8',
    '/docs/': 'text/html; charset=utf-8',
    '/tokens/': 'text/html; charset=utf-8'
  }
  for (const [path, type] of Object.entries(kinds)) assert.equal((await from(path)).type, type, path)
  const moved = await from('/docs')
  assert.deepEqual([moved.status, moved.head.location], [302, '/docs/'])
  // A page without a name goes by its file.
  assert.match((await from('/docs/')).text, /^docs<title>index\.html<\/title>/)
  for (const path of [
    '/.env',
    '/docs/.notes/a.html',
    '/link.html',
    '/way-out/outside.html',
    '/..%2f..%2foutside.html',
    '/%2e%2e/outside.html',
    '/gone.html',
    '/.aibo/other',
    '/plain.txt',
    ...keys.map((path) => '/' + path)
  ])
    assert.equal((await from(path)).status, 404, path)
  assert.equal((await get(found!.url, { method: 'POST' })).status, 405)
  // Another site neither reaches it nor gets anything of it. Only the whole name opens it.
  for (const host of ['localhost', '127.0.0.1', 'example.com', '0'.repeat(20) + '.localhost'])
    assert.equal((await get(found!.url, { host: `${host}:${new URL(found!.url).port}` })).status, 404)
  assert.equal(got.head['cross-origin-resource-policy'], 'same-origin')
  assert.equal(got.head['access-control-allow-origin'], undefined)
})

test('it comes anew when something of it changes, in every place where it is open', async (t) => {
  const { folder, put, pages } = await place(t)
  const { url } = (await pages.find(folder, 'index.html'))!
  const version = async () => (await get(url, { path: '/.aibo/version' })).text
  const loaded = (text: string) => /src="\/\.aibo\/page\.js\?(\d+)"/.exec(text)?.[1]
  const first = await get(url)
  await get(url, { path: '/app.js' })
  await get(url, { path: '/data.json' })
  assert.equal(loaded(first.text), await version())
  await put('app.js', 'let n = 22\n')
  const now = await version()
  assert.notEqual(now, loaded(first.text))
  assert.equal(loaded((await get(url)).text), now)
  await get(url, { path: '/app.js' })
  // Nothing changed since, however many ask.
  assert.deepEqual(await Promise.all([version(), version()]), [now, now])
  // Data may change all the time, and the page asks for it by itself.
  await put('data.json', '{"n":1}')
  await get(url, { path: '/data.json' })
  await put('data.json', '{"n":2222}')
  assert.equal(await version(), now)

  // Aibo has one of its own. It is not loaded anew behind its back, but it can tell.
  const own = (await pages.find(folder, 'index.html', true))!
  assert.ok(onTrial(own.url) && !onTrial(url))
  assert.equal(new URL(own.url).host, 'try.' + new URL(url).host)
  assert.equal(forPerson(own.url), url)
  assert.equal(forPerson('https://example.com/a?b'), 'https://example.com/a?b')
  assert.equal(fileOfPage(own.url), 'index.html')
  assert.equal(fileOfPage('http://localhost:5173/index.html'), undefined)
  assert.equal(await pages.outdated(own.url), false)
  assert.equal(loaded((await get(own.url)).text), undefined)
  assert.equal(await pages.outdated(own.url), false)
  await utimes(join(folder, 'index.html'), new Date(), new Date(Date.now() + 5000))
  assert.equal(await pages.outdated(own.url), true)
  await get(own.url)
  assert.equal(await pages.outdated(own.url), false)
})

test('a page that was left open is there again under the same address', async (t) => {
  const { folder, ctx, pages, data } = await place(t)
  const { url } = (await pages.find(folder, 'index.html'))!
  const { port, secret } = JSON.parse(await readFile(join(data, 'folder-pages.json'), 'utf8'))
  assert.equal(String(port), new URL(url).port)
  assert.equal(secret.length, 64)
  // Somebody else has the place just now. The page is there, and the place is not given up.
  const next = { ...ctx } as Context
  await installFolderPages(next)
  const other = (await pagesOfFolders(next)!.find(folder, 'index.html'))!
  assert.notEqual(new URL(other.url).port, new URL(url).port)
  assert.equal(new URL(other.url).hostname, new URL(url).hostname)
  assert.equal(JSON.parse(await readFile(join(data, 'folder-pages.json'), 'utf8')).port, port)
  // Nobody has named the folder yet since the app is open.
  const late = { ...ctx } as Context
  await installFolderPages(late)
  const again = await pagesOfFolders(late)!.ready()
  assert.equal((await get(url.replace(String(port), String(again.port)))).status, 200)
})

test('a path is understood the way it is written in a Linux on Windows', () => {
  const linux = '\\\\wsl.localhost\\Ubuntu\\home\\kim\\app'
  assert.equal(reached(linux, '/home/kim/app/index.html'), linux + '\\index.html')
  assert.equal(reached(linux, 'file:///home/kim/app/%EA%B0%80.html'), linux + '\\가.html')
  assert.equal(reached(linux, 'index.html'), 'index.html')
  assert.equal(reached('C:\\work', '/mnt/c/work/index.html'), 'c:\\work/index.html')
  assert.equal(reached('C:\\work', 'file:///C:/work/a%20b.html'), 'C:/work/a b.html')
  assert.equal(reached('/home/kim', '/mnt/c/index.html'), '/mnt/c/index.html')
})

test('H7: Aibo tries a page in a copy of its own, and the person gets theirs', async (t) => {
  const app = await place(t)
  const { pc, owner, project, folder, pages } = app
  const ask = asking(app)
  const theirs = (await pages.find(folder, 'index.html'))!.url
  const own = (await pages.find(folder, 'index.html', true))!.url
  const open = new Map<string, string>()
  const acted: string[] = []
  const sight = (key: string) => {
    const url = open.get(key)!
    return { url, title: '대여 장부', site: new URL(url).hostname, personal: false }
  }
  /** A browser gets the script of the page as well. */
  const load = async (url: string) => {
    await get(url)
    await get(url, { path: '/app.js' })
  }
  Object.assign(pc.answers, {
    'page.owner': ({ url }: { url: string }) => ({ site: new URL(url).hostname, personal: false }),
    'page.now': ({ key }: { key: string }) => ({ running: open.has(key) }),
    'page.look': async ({ key, url }: { key: string; url: string }) => {
      if (!open.has(key)) await load(url)
      open.set(key, open.get(key) ?? url)
      return { ...sight(key), lines: ['[1] button 빌리기'] }
    },
    'page.about': ({ key }: { key: string }) => ({ kind: 'button', name: '빌리기', ...sight(key) }),
    'page.act': async ({ key, step }: { key: string; step: { do: string } }) => {
      acted.push(step.do)
      if (step.do === 'reload') await load(open.get(key)!)
      return { ...sight(key), events: [], opened: [] }
    }
  })
  const pagesOpen = async () => {
    const { tabs } = (await owner.api(project + '/tabs')) as TabSpace
    return tabs.filter(({ kind }) => kind === 'web').map(({ url, title }) => [url, title])
  }
  const click = ['use_page', { page: 'last', steps: [{ do: 'click', on: 1 }] }] as [string, unknown]
  const { said, steps } = await ask([
    ['look_at_page', { file: 'index.html' }],
    click,
    ['copy', join(folder, 'app.js')],
    click,
    ['look_at_page', { file: './index.html' }],
    click,
    ['look_at_page', { file: 'gone.html' }],
    ['look_at_page', { file: 'index.html', url: theirs }]
  ])
  assert.deepEqual(
    said.map(({ status }) => status),
    ['result', 'result', 'refused', 'result', 'result', 'refused', 'refused']
  )
  assert.match(said[2].message, /changed since/)
  // One page, loaded anew when a file of it was another one, and its name is that of its file.
  assert.deepEqual([[...open.values()], acted], [[own], ['click', 'reload', 'click']])
  assert.ok(steps.includes('index.html 읽기'), steps.join())
  // Nothing of it stays beside what the person has open.
  assert.deepEqual(await pagesOpen(), [])

  const { frames } = await ask([['open', { thing: 'index.html' }]])
  assert.deepEqual(await pagesOpen(), [[theirs, 'index.html']])
  assert.ok(frames.some((frame) => frame.type === 'tab' && frame.title === 'index.html' && !frame.quiet))
  // Named by the address of its own copy, it is theirs that comes up.
  await ask([['open', { thing: own }]])
  assert.deepEqual(await pagesOpen(), [[theirs, 'index.html']])
  await ask([['open', { thing: 'view-source:index.html' }]])
  const { tabs } = (await owner.api(project + '/tabs')) as TabSpace
  assert.deepEqual(
    tabs.slice(1).map(({ kind, title }) => [kind, title]),
    [
      ['web', 'index.html'],
      ['file', 'index.html']
    ]
  )

  const laid = await ask([['put_on_canvas', { file: 'index.html' }]])
  assert.match(laid.said[0].message, /in front of the user\. Whenever its files change/)
  await ask([['put_on_canvas', { file: 'app.js' }]])
  const cards = (await owner.api(project + '/board')) as { payload: Record<string, unknown> }[]
  assert.deepEqual(
    cards.map(({ payload: { window, url, path } }) => [window, url ?? path]),
    [
      ['page', theirs],
      ['file', 'app.js']
    ]
  )
})

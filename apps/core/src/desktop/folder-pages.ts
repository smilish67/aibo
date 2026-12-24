import { isUtf8 } from 'node:buffer'
import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, extname, isAbsolute, join, relative } from 'node:path'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import type { Context } from '../contract.ts'
import { lifeOf } from '../life.ts'

// A web page in the folder of a project is opened the way a browser gets it from a server: with the
// scripts and pictures that lie beside it, and anew as soon as one of them changes. Only this PC
// reaches it. Every folder has a name that nobody can guess, so what is entered in the pages of two
// projects stays apart. Aibo tries a page out under a second name, and what it enters there never
// turns up in front of the person.

const State = z.object({ port: z.number().int().min(1024).max(65535), secret: z.string().length(64) })
const place = /^(try\.)?([0-9a-f]{20})\.localhost(?::\d+)?$/
const types: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  xml: 'text/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  wasm: 'application/wasm',
  pdf: 'application/pdf'
}
const kindOf = (path: string) => types[extname(path).slice(1).toLowerCase()]
/** What a page is made of. Data beside it may change all the time, and the page asks for it itself. */
const makesPage = /^(?:text\/(?:html|javascript|css)|image\/|font\/)/

const own = { script: '/.aibo/page.js', version: '/.aibo/version' }
/** Whoever is at something in the page is not interrupted. It comes anew once they pause, and what
 * they had entered is there again: a browser forgets it. */
const script = `const was = new URL(document.currentScript.src).search
const kept = 'aibo:entered'
const entered = new Set()
let last = 0
for (const name of ['pointerdown', 'keydown', 'input', 'wheel'])
  addEventListener(
    name,
    (event) => {
      last = Date.now()
      if (name === 'input') entered.add(event.target)
    },
    { capture: true, passive: true }
  )
const place = (item) =>
  item.id
    ? '#' + CSS.escape(item.id)
    : item.parentElement
      ? place(item.parentElement) + '>:nth-child(' + (1 + [...item.parentElement.children].indexOf(item)) + ')'
      : ':root'
function keep() {
  const fields = [...entered].filter(
    (item) =>
      item.isConnected && item.matches('input, textarea, select') && !/^(password|file)$/.test(item.type)
  )
  const now = fields.map((item) => {
    const what = /^(checkbox|radio)$/.test(item.type) ? 'checked' : 'value'
    const at = item === document.activeElement && [item.selectionStart, item.selectionEnd]
    return { place: place(item), what, is: item[what], at }
  })
  sessionStorage.setItem(kept, JSON.stringify(now))
}
async function putBack() {
  let rest = JSON.parse(sessionStorage.getItem(kept) ?? '[]')
  sessionStorage.removeItem(kept)
  // A page may draw its fields a moment later.
  for (let i = 0; rest.length && i < 10; i++) {
    rest = rest.filter(({ place, what, is, at }) => {
      const item = document.querySelector(place)
      if (!item || !(what in item)) return true
      if (at) item.focus({ preventScroll: true })
      if (item[what] !== is) {
        Object.getOwnPropertyDescriptor(item.constructor.prototype, what).set.call(item, is)
        item.dispatchEvent(new Event('input', { bubbles: true }))
        // What somebody was still typing is not to be taken for finished.
        if (what === 'checked' || item.matches('select')) item.dispatchEvent(new Event('change', { bubbles: true }))
      }
      if (at && at[0] !== null) item.setSelectionRange(...at)
    })
    await new Promise((done) => setTimeout(done, 200))
  }
}
addEventListener('load', putBack)
setInterval(async () => {
  if (document.hidden || Date.now() - last < 3000) return
  const now = await fetch('${own.version}').then((r) => r.ok && r.text(), () => '')
  // They may have begun again while it was asked.
  if (!now || '?' + now === was || Date.now() - last < 3000) return
  keep()
  location.reload()
}, 1000)
`

/** A path as whoever works in the folder writes it. In a Linux on Windows the root is another one. */
export function reached(root: string, path: string) {
  if (/^file:/i.test(path) && URL.canParse(path))
    path = decodeURIComponent(new URL(path).pathname).replace(/^\/(?=[a-z]:)/i, '')
  const linux = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+/i.exec(root)?.[0]
  if (linux && path.startsWith('/')) return linux + path.replaceAll('/', '\\')
  if (/^[a-z]:/i.test(root)) return path.replace(/^\/mnt\/([a-z])\//i, '$1:\\')
  return path
}
/** A file of the folder. Nothing outside of it, and nothing that is kept out of sight in it. */
async function inside(root: string, path: string) {
  const hidden = (parts: string[]) => parts.some((part) => part.startsWith('.'))
  const parts = path.split(/[\\/]/).filter((part) => part && part !== '.')
  if (hidden(parts)) return
  const file = await realpath(join(root, ...parts)).catch(() => undefined)
  const near = file && relative(root, file)
  if (!file || near === undefined || isAbsolute(near) || hidden(near.split(/[\\/]/))) return
  return { file, near, info: await stat(file) }
}

function folderPages(ctx: Context) {
  const state = join(ctx.dataRoot, 'folder-pages.json')
  const load = async () =>
    State.safeParse(
      await readFile(state, 'utf8')
        .then(JSON.parse)
        .catch(() => null)
    ).data
  const server = createServer((req, res) => {
    answer(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  server.unref()
  lifeOf(ctx)?.addEventListener('abort', () => {
    server.close()
    server.closeAllConnections()
  })
  const roots = new Map<string, string>()
  /** What each address was given last, and how often something of it has changed since. */
  type Given = { files: Map<string, string>; changes: number; loaded?: number }
  const given = new Map<string, Given>()
  let running: Promise<z.infer<typeof State>> | undefined

  const listen = (port: number) =>
    new Promise<boolean>((done) => {
      const failed = () => done(false)
      server.once('error', failed)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', failed)
        done(true)
      })
    })
  /** The port stays the same: a browser keeps what is entered in a page under its whole address.
   * When somebody else has it just now, another one does until the next start. */
  async function begin() {
    const known = await load()
    const secret = known?.secret ?? randomBytes(32).toString('hex')
    const any = () => 20000 + randomInt(12000)
    for (const port of known ? [known.port, 0] : [any(), any(), any(), 0]) if (await listen(port)) break
    const { port } = server.address() as AddressInfo
    if (!known) await writeFile(state, JSON.stringify({ port, secret }), { mode: 0o600 })
    return { port, secret }
  }
  const ready = () =>
    (running ??= begin().catch((error) => {
      running = undefined
      throw error
    }))
  async function nameOf(root: string) {
    const { secret } = await ready()
    const name = createHmac('sha256', secret).update(root).digest('hex').slice(0, 20)
    roots.set(name, root)
    return name
  }
  /** After a restart a page is asked for before anybody has named its folder. */
  async function rootOf(name: string) {
    if (!roots.has(name))
      for (const { folder } of await ctx.db.rows<{ folder: string }>(
        sql`SELECT DISTINCT folder FROM project_areas WHERE folder IS NOT NULL`
      )) {
        const root = await realpath(folder).catch(() => undefined)
        if (root) await nameOf(root)
      }
    return roots.get(name)
  }
  const stamp = async (file: string) => {
    const info = await stat(file).catch(() => undefined)
    return info && info.mtimeMs + '-' + info.size
  }
  async function changes(it: Given) {
    let changed = false
    for (const file of [...it.files.keys()]) {
      const now = await stamp(file)
      // One that is gone for a moment is just being written.
      if (!now || now === it.files.get(file)) continue
      it.files.set(file, now)
      changed = true
    }
    if (changed) it.changes++
    return it.changes
  }

  async function answer(req: IncomingMessage, res: ServerResponse) {
    const no = (status: number) => void res.writeHead(status).end()
    const host = req.headers.host ?? ''
    const name = place.exec(host)?.[2]
    const root = name && (await rootOf(name))
    if (!root) return no(404)
    if (req.method !== 'GET' && req.method !== 'HEAD') return no(405)
    const { pathname } = new URL(req.url!, 'http://' + host)
    const it: Given = given.get(host) ?? { files: new Map(), changes: 0 }
    given.set(host, it)
    // No other site gets anything of it, not even as a script.
    const head = {
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin'
    }
    const send = (type: string, body: Buffer | string) => {
      res.writeHead(200, { ...head, 'content-type': type })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    if (pathname === own.version) return send('text/plain', String(await changes(it)))
    if (pathname === own.script) return send('text/javascript', script)
    let found = await inside(root, decodeURIComponent(pathname))
    if (found?.info.isDirectory()) {
      // Without the last stroke what lies beside the page would be looked for one folder above.
      if (!pathname.endsWith('/')) return void res.writeHead(302, { location: pathname + '/' }).end()
      found = await inside(root, found.near + '/index.html')
    }
    if (!found?.info.isFile()) return no(404)
    const { file, info } = found
    const type = kindOf(file) ?? 'application/octet-stream'
    const version = await changes(it)
    const now = await stamp(file)
    if (now && makesPage.test(type)) it.files.set(file, now)
    if (type === 'text/html') {
      it.loaded = version
      const page = await readFile(file)
      // An old page says itself in which letters it is written. One without a name gets that of its file.
      const plain = isUtf8(page)
      const more = [
        !/<title[\s>]/i.test(page.toString('latin1')) &&
          `<title>${basename(file).replace(/[<&]/g, '')}</title>`,
        !host.startsWith('try.') && `<script src="${own.script}?${version}"></script>`
      ]
      return send(
        type + (plain ? '; charset=utf-8' : ''),
        Buffer.concat([page, Buffer.from(more.filter(Boolean).join(''))])
      )
    }
    const letters = /^text\/|json$|\+xml$/.test(type)
    res.writeHead(200, {
      ...head,
      'content-type': type + (letters ? '; charset=utf-8' : ''),
      'content-length': info.size
    })
    if (req.method === 'HEAD') return void res.end()
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  }

  return {
    load,
    ready,
    /** Where a browser on this PC finds a page of the folder, for the person or for Aibo to try it
     * out. Nothing when there is no such page. */
    async find(folder: string, path: string, trying = false) {
      const root = await realpath(folder).catch(() => undefined)
      if (!root) return
      const whole = reached(root, path)
      const found = await inside(root, isAbsolute(whole) ? relative(root, whole) : whole)
      if (!found?.info.isFile() || kindOf(found.file) !== 'text/html') return
      const { port } = await ready()
      const host = `${trying ? 'try.' : ''}${await nameOf(root)}.localhost:${port}`
      const title = /<title[^>]*>([^<]+)/i.exec(await readFile(found.file, 'utf8'))?.[1]
      return {
        url: `http://${host}/` + found.near.split(/[\\/]/).map(encodeURIComponent).join('/'),
        title: (title?.replace(/\s+/g, ' ').trim() || basename(found.file)).slice(0, 160)
      }
    },
    /** A file of this page has changed since it was loaded. */
    async outdated(url: string) {
      const it = given.get(URL.parse(url)?.host ?? '')
      return it?.loaded !== undefined && (await changes(it)) !== it.loaded
    }
  }
}

const installed = new WeakMap<Context, ReturnType<typeof folderPages>>()
export const pagesOfFolders = (ctx: Context) => installed.get(ctx)
/** Pages that were left open the last time are there again. */
export async function installFolderPages(ctx: Context) {
  const pages = folderPages(ctx)
  installed.set(ctx, pages)
  if (await pages.load()) await pages.ready().catch(() => {})
}

const parsed = (url: string) => {
  const at = URL.parse(url)
  return at && place.test(at.host) ? at : undefined
}
/** Whether Aibo has this page for itself, to try it out. */
export const onTrial = (url: string) => !!parsed(url)?.host.startsWith('try.')
/** The person gets the page under their own address, whichever of the two is given. */
export function forPerson(url: string) {
  const at = parsed(url)
  if (at) at.host = at.host.replace(/^try\./, '')
  return at?.href ?? url
}
/** The file such a page is in. Its address says nothing to anybody. */
export function fileOfPage(url: string) {
  const at = parsed(url)
  return at && (basename(decodeURIComponent(at.pathname)) || 'index.html')
}

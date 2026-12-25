import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { createRequire } from 'node:module'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installDesktop } from '../../../apps/core/src/desktop/index.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { fakeAgent } from '../../../apps/core/test/fake-agent.ts'
import { fakeVoice } from '../../../apps/core/test/fake-voice.ts'
import { live } from '../../../apps/core/test/live.ts'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'
import { systemWithoutAgents } from '../../no-agents.mjs'

const native = createRequire(new URL('../../../apps/desktop/native/main.cjs', import.meta.url))
const { Sessions } = native('./sessions.cjs')
const { bridge } = native('./bridge.cjs')
export const host = 'pc.tail1234.ts.net'
const login = 'someone@example.com'
// An iPhone runs the engine of Safari. AIBO_PHONE_ENGINE=webkit tests in it, after
// `npx playwright install webkit`. The PC keeps its Chromium.
const { AIBO_PHONE_ENGINE: engine = 'chromium', CHROMIUM_PATH, WEBKIT_PATH } = process.env

/** What Tailscale does between a phone and the PC: a secure name, and who it is that comes in. */
async function network(t, root, port) {
  const [key, cert] = [join(root, 'key.pem'), join(root, 'cert.pem')]
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '2'
    ].concat(['-subj', '/CN=' + host, '-keyout', key, '-out', cert]),
    { stdio: 'ignore' }
  )
  let reachable = true
  const moved = new Set()
  const add = (headers) => ({
    ...headers,
    'tailscale-user-login': login,
    'x-forwarded-for': '100.64.0.9',
    'x-forwarded-proto': 'https'
  })
  const open = new Set()
  const server = https.createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (req, res) => {
      if (!reachable) return req.socket.destroy()
      const { method, url: path, headers } = req
      for (const part of moved)
        if (path.includes(part) && moved.delete(part)) return res.writeHead(404).end()
      const out = http.request(
        { host: '127.0.0.1', port: port(), method, path, headers: add(headers) },
        (back) => {
          res.writeHead(back.statusCode, back.headers)
          back.pipe(res)
        }
      )
      out.on('error', () => res.destroy())
      res.on('close', () => out.destroy())
      req.pipe(out)
    }
  )
  server.on('connection', (socket) => {
    if (!reachable) return socket.destroy()
    open.add(socket)
    socket.on('close', () => open.delete(socket))
  })
  server.on('upgrade', (req, socket, head) => {
    const back = net.connect(port(), '127.0.0.1', () => {
      const lines = Object.entries(add(req.headers)).map(([k, v]) => `${k}: ${v}\r\n`)
      back.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('')}\r\n`)
      back.write(head)
      back.pipe(socket)
      socket.pipe(back)
    })
    for (const [one, other] of [
      [back, socket],
      [socket, back]
    ]) {
      one.on('error', () => other.destroy())
      one.on('close', () => other.destroy())
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  const cut = () => open.forEach((socket) => socket.destroy())
  t.after(() => {
    server.close()
    cut()
  })
  return {
    port: server.address().port,
    /** The PC has a part of the app under another name since an update. Who asks for the old name
     * finds nothing, and the page that is loaded anew asks rightly. */
    move(part) {
      moved.add(part)
    },
    /** The PC sleeps, or the phone has lost its network. */
    reach(yes) {
      reachable = yes
      if (!yes) cut()
    }
  }
}

/** The phone's way out of here. It leads to the PC and to nobody else. */
async function way(t, port) {
  const server = http.createServer((_req, res) => res.writeHead(502).end())
  server.on('connect', ({ url }, socket) => {
    if (url !== host + ':443') return socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    const back = net.connect(port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n')
      back.pipe(socket)
      socket.pipe(back)
    })
    for (const [one, other] of [
      [back, socket],
      [socket, back]
    ]) {
      one.on('error', () => other.destroy())
      one.on('close', () => other.destroy())
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  t.after(() => server.close())
  return { server: 'http://127.0.0.1:' + server.address().port }
}

/** A finger in Safari, which nobody can put on it from outside. */
function touch({ type, points }) {
  const kind = type.toLowerCase()
  if (kind === 'touchstart') window.touched = document.elementFromPoint(...points[0])
  const target = window.touched
  const touches = points.map(([clientX, clientY]) => ({ identifier: 1, target, clientX, clientY }))
  target.dispatchEvent(Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { touches }))
}

/** One page of the browser on the PC, which only keeps what is done to it. */
function onePage() {
  const done = []
  const dot =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4//8/AwAI/AL+p5qgoAAAAABJRU5ErkJggg=='
  const seen = () => ({ url: 'https://library.example/', title: '도서관', site: 'library.example' })
  const keep = (op) => (message) => void done.push({ ...message, op })
  return {
    done,
    /** What the next touch comes back with. */
    answer: {},
    ops() {
      return {
        'page.owner': () => ({ site: 'library.example', personal: false }),
        'page.look': () => ({ ...seen(), personal: false, lines: ['# 도서관'], events: [] }),
        'page.picture': () => ({ data: dot, at: { x: 300, y: 300 } }),
        'page.touch': ({ step }) => {
          done.push({ op: 'touch', ...step })
          if (this.answer instanceof Error) throw this.answer
          return this.answer
        },
        'page.lend': keep('lend'),
        'page.leave': keep('leave'),
        'page.free': keep('free'),
        'page.drop': keep('drop')
      }
    }
  }
}

/** The person's PC with Aibo on it, and phones that come in over their private network. */
export async function pc(t) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-mobile-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const served = join(root, 'serve.json')
  await writeFile(served, JSON.stringify({ host, login, serve: { TCP: {}, Web: {} } }))
  const cli = await readFile(
    new URL('../../../apps/core/test/stand-in-tailscale.cjs', import.meta.url),
    'utf8'
  )
  await writeFile(join(root, 'tailscale'), '#!' + process.execPath + '\n' + cli, { mode: 0o700 })
  const restore = await fakeAgent(root)
  process.env.PATH = join(root, 'bin') + ':' + (await systemWithoutAgents(root))
  process.env.AIBO_TAILSCALE = join(root, 'tailscale')
  process.env.SHELL = '/bin/sh'
  const sessions = new Sessions()
  const web = onePage()
  // The process with the windows, as in the app, but with nobody in front of it.
  const receive = bridge(sessions, {
    env: () => ({ ...process.env, TERM: 'xterm-256color', PS1: '$ ' }),
    tell: (message) => void terminals.receive(message),
    news() {},
    notice() {},
    looking: () => false,
    hands: web.ops()
  })
  const terminals = { receive() {}, send: (message) => void receive(structuredClone(message)) }
  t.after(async () => {
    await sessions.stopAll()
    restore()
  })
  const core = await live(t, [
    async ({ app }) => {
      app.decorate('pcTerminals', terminals)
      app.decorate('pcWelcome', {})
    },
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installShell,
    installApps,
    installArcadia,
    installAssistant
  ])
  const { owner, origin } = core
  let door = 0
  const line = await network(t, root, () => door)
  await owner.api('/api/phone', 'PUT', { on: true })
  let state
  for (let i = 0; i < 100 && !state?.address; i++) {
    await new Promise((next) => setTimeout(next, 50))
    state = await owner.api('/api/phone')
  }
  assert.equal(state.address, host)
  const { serve } = JSON.parse(await readFile(served, 'utf8'))
  door = Number(new URL(Object.values(serve.Web)[0].Handlers['/'].Proxy).port)

  const errors = []
  const proxy = await way(t, line.port)
  const browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      // The name of the PC belongs to nobody, so its certificate is one of our own.
      '--ignore-certificate-errors',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream'
    ]
  })
  const safari = engine === 'webkit' && (await webkit.launch({ executablePath: WEBKIT_PATH }))
  t.after(async () => {
    await browser.close()
    if (safari) await safari.close()
    assert.deepEqual(errors, [])
  })
  const watch = (page) => {
    page.setDefaultTimeout(9000)
    page.on('pageerror', (error) => errors.push(String(error.stack ?? error).slice(0, 400)))
    return page
  }
  return {
    ...core,
    line,
    sessions,
    web,
    /** An installed voice in the home folder of the PC. */
    voice: () => fakeVoice(root),
    key: async () => (await owner.api('/api/phone/key', 'POST', {})).url,
    /** An iPhone. In the browser first, or from its home screen. */
    async phone({ installed = true, worker = false, size = { width: 402, height: 874 } } = {}) {
      const context = await (safari || browser).newContext({
        proxy,
        viewport: size,
        hasTouch: true,
        isMobile: true,
        ignoreHTTPSErrors: true,
        locale: 'ko-KR',
        serviceWorkers: worker ? 'allow' : 'block',
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1'
      })
      t.after(() => context.close())
      if (safari)
        await context.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 })
        )
      if (installed)
        await context.addInitScript(() =>
          Object.defineProperty(navigator, 'standalone', { value: true })
        )
      const page = watch(await context.newPage())
      const finger = safari ? undefined : await context.newCDPSession(page)
      const press = (type, points) =>
        finger
          ? finger.send('Input.dispatchTouchEvent', {
              type,
              touchPoints: points.map(([x, y]) => ({ x, y, id: 1 }))
            })
          : page.evaluate(touch, { type, points })
      return {
        context,
        page,
        button: (name) => page.getByRole('button', { name, exact: typeof name === 'string' }),
        sheet: page.locator('.sheet'),
        async swipe([x1, y1], [x2, y2], steps = 12) {
          await press('touchStart', [[x1, y1]])
          for (let i = 1; i <= steps; i++) {
            const part = i / steps
            await press('touchMove', [[x1 + (x2 - x1) * part, y1 + (y2 - y1) * part]])
            await page.waitForTimeout(16)
          }
          await press('touchEnd', [])
        }
      }
    },
    /** The window of the app on the PC. */
    async window() {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'ko-KR',
        serviceWorkers: 'block'
      })
      t.after(() => context.close())
      const [name, value] = owner.cookie.split('=')
      await context.addCookies([{ name, value, url: origin }])
      // The page has to come from the PC itself. One that a test hands over may not open a socket there.
      await context.addInitScript(() =>
        new MutationObserver(() => {
          document.documentElement.dataset.aiboEdition = 'local'
        }).observe(document, { childList: true })
      )
      const page = watch(await context.newPage())
      await page.goto(origin + '/')
      return page
    }
  }
}

/** A way to the server that can be shut, for a phone that sleeps. */
async function door(t, port) {
  let reachable = true
  const open = new Set()
  const server = net.createServer((socket) => {
    if (!reachable) return socket.destroy()
    const back = net.connect(port, '127.0.0.1')
    for (const [one, other] of [
      [back, socket],
      [socket, back]
    ]) {
      open.add(one)
      one.on('error', () => other.destroy())
      one.on('close', () => (open.delete(one), other.destroy()))
      one.pipe(other)
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  const cut = () => open.forEach((socket) => socket.destroy())
  t.after(() => {
    server.close()
    cut()
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    reach(yes) {
      reachable = yes
      if (!yes) cut()
    }
  }
}

/** A server whose model the test plays, and the phone of someone who is signed in there. */
export async function server(t, answer) {
  await standIn(t, { answer })
  const core = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installShell,
    installApps,
    installArcadia,
    installAssistant
  ])
  const line = await door(t, Number(new URL(core.origin).port))
  const errors = []
  const browser = await chromium.launch({ executablePath: CHROMIUM_PATH })
  t.after(async () => {
    await browser.close()
    assert.deepEqual(errors, [])
  })
  return {
    ...core,
    line,
    async phone({ size = { width: 390, height: 844 } } = {}) {
      const context = await browser.newContext({
        viewport: size,
        hasTouch: true,
        isMobile: true,
        locale: 'ko-KR',
        serviceWorkers: 'block'
      })
      const [name, value] = core.owner.cookie.split('=')
      await context.addCookies([{ name, value, url: line.url }])
      const page = await context.newPage()
      page.setDefaultTimeout(9000)
      page.on('pageerror', (error) => errors.push(String(error.stack ?? error).slice(0, 400)))
      await page.goto(line.url + '/mobile/')
      return {
        page,
        button: (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
      }
    }
  }
}

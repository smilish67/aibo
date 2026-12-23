const { app, BrowserWindow, Menu, screen, session, shell } = require('electron')
const { join } = require('node:path')
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { coreOrigin, desktop, view, preview, microphone, canCopy } = require('./policy.cjs')
const { restore, installLifecycle } = require('./orca.cjs')
const { remember, speak, spoken, tr } = require('./words.cjs')

// The floor of the app, --ground in packages/client/src/look.css.
const ground = '#0f0f14'

// Only the separately built review archive opts in. Never select it by URL or environment.
const local = require('./package.json').aiboLocal ? require('./local.cjs') : null
// The portable self-check must never open a normal window, sign in, persist a
// session, invoke an external handler or disturb an existing Aibo profile.
const check = process.argv.includes('--aibo-check')
let origin = local ? (check ? null : local.address) : coreOrigin(process.env.AIBO_CORE_ORIGIN)
const finish = local ? local.stop : (code) => app.exit(code)
// Until then a window has nothing to show but that it is opening.
let starting
let checkSession
const profile = check
  ? mkdtempSync(join(app.getPath('temp'), 'aibo-check-'))
  : join(app.getPath('appData'), local ? 'AiboLocalReview' : 'Aibo')
mkdirSync(profile, { recursive: true, mode: 0o700 })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
if (local) {
  remember(join(profile, 'core'))
  local.prepare(check, () => openDesktop())
}

/** A server keeps in a cookie of each browser, and so of this program, which language it wants. */
async function askLanguage({ session }) {
  const wanted = { url: origin, name: 'aibo-language' }
  const [kept] = await session.cookies.get(wanted).catch(() => [])
  if (kept) speak(kept.value)
}

const plain = (title, style, body) =>
  'data:text/html;charset=utf-8,' +
  encodeURIComponent(`<!doctype html>
<html lang="${spoken()}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>
html{-webkit-app-region:drag}a{-webkit-app-region:no-drag}
body{margin:0;background:${ground};color:#f2f2f5;font:15px system-ui;display:grid;place-content:center;height:100vh}
p{color:#c3c3ca;margin:0 0 24px}
${style}</style>
${body}</html>`)
const retry = (home) =>
  plain(
    tr('Aibo · No connection'),
    `h1{font-size:20px;letter-spacing:-.02em}
a{justify-self:start;background:#f2f2f5;color:#16161b;font-weight:600;padding:9px 14px;border-radius:10px;text-decoration:none}
`,
    `<main><h1>${tr("Can't reach Aibo")}</h1>
<p>${tr('Check that Aibo Core is running and that you are online.')}</p>
<a href="${home.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}">${tr('Try again')}</a></main>`
  )
// The sign of the app (packages/client/src/mark.tsx). The first time after unpacking Windows looks
// through every file before it lets it run, so whoever waits longer is told that this is normal.
const opening = () =>
  plain(
    tr('Aibo'),
    `main{position:relative}svg{display:block;width:64px}
path:last-child{animation:fade 1.1s ease-in-out infinite alternate}
p{position:absolute;top:84px;left:50%;translate:-50%;margin:0;font-size:13px;white-space:nowrap;opacity:0;animation:come .4s 6s forwards}
@keyframes fade{to{opacity:.25}}@keyframes come{to{opacity:1}}
@media(prefers-reduced-motion:reduce){path:last-child{animation:none}}
`,
    `<main role="status" aria-label="${tr('Opening Aibo')}">
<svg viewBox="0 0 24 24"><path fill="#f2f2f5" d="M12.1 3.1c1.300.1 2.200 1.200 2 2.500-.9 6.300-3.700 11.700-8.300 15.600-1 .8-2.400.7-3.200-.3-.7-1-.6-2.300.4-3.100C6.700 14.600 8.900 10.200 9.600 5c.2-1.200 1.300-2 2.500-1.900z"/><path fill="#f9a68c" d="M14.600 10.200c1.200-.4 2.500.2 3 1.300 1 2.500 2.300 4.500 4 6.200.9.9.9 2.300 0 3.200-.9.9-2.300.9-3.200 0-2.200-2.200-3.900-4.800-5.100-7.700-.5-1.200.1-2.500 1.300-3z"/></svg>
<p>${tr('The first time can take a minute')}</p></main>`
  )

function openDesktop(start = origin + '/') {
  const wait = starting
  const home = origin + '/'
  const consent = origin + '/api/google/start'
  const file = join(profile, 'window.json')
  const { bounds, maximized } = restore(screen, file)
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 600,
    minHeight: 400,
    show: false,
    title: 'Aibo',
    backgroundColor: ground,
    // The app draws up to the upper edge, and Windows keeps its own three buttons there. The pages
    // of this edition come with the program, so they are sure to know where one can take the window.
    ...(local && process.platform === 'win32' && !check
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: ground, symbolColor: '#c3c3ca', height: 44 }
        }
      : {}),
    webPreferences: {
      ...(check ? { session: checkSession } : local ? { preload: join(__dirname, 'preload.cjs') } : {}),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  })
  if (!check) installLifecycle(win, maximized, file)
  const wc = win.webContents
  if (check) {
    const timer = setTimeout(() => finish(3), 30000)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-redirect', (event) => event.preventDefault())
    wc.on('will-navigate', (event) => event.preventDefault())
    wc.on('render-process-gone', () => finish(4))
    wc.loadURL(home)
      .then(async () => {
        if (!desktop(wc.getURL(), origin)) return finish(5)
        const ok = await wc.executeJavaScript(`(async () => {
          for (let n = 0; n < 80; n++) {
            if (document.querySelector('input[name=email]') && document.querySelector('input[name=password]')) return true
            await new Promise(resolve => setTimeout(resolve, 125))
          }
          return false
        })()`)
        clearTimeout(timer)
        finish(ok ? 0 : 6)
      })
      .catch(() => finish(2))
    return
  }
  if (local) wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  const pc = local && require('./desktop.cjs').installPC(win, origin, profile)
  if (local) win.on('close', (event) => local.closing(win, event))
  const trusted = () => desktop(wc.getURL(), origin)
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) {
      // The renderer embeds web and VM tabs in opaque, sandboxed iframes.
      if (local ? !view(event.url, origin) : !preview(event.url, origin)) event.preventDefault()
      return
    }
    if (desktop(event.url, origin)) return
    event.preventDefault()
    // Keep start and callback in the same browser/device session. Never send
    // cookies, callback parameters or a renderer-supplied URL to the OS.
    if (!local && event.url === consent && event.initiator === wc.mainFrame && trusted()) {
      void shell.openExternal(consent).catch(() => {})
    }
  })
  wc.on('will-redirect', (event) => {
    if (event.isMainFrame ? !desktop(event.url, origin) : local || !preview(event.url, origin)) {
      event.preventDefault()
      if (event.isMainFrame) setImmediate(unavailable)
    }
  })
  wc.setWindowOpenHandler((asked) => {
    const { url, postBody } = asked
    if (pc?.outside.asked(asked) && trusted()) return { action: 'allow', createWindow: pc.outside.open }
    // Ignore all renderer window features and opener relationships.
    // Open the same sandboxed shell for a validated Aibo share link. Never
    // load an API response or pass an arbitrary target to the OS browser.
    if (trusted() && !postBody && !url.includes('#') && desktop(url, origin)) openDesktop(url)
    const source = origin + '/source.html'
    if (trusted() && url === source && !postBody) {
      if (local) {
        const path = join(__dirname, 'apps/desktop/dist/source.html')
        void shell
          .openPath(path)
          .then((error) => {
            // Reveal the trusted bundled file only when the OS has no HTML handler.
            if (error) shell.showItemInFolder(path)
          })
          .catch(() => shell.showItemInFolder(path))
      } else void shell.openExternal(source).catch(() => {})
    }
    return { action: 'deny' }
  })
  wc.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      (input.control || input.meta) &&
      !input.alt &&
      !input.shift &&
      input.key.toLowerCase() === 'n' &&
      trusted()
    ) {
      event.preventDefault()
      if (!input.isAutoRepeat) openDesktop()
    }
  })

  // A disconnected tailnet may leave the TCP connection pending for minutes.
  let timeout
  async function unavailable() {
    clearTimeout(timeout)
    if (!local && !wc.isDestroyed()) await askLanguage(wc)
    if (!wc.isDestroyed()) void wc.loadURL(retry(start)).catch(() => {})
  }
  wc.on('did-start-navigation', (event) => {
    if (!event.isMainFrame || event.isSameDocument) return
    clearTimeout(timeout)
    if (desktop(event.url, origin)) timeout = setTimeout(unavailable, 15000)
  })
  wc.once('destroyed', () => clearTimeout(timeout))
  wc.on('did-fail-load', (_event, code, _message, url, mainFrame) => {
    if (mainFrame && code !== -3 && desktop(url, origin)) unavailable()
  })
  wc.on('did-navigate', (_event, url, status) => {
    clearTimeout(timeout)
    if (desktop(url, origin) && status >= 400) unavailable()
  })
  // did-fail-load handles connection errors without logging URLs.
  const load = (url) => !wc.isDestroyed() && void wc.loadURL(url).catch(() => {})
  if (wait) load(opening())
  void Promise.resolve(wait).then(
    () => load(start),
    () => {}
  )
}

// A page that Aibo uses may go on in a window nobody sees. That one does not keep the app open.
app.on('window-all-closed', () => {})
app.on('browser-window-created', (_event, win) =>
  win.once('closed', () => {
    if (!BrowserWindow.getAllWindows().length && !local?.goesOn()) app.quit()
  })
)
if (check)
  app.on('quit', () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 2 })
    } catch {}
  })
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  if (check) checkSession = session.fromPartition('aibo-selfcheck', { cache: false })
  const ses = check ? checkSession : session.defaultSession
  ses.setPermissionCheckHandler(
    (wc, permission, requestingOrigin, details) =>
      !check && microphone(origin, wc, permission, details, requestingOrigin)
  )
  ses.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(
      !check && (canCopy(origin, wc, permission, details) || microphone(origin, wc, permission, details))
    )
  )
  ses.setDevicePermissionHandler(() => false)
  if (local) {
    starting = local.start(ses, profile, check)
    if (!check) openDesktop()
    try {
      origin = await starting
    } catch {
      return finish(7)
    }
    starting = undefined
    if (!check) return
  }
  openDesktop()
})

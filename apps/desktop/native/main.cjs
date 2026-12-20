const { app, BrowserWindow, Menu, screen, session, shell } = require('electron')
const { join } = require('node:path')
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { coreOrigin, desktop, preview, microphone, canCopy } = require('./policy.cjs')
const { restore, installLifecycle } = require('./orca.cjs')

// Only the separately built review archive opts in. Never select it by URL or environment.
const local = require('./package.json').aiboLocal ? require('./local.cjs') : null
let origin = local ? null : coreOrigin(process.env.AIBO_CORE_ORIGIN)
const finish = local ? local.stop : (code) => app.exit(code)
// The portable self-check must never open a normal window, sign in, persist a
// session, invoke an external handler or disturb an existing Aibo profile.
const check = process.argv.includes('--aibo-check')
let checkSession
const profile = check
  ? mkdtempSync(join(app.getPath('temp'), 'aibo-check-'))
  : join(app.getPath('appData'), local ? 'AiboLocalReview' : 'Aibo')
mkdirSync(profile, { recursive: true, mode: 0o700 })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()
if (local) local.prepare(check)

const retry = (home) =>
  'data:text/html;charset=utf-8,' +
  encodeURIComponent(`<!doctype html>
<html lang="ko"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="referrer" content="no-referrer">
<title>Aibo · 연결 오류</title>
<style>
body{margin:0;background:#0d0f13;color:#eef0f5;font:16px system-ui;display:grid;place-content:center;height:100vh}
h1{font-size:22px}p{color:#b7bdcb;margin:0 0 24px}a{color:#90c4ff}
</style>
<main><h1>아이보에 연결할 수 없습니다</h1>
<p>Aibo Core가 실행 중인지, 네트워크에 연결되어 있는지 확인하세요.</p>
<a href="${home.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}">다시 시도</a></main></html>`)

function openDesktop(start = origin + '/') {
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
    backgroundColor: '#0d0f13',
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
  if (local) require('./desktop.cjs').installPC(win, origin, profile)
  const trusted = () => desktop(wc.getURL(), origin)
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) {
      // The renderer embeds web and VM tabs in opaque, sandboxed iframes.
      if (local || !preview(event.url, origin)) event.preventDefault()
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
  wc.setWindowOpenHandler(({ url, postBody }) => {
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
  function unavailable() {
    clearTimeout(timeout)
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
  void wc.loadURL(start).catch(() => {})
}

app.on('window-all-closed', () => app.quit())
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
    try {
      origin = await local.start(ses, profile, check)
    } catch {
      return finish(7)
    }
  }
  openDesktop()
})

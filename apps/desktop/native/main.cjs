const { app, BrowserWindow, Menu, screen, session, shell } = require('electron')
const { join } = require('node:path')
const { mkdirSync } = require('node:fs')
const { coreOrigin, desktop, preview, microphone } = require('./policy.cjs')
const { restore, installLifecycle } = require('./orca.cjs')

const origin = coreOrigin(process.env.AIBO_CORE_ORIGIN)
const home = origin + '/'
const consent = origin + '/api/google/start'
const profile = join(app.getPath('appData'), 'Aibo')
mkdirSync(profile, { recursive: true, mode: 0o700 })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.enableSandbox()

const retry =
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
<a href="${home}">다시 시도</a></main></html>`)

function openDesktop() {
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
  installLifecycle(win, maximized, file)
  const wc = win.webContents
  const trusted = () => desktop(wc.getURL(), origin)
  wc.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) {
      // The renderer embeds web and VM tabs in opaque, sandboxed iframes.
      if (!preview(event.url, origin)) event.preventDefault()
      return
    }
    if (desktop(event.url, origin)) return
    event.preventDefault()
    // Keep start and callback in the same browser/device session. Never send
    // cookies, callback parameters or a renderer-supplied URL to the OS.
    if (event.url === consent && event.initiator === wc.mainFrame && trusted()) {
      void shell.openExternal(consent).catch(() => {})
    }
  })
  wc.on('will-redirect', (event) => {
    if (event.isMainFrame ? !desktop(event.url, origin) : !preview(event.url, origin)) {
      event.preventDefault()
      if (event.isMainFrame) setImmediate(unavailable)
    }
  })
  wc.setWindowOpenHandler(({ url, postBody }) => {
    // Ignore all renderer window features and opener relationships.
    if (trusted() && url === home && !postBody) openDesktop()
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
    if (!wc.isDestroyed()) void wc.loadURL(retry).catch(() => {})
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
  void wc.loadURL(home).catch(() => {})
}

app.on('window-all-closed', () => app.quit())
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const ses = session.defaultSession
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    microphone(origin, wc, permission, details, requestingOrigin)
  )
  ses.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(microphone(origin, wc, permission, details))
  )
  ses.setDevicePermissionHandler(() => false)
  openDesktop()
})

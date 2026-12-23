// Only launched by tests/stage/agent-terminal.mjs on a private Xvfb display.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')
const { installPC } = require('../desktop.cjs')
const { HOME, TEST_ORIGIN: origin } = process.env
assert.match(HOME, /^\/tmp\/aibo-live-[\w-]+\/profile$/)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('no-proxy-server')
app.whenReady().then(() => {
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: join(HOME, 'preload.cjs')
    }
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.session.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  wc.session.webRequest.onBeforeRequest(({ url }, done) => {
    const dest = new URL(url).origin
    done({ cancel: dest !== origin && dest !== origin.replace('http:', 'ws:') })
  })
  global.counts = { opens: 0, writes: 0, ready: 0 }
  wc.ipc.on('aibo:terminal', (_event, op) => {
    if (op === 'open') global.counts.opens++
    if (op === 'write') global.counts.writes++
  })
  wc.ipc.on('qa:ready', () => {
    global.counts.ready++
    global.counts.readyAt ??= Date.now()
  })
  installPC(win, origin, HOME)
  void win.loadURL(origin)
})

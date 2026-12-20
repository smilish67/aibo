const { app, BrowserWindow, Menu, session } = require('electron')
const { join } = require('node:path')
const { networkInterfaces } = require('node:os')
const assert = require('node:assert/strict')
const { installWeb } = require('../web.cjs')

assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
assert.match(process.env.HOME, /^\/tmp\/aibo-web\.[a-zA-Z0-9_]+$/)
app.enableSandbox()
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const win = new BrowserWindow({
    width: 600,
    height: 400,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../web-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })
  const origin = process.env.TEST_ORIGIN
  installWeb(win, origin)
  session.defaultSession.webRequest.onBeforeSendHeaders((details, reply) => {
    reply({ requestHeaders: { ...details.requestHeaders, 'X-Aibo-Local': 'fixture' } })
  })
  void win.loadURL(origin)
})

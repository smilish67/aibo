const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  nativeImage,
  powerMonitor,
  powerSaveBlocker,
  utilityProcess,
  dialog
} = require('electron')
const { join } = require('node:path')
const { attention } = require('./attention.cjs')
const { background } = require('./background.cjs')
const { bridge } = require('./bridge.cjs')
const { handsOnPages } = require('./hands.cjs')
const { handAbove } = require('./over.cjs')
const { handsOnPrograms } = require('./programs.cjs')
const { Sessions } = require('./sessions.cjs')
const { speak, tr } = require('./words.cjs')

// Keep a stable origin for localStorage.
const port = 4317
const address = 'http://127.0.0.1:' + port
// Every terminal of the app, whichever window looks at it.
const sessions = new Sessions()
sessions.setMaxListeners(0)
let names = new Map()
let openWindow = () => {}
let quitting = false
function reopen() {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) {
    away.wake()
    return openWindow()
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
const { notice, closing, mayQuit } = attention({
  BrowserWindow,
  Notification,
  dialog,
  sessions,
  name: (id) => names.get(id),
  staying: () => away.staying() && !quitting,
  reopen
})
const away = background({
  Menu,
  Notification,
  Tray,
  nativeImage,
  powerMonitor,
  powerSaveBlocker,
  picture: join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'apps/mobile/dist/icon-192.png'),
  told: () => join(app.getPath('userData'), 'background-told'),
  open: reopen,
  quit: () => void mayQuit().then((yes) => yes && app.quit())
})
let child
let signingKey
let welcome = async () => 'unavailable'
let stopping = false
let checking = false

function prepare(check, open) {
  checking = check
  openWindow = open
  // Windows shows notifications only for an app it can name.
  if (process.platform === 'win32') app.setAppUserModelId(process.execPath)
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('no-proxy-server')
  if (!check) {
    if (!app.requestSingleInstanceLock()) return app.exit(0)
    app.on('second-instance', reopen)
  }
  app.on('before-quit', () => (quitting = true))
  // Let each window run its normal unload handler before stopping Core.
  app.on('will-quit', (event) => {
    if (stopping) return
    event.preventDefault()
    stop(0)
  })
}

function stop(code) {
  if (stopping) return
  stopping = true
  if (code === 7 && !checking) {
    dialog.showErrorBox(
      tr("Aibo couldn't open."),
      tr(
        "The server behind this window has stopped or didn't start. Check that port 4317 is free and that your Windows account can write to its folder, then open Aibo again."
      )
    )
  }
  for (const win of BrowserWindow.getAllWindows()) win.destroy()
  if (!child) return app.exit(code)
  // Keep the profile lock until our utility process has closed its SQLite connection.
  child.once('exit', (status) => {
    clearTimeout(timer)
    app.exit(code || (status === 0 ? 0 : 8))
  })
  const timer = setTimeout(() => child?.kill(), 7000)
  // Agents get a moment to save their conversations, and Core to note how they ended.
  void sessions.stopAll().then(() => child?.postMessage('close'))
}
// A new terminal is not nested inside the developer's orchestration session.
function childEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(?:ORCA_|AIBO_|ELECTRON_|NODE_OPTIONS$)/i.test(k))
  )
  // Without this a Linux program started from Windows believes it has only 256 colours.
  if (process.platform === 'win32') env.WSLENV = [env.WSLENV, 'COLORTERM'].filter(Boolean).join(':')
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}
// Core decides which session may run and remembers it. This process only holds them.
function connect(core, proof, origin) {
  function tell(terminals) {
    if (child === core) core.postMessage({ proof, terminals })
  }
  const receive = bridge(sessions, {
    env: childEnv,
    tell,
    hands: checking
      ? {}
      : {
          ...handsOnPages({ origin, tell }),
          ...(process.platform === 'win32' ? handsOnPrograms({ tell, over: handAbove() }) : {})
        },
    news(asked) {
      names = new Map(asked.names)
      sessions.emit('news')
    },
    notice,
    phone: ({ stay }) => away.set(!!stay),
    language({ language }) {
      speak(language)
      away.renew()
    },
    // Someone sits here with Aibo in front of them.
    looking: () => !!BrowserWindow.getFocusedWindow() && powerMonitor.getSystemIdleState(90) === 'active'
  })
  core.on('message', ({ terminals }) => void (terminals && receive(terminals)))
}

function start(ses, profile, check) {
  return new Promise((resolve, reject) => {
    // Checks never contend for the review port.
    const env = {
      HOST: '127.0.0.1',
      PORT: check ? '0' : String(port),
      DATA_ROOT: join(profile, 'core')
    }
    // New projects get a readable folder of their own, next to the owner's other work.
    if (!check) env.AIBO_WORK_ROOT = join(app.getPath('home'), 'Aibo')
    env.DATABASE_URL = 'sqlite:' + join(env.DATA_ROOT, 'aibo.sqlite')
    // Agent inventory and sign-in use the operator's own installation.
    // Do not inherit private endpoint, database, debugger or agent-hook env.
    for (const key of [
      'SystemRoot',
      'WINDIR',
      'TEMP',
      'TMP',
      'TMPDIR',
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'ProgramFiles',
      'ProgramFiles(x86)',
      'USER',
      'USERNAME',
      'LANG',
      'LC_ALL',
      'LOGNAME',
      'SHELL',
      'COMSPEC',
      'PATH',
      'PATHEXT',
      'CLAUDE_CONFIG_DIR',
      'CODEX_HOME',
      'HOMEDRIVE',
      'HOMEPATH',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_RUNTIME_DIR',
      'DBUS_SESSION_BUS_ADDRESS'
    ]) {
      if (process.env[key]) env[key] = process.env[key]
    }
    child = utilityProcess.fork(join(__dirname, 'core.cjs'), [], {
      cwd: profile,
      env,
      stdio: 'ignore'
    })
    // One that has died says so at once. One that lives may be held up by a virus scanner that
    // looks through every file, as it does the first time, or by a busy PC.
    const timer = setTimeout(reject, 4 * 60_000)
    child.once('exit', () => {
      clearTimeout(timer)
      child = null
      if (!stopping) stop(7)
    })
    child.once('message', async ({ port: at, key, proof }) => {
      clearTimeout(timer)
      if (stopping) return
      if (
        !Number.isInteger(at) ||
        at < 1024 ||
        at > 65535 ||
        at === 4310 ||
        (!check && at !== port) ||
        !/^[a-f0-9]{64}$/.test(key) ||
        !/^[a-f0-9]{64}$/.test(proof) ||
        proof === key
      )
        return reject()
      const origin = 'http://127.0.0.1:' + at
      // Before anything is waited for, or its next words are lost.
      connect(child, proof, origin)
      const ws = 'ws://127.0.0.1:' + at
      // Cookies are host-wide. Never let this session contact another port, even in a frame.
      const own = (url) => !stopping && (url.startsWith(origin + '/') || url.startsWith(ws + '/'))
      // What no request filter sees, such as an early connection a view asks for,
      // ends at a closed port. Only this app's own address is reached directly.
      await ses.setProxy({
        mode: 'fixed_servers',
        proxyRules: '127.0.0.1:9',
        proxyBypassRules: '<-loopback>;127.0.0.1:' + at
      })
      ses.webRequest.onBeforeRequest(({ url }, callback) => {
        callback({ cancel: !own(url) && !/^(blob|data):/.test(url) })
      })
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        if (!own(details.url)) return callback({ cancel: true })
        callback({ requestHeaders: { ...details.requestHeaders, 'X-Aibo-Local': key } })
      })
      signingKey = key
      if (!check) {
        welcome = pcAccess(child, ses, origin, proof)
        await welcome((await welcome('status')) === 'new' ? 'create' : 'continue')
      }
      resolve(origin)
    })
  })
}

// The room belongs to whoever is signed in to this computer. Core opens the first
// account of its own database over the private parent channel, never over HTTP.
// Chromium receives only a host-only, HttpOnly session cookie.
function pcAccess(core, ses, origin, proof) {
  let sequence = 0
  let signingIn = false

  function request(action) {
    const id = ++sequence
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(), 8000)
      function finish(message) {
        clearTimeout(timeout)
        core.off('message', receive)
        if (!message) reject(Error('PC unavailable'))
        else resolve(message)
      }
      function receive(message) {
        if (message?.id === id) finish(message)
      }
      core.on('message', receive)
      core.postMessage({ id, proof, action })
    })
  }
  return async (action) => {
    if (action === 'status') return (await request(action).catch(() => ({ state: 'error' }))).state
    if (signingIn) return 'error'
    signingIn = true
    try {
      // A second window must never replace a session that already works.
      const me = await ses.fetch(origin + '/api/auth/me', {
        credentials: 'include',
        redirect: 'error',
        cache: 'no-store'
      })
      if (me.ok) return 'ready'
      const { state, token } = await request(action)
      if (state === 'ready') {
        await ses.cookies.set({
          url: origin,
          path: '/',
          name: 'aibo_session',
          value: token,
          httpOnly: true,
          sameSite: 'lax'
        })
      }
      return state
    } catch {
      return 'error'
    } finally {
      signingIn = false
    }
  }
}

function signFolder(path) {
  return require('node:crypto')
    .createHmac('sha256', signingKey)
    .update('folder\0' + path)
    .digest('hex')
}
/** Whether Aibo goes on now that its last window is closed. */
function goesOn() {
  if (stopping || quitting || !away.staying()) return false
  away.rest()
  return true
}
module.exports = {
  address,
  prepare,
  start,
  stop,
  closing,
  goesOn,
  signFolder,
  sessions,
  childEnv,
  welcome: (action) => welcome(action)
}

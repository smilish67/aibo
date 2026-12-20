const { app, BrowserWindow, utilityProcess, dialog } = require('electron')
const { join } = require('node:path')

let child
let signingKey
let stopping = false
let checking = false

function prepare(check) {
  checking = check
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('no-proxy-server')
  if (!check) {
    if (!app.requestSingleInstanceLock()) return app.exit(0)
    app.on('second-instance', () => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win?.isMinimized()) win.restore()
      win?.focus()
    })
  }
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
      '아이보를 열 수 없습니다.',
      '이 창에 필요한 서버가 중지되었거나 시작되지 않았습니다. 포트 4317이 비어 있는지, Windows 계정에서 저장 폴더에 쓸 수 있는지 확인한 뒤 다시 열어 주세요.'
    )
  }
  for (const win of BrowserWindow.getAllWindows()) win.destroy()
  if (!child) return app.exit(code)
  // Keep the profile lock until our utility process has closed its SQLite connection.
  const timer = setTimeout(() => child?.kill(), 5000)
  child.once('exit', (status) => {
    clearTimeout(timer)
    app.exit(code || (status === 0 ? 0 : 8))
  })
  child.postMessage('close')
}

function start(ses, profile, check) {
  return new Promise((resolve, reject) => {
    // Keep a stable origin for localStorage. Checks never contend for the review port.
    const env = { HOST: '127.0.0.1', PORT: check ? '0' : '4317', DATA_ROOT: join(profile, 'core') }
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
    const timer = setTimeout(reject, 45000)
    child.once('exit', () => {
      clearTimeout(timer)
      child = null
      if (!stopping) stop(7)
    })
    child.once('message', ({ port, key }) => {
      clearTimeout(timer)
      if (stopping) return
      if (
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        port === 4310 ||
        (!check && port !== 4317) ||
        !/^[a-f0-9]{64}$/.test(key)
      )
        return reject()
      const origin = 'http://127.0.0.1:' + port
      const ws = 'ws://127.0.0.1:' + port
      // Cookies are host-wide. Never let this session contact another port, even in a frame.
      const own = (url) => !stopping && (url.startsWith(origin + '/') || url.startsWith(ws + '/'))
      ses.webRequest.onBeforeRequest(({ url }, callback) => {
        callback({ cancel: !own(url) && !/^(blob|data):/.test(url) })
      })
      ses.webRequest.onBeforeSendHeaders((details, callback) => {
        if (!own(details.url)) return callback({ cancel: true })
        callback({ requestHeaders: { ...details.requestHeaders, 'X-Aibo-Local': key } })
      })
      signingKey = key
      resolve(origin)
    })
  })
}

function signFolder(path) {
  return require('node:crypto')
    .createHmac('sha256', signingKey)
    .update('folder\0' + path)
    .digest('hex')
}
module.exports = { prepare, start, stop, signFolder }

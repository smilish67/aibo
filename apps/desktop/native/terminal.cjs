// ConPTY settings adapted from Orca 2f5fbb38, Copyright (c) 2026 Lovecast Inc.
// MIT, see ORCA-LICENSE.txt and docs/ux/terminal.md.
const { release } = require('node:os')
const { desktop } = require('./policy.cjs')

const channel = 'aibo:terminal'
const reservations = new WeakMap()
const identifier = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v)
const size = (value, max) => Number.isInteger(value) && value > 0 && value <= max
const dimensions = (cols, rows) => size(cols, 1000) && size(rows, 500)
const validTarget = (t) =>
  t &&
  typeof t === 'object' &&
  Object.keys(t).length === 3 &&
  identifier(t.projectId) &&
  identifier(t.areaId) &&
  identifier(t.tabId)

function launch({ file, args, cwd, env }, cols, rows) {
  // Never let node-pty supply its default shell, cwd or process environment.
  if (
    !file ||
    typeof file !== 'string' ||
    !Array.isArray(args) ||
    !args.every((arg) => typeof arg === 'string') ||
    !cwd ||
    typeof cwd !== 'string' ||
    !env ||
    typeof env !== 'object' ||
    Array.isArray(env) ||
    !Object.values(env).every((value) => typeof value === 'string')
  )
    throw new Error()
  const { spawn } = require('node-pty')
  return spawn(file, args, {
    name: 'xterm-256color',
    cwd,
    env: { ...env },
    cols,
    rows,
    useConptyDll: process.platform === 'win32'
  })
}

function installTerminal(win, origin, resolveLaunch) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || new URL(origin).origin !== origin)
    throw new Error('로컬 창에서만 터미널을 사용할 수 있어요.')
  const wc = win.webContents
  const { ipc, session } = wc
  // Reserve the tab before any async work, even across windows in the same profile.
  if (!reservations.has(session)) reservations.set(session, new Set())
  const occupied = reservations.get(session)
  const owned = new Map()

  function trusted(frame) {
    return (
      frame &&
      !wc.isDestroyed() &&
      frame === wc.mainFrame &&
      desktop(frame.url, origin) &&
      desktop(wc.getURL(), origin)
    )
  }

  function send(s, event) {
    try {
      if (trusted(s.frame)) {
        s.frame.send(channel, s.id, event)
        return
      }
    } catch {}
    finish(s)
  }

  function finish(s, event) {
    if (owned.get(s.id) !== s) return
    owned.delete(s.id)
    occupied.delete(s.key)
    if (event?.type !== 'exit' && s.pty) {
      try {
        if (s.paused) s.pty.resume()
        s.pty.kill()
      } catch {}
    }
    if (event) send(s, event)
  }

  async function open(frame, id, target, cols, rows) {
    const { projectId, areaId, tabId } = target
    const key = JSON.stringify([projectId, areaId, tabId])
    if (occupied.has(key)) {
      try {
        frame.send(channel, id, { type: 'busy' })
      } catch {}
      return
    }
    const s = { frame, key, id, cols, rows, pending: 0, paused: false }
    occupied.add(key)
    owned.set(id, s)
    try {
      const spec = await resolveLaunch({ projectId, areaId, tabId })
      if (owned.get(id) !== s || !trusted(frame)) return finish(s)
      const pty = (s.pty = launch(spec, s.cols, s.rows))
      pty.on('error', (err) => {
        // Unix PTYs report EIO at EOF. Let onExit deliver the actual status.
        if (err.code !== 'EIO' && err.code !== 'EAGAIN') finish(s, { type: 'error' })
      })
      pty.onExit(({ exitCode, signal }) => finish(s, { type: 'exit', exitCode, signal }))
      pty.onData((data) => {
        if (owned.get(id) !== s) return
        // Count unparsed UTF-16 units. Bound the queue even for hidden terminals.
        s.pending += data.length
        if (!s.paused && s.pending >= 256 * 1024) {
          s.paused = true
          pty.pause()
        }
        send(s, { type: 'data', data })
      })
      const build = Number(release().split('.')[2])
      send(s, {
        type: 'ready',
        windowsPty:
          process.platform === 'win32'
            ? { backend: 'conpty', ...(build >= 21376 ? { buildNumber: build } : {}) }
            : undefined
      })
    } catch {
      finish(s, { type: 'error' })
    }
  }

  function receive(event, op, id, ...args) {
    if (event.sender !== wc || !trusted(event.senderFrame) || !identifier(id)) return
    const s = owned.get(id)
    if (s && s.frame !== event.senderFrame) return
    if (op === 'open') {
      const [target, cols, rows] = args
      if (!s && args.length === 3 && validTarget(target) && dimensions(cols, rows))
        void open(event.senderFrame, id, target, cols, rows)
      return
    }
    if (!s) return
    const [value, rows] = args
    try {
      if (op === 'close' && !args.length) finish(s)
      if (op === 'write' && args.length === 1 && typeof value === 'string' && size(value.length, 65536))
        s.pty?.write(value)
      if (op === 'resize' && args.length === 2 && dimensions(value, rows)) {
        s.cols = value
        s.rows = rows
        s.pty?.resize(value, rows)
      }
      if (op === 'ack' && args.length === 1 && size(value, s.pending)) {
        s.pending -= value
        if (s.paused && s.pending < 64 * 1024) {
          s.paused = false
          s.pty.resume()
        }
      }
    } catch {
      finish(s, { type: 'error' })
    }
  }

  function stopAll() {
    for (const s of owned.values()) finish(s, { type: 'stopped' })
  }
  function changed(_event, cookie, _cause, removed) {
    if (removed && cookie.name === 'aibo_session' && cookie.domain === '127.0.0.1') stopAll()
  }
  ipc.on(channel, receive)
  session.cookies.on('changed', changed)
  wc.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) stopAll()
  })
  wc.on('render-process-gone', stopAll)
  wc.once('destroyed', () => {
    session.cookies.removeListener('changed', changed)
    ipc.removeListener(channel, receive)
    stopAll()
  })
  return stopAll
}

module.exports = { installTerminal }

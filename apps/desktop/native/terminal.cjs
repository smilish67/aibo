// One window's way to the terminal sessions of the app. The sessions themselves live in sessions.cjs.
const { desktop } = require('./policy.cjs')

const channel = 'aibo:terminal'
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

function installTerminal(win, origin, resolveLaunch, sessions) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || new URL(origin).origin !== origin)
    throw new Error('Terminals only work in a window of this PC.')
  const wc = win.webContents
  const { ipc, session } = wc
  const viewers = new Map()

  function trusted(frame) {
    return (
      frame &&
      !wc.isDestroyed() &&
      frame === wc.mainFrame &&
      desktop(frame.url, origin) &&
      desktop(wc.getURL(), origin)
    )
  }
  function drop(v) {
    if (viewers.get(v.id) !== v) return
    viewers.delete(v.id)
    sessions.leave(v.target, v)
  }
  function viewer(frame, id, target, cols, rows) {
    const v = {
      id,
      frame,
      target,
      cols,
      rows,
      send(event) {
        if (viewers.get(id) !== v) return
        // The session went on without this window, or came to its end.
        if (!['ready', 'data', 'paste'].includes(event.type)) viewers.delete(id)
        try {
          if (trusted(frame)) return void frame.send(channel, id, event)
        } catch {}
        drop(v)
      }
    }
    return v
  }

  async function open(frame, id, target, cols, rows) {
    const v = viewer(frame, id, target, cols, rows)
    viewers.set(id, v)
    try {
      // Core checks the account and this very tab, also for a session that is already running.
      const spec = await resolveLaunch(target)
      if (viewers.get(id) !== v || !trusted(frame)) return drop(v)
      sessions.open(target, v, v.cols, v.rows, spec)
    } catch {
      v.send({ type: 'error' })
    }
  }

  function receive(event, op, id, ...args) {
    if (event.sender !== wc || !trusted(event.senderFrame) || !identifier(id)) return
    const v = viewers.get(id)
    if (v && v.frame !== event.senderFrame) return
    if (op === 'open') {
      const [target, cols, rows] = args
      if (!v && args.length === 3 && validTarget(target) && dimensions(cols, rows))
        void open(event.senderFrame, id, { ...target }, cols, rows)
      return
    }
    if (!v) return
    const [value, rows] = args
    try {
      if (op === 'close' && !args.length) drop(v)
      if (op === 'seen' && !args.length) sessions.seen(v.target)
      // Pasting is the owner's own right click in an open terminal.
      if (op === 'paste' && !args.length && sessions.get(v.target)?.viewer === v) {
        const text = require('electron').clipboard.readText()
        if (text && text.length <= 1024 * 1024) v.send({ type: 'paste', text })
      }
      if (op === 'write' && args.length === 1 && typeof value === 'string' && size(value.length, 65536))
        sessions.write(v.target, v, value)
      if (op === 'resize' && args.length === 2 && dimensions(value, rows)) {
        v.cols = value
        v.rows = rows
        sessions.resize(v.target, v, value, rows)
      }
      if (op === 'ack' && args.length === 1 && size(value, Number.MAX_SAFE_INTEGER))
        sessions.ack(v.target, v, value)
    } catch {
      sessions.leave(v.target, v)
      v.send({ type: 'error' })
    }
  }

  // A reload or a closed window only stops looking. The sessions go on.
  function leaveAll() {
    for (const v of [...viewers.values()]) drop(v)
  }
  // The list of sessions changed. The page reads it again from Core.
  function news(id) {
    if (trusted(wc.mainFrame)) wc.mainFrame.send('aibo:sessions', id)
  }
  const show = (id, target) => target === wc && news(id)
  function changed(_event, cookie, _cause, removed) {
    if (removed && cookie.name === 'aibo_session' && cookie.domain === '127.0.0.1')
      void sessions.stopAll()
  }
  ipc.on(channel, receive)
  sessions.on('news', news)
  sessions.on('show', show)
  session.cookies.on('changed', changed)
  wc.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) leaveAll()
  })
  wc.on('render-process-gone', leaveAll)
  wc.once('destroyed', () => {
    session.cookies.removeListener('changed', changed)
    sessions.off('news', news)
    sessions.off('show', show)
    ipc.removeListener(channel, receive)
    leaveAll()
  })
}

module.exports = { installTerminal }

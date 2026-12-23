// Aibo outside her window. While the app is covered or folded away and she works, asks or listens, she
// stands in a corner of the screen: a clear window above the others that takes a press only where
// something of hers is drawn. The page of the app opens it and fills it (src/outside.tsx).
const { BaseWindow, WebContentsView, powerMonitor, screen } = require('electron')
const { spawn } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const width = 380
const tall = 660
/** Only the page itself opens this window, by this name and with nothing in it. */
const asked = ({ url, frameName, postBody }) =>
  url === 'about:blank' && frameName === 'aibo-outside' && !postBody

/** Presses go through to whatever is behind her. On Linux she would never hear of a pointer again. */
const through = (room, on) => {
  if (process.platform !== 'linux') room.setIgnoreMouseEvents(on, { forward: true })
}

/** Whether something fills the screen in front of the person: a film, a game, a talk with slides.
 * `changed` hears of it. She does not wait long for the first answer. */
function filling(changed) {
  const watch = { on: undefined, stop() {} }
  const say = (on) => {
    clearTimeout(late)
    if (on !== watch.on) changed((watch.on = on))
  }
  const late = setTimeout(say, process.platform === 'win32' ? 1500 : 0, false)
  if (process.platform !== 'win32') return watch
  const child = spawn(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      ...['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'],
      ...['-File', join(__dirname, 'windows', 'filled.ps1')]
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  )
  child.once('error', () => say(false))
  child.once('exit', () => say(false))
  child.stdin.on('error', () => {})
  child.stdout.on('data', (said) => say(String(said).trimEnd().endsWith('1')))
  watch.stop = () => {
    clearTimeout(late)
    changed = () => {}
    child.stdin.end()
  }
  return watch
}

/** `guard` throws unless a message comes from the page of the app. */
function installOutside(win, guard, profile, watch = filling) {
  const file = join(profile, 'outside.json')
  const wc = win.webContents
  let room
  let view
  let wanted = false
  let locked = false
  let filled
  let held

  // Where the person has put her, as long as that is on a screen. Otherwise the corner by the clock,
  // on the screen the pointer is at.
  function place() {
    const at = (area, x, y) => {
      const height = Math.min(tall, area.height)
      return { x, y: Math.max(area.y, y - height), width, height }
    }
    try {
      const { x, foot } = JSON.parse(readFileSync(file, 'utf8'))
      const area = screen
        .getAllDisplays()
        .map((display) => display.workArea)
        .find(
          (a) =>
            x + width / 2 > a.x &&
            x + width / 2 < a.x + a.width &&
            foot > a.y + 200 &&
            foot <= a.y + a.height
        )
      if (Number.isSafeInteger(x) && Number.isSafeInteger(foot) && area) return at(area, x, foot)
    } catch {
      // She has not been moved yet.
    }
    const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    return at(a, a.x + a.width - width, a.y + a.height)
  }
  function keep() {
    const { x, y, height } = room.getBounds()
    try {
      writeFileSync(file, JSON.stringify({ x, foot: y + height }), { mode: 0o600 })
    } catch {
      // A read-only profile only forgets where she stood.
    }
  }
  /** How things stand: whether the person is in the window of the app, whether it is put away, and
   * whether she is out. That it is covered by other windows, the page finds out itself. */
  function now() {
    if (wc.isDestroyed()) return
    const gone = !win.isVisible() || win.isMinimized()
    wc.send('aibo:outside', { front: win.isFocused(), gone, out: !!room?.isVisible() })
  }
  function stand() {
    if (!room) return
    const out = wanted && !locked && filled?.on === false
    if (out === room.isVisible()) return
    if (out) {
      const box = place()
      room.setBounds(box)
      view.setBounds({ ...box, x: 0, y: 0 })
      through(room, true)
      room.showInactive()
    } else {
      still()
      room.hide()
    }
    now()
  }
  /** She gives the keyboard back. */
  function still() {
    if (room?.isFocusable()) room.setFocusable(false)
  }
  function close() {
    wanted = false
    filled?.stop()
    const [old, page] = [room, view?.webContents]
    room = view = filled = undefined
    if (page && !page.isDestroyed()) page.close()
    if (old && !old.isDestroyed()) old.destroy()
  }
  function open(options) {
    close()
    const box = place()
    room = new BaseWindow({
      ...box,
      title: 'Aibo',
      show: false,
      frame: false,
      thickFrame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // A press on her must not take the keyboard from what the person writes in.
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true
    })
    view = new WebContentsView({ webContents: options.webContents })
    view.setBackgroundColor('#00000000')
    view.setBounds({ ...box, x: 0, y: 0 })
    room.contentView.addChildView(view)
    const page = view.webContents
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-frame-navigate', (event) => event.preventDefault())
    // The page has closed it.
    page.once('destroyed', () => view?.webContents === page && close())
    return page
  }
  const told = {
    show() {
      wanted = true
      filled ??= watch(stand)
      stand()
    },
    hide() {
      wanted = false
      filled?.stop()
      filled = undefined
      stand()
    },
    /** The pointer is over something of hers, or no longer. */
    touch: (on) => through(room, !on),
    /** The person takes her somewhere else. */
    hold() {
      held = { from: room.getPosition(), at: screen.getCursorScreenPoint() }
    },
    carry() {
      if (!held) return
      const { x, y } = screen.getCursorScreenPoint()
      room.setPosition(held.from[0] + x - held.at.x, held.from[1] + y - held.at.y)
    },
    leave() {
      if (held) keep()
      held = undefined
    },
    /** The person writes to her. Only then does she take the keyboard. */
    write() {
      room.setFocusable(true)
      room.setSkipTaskbar(true)
      room.focus()
      view.webContents.focus()
    },
    still
  }
  wc.ipc.on('aibo:outside', (event, what, value) => {
    try {
      guard(event.senderFrame)
    } catch {
      return
    }
    if (what === 'front') {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else if (room && Object.hasOwn(told, what)) told[what](value === true)
  })
  // Whoever drew her is gone, so she must not stay behind as a picture.
  wc.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) close()
  })
  wc.on('render-process-gone', close)
  for (const event of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore']) win.on(event, now)
  // Behind a locked screen nobody sees that she listens.
  const lock = (on) => () => {
    locked = on
    stand()
  }
  const [locks, unlocks] = [lock(true), lock(false)]
  powerMonitor.on('lock-screen', locks)
  powerMonitor.on('unlock-screen', unlocks)
  win.once('closed', () => {
    powerMonitor.off('lock-screen', locks)
    powerMonitor.off('unlock-screen', unlocks)
    close()
  })
  return { asked, open }
}

module.exports = { installOutside }

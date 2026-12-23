// Aibo's hand above another program: a clear window right on top of the one she uses. One sees
// through it, and every press goes through it. Where it lies is up to the helper, which follows the
// window of the program (windows/watch.cs). What is drawn in it is the same as on a web page.
const { BaseWindow, WebContentsView } = require('electron')
const { drawing } = require('./hand-drawing.cjs')
const { tr } = require('./words.cjs')

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Where it waits. It has to be shown there first, or Chromium never paints it when the helper does. */
const away = { x: -20000, y: -20000, width: 200, height: 120 }

function handAbove() {
  let made
  let idle
  /** The window she is in, and where her pointer is in it, in the dots of the screen. */
  let now
  let at

  async function make() {
    const win = new BaseWindow({
      ...away,
      show: false,
      frame: false,
      thickFrame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      title: 'Aibo'
    })
    win.setIgnoreMouseEvents(true)
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
    })
    view.setBackgroundColor('#00000000')
    win.contentView.addChildView(view)
    const fit = () => {
      const [width, height] = win.getContentSize()
      view.setBounds({ x: 0, y: 0, width, height })
    }
    win.on('resize', fit)
    fit()
    await view.webContents.loadURL('about:blank')
    const handle = win.getNativeWindowHandle()
    return {
      win,
      page: view.webContents,
      handle: String(handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE())
    }
  }
  async function draw(what) {
    const { page } = await made
    if (page.isDestroyed()) return
    // Places come in the dots of the screen. The page counts in its own.
    const wide = now?.box?.[2] ?? 0
    const code = `{
      const part = ${wide} ? innerWidth / ${wide} : 1
      const what = ${JSON.stringify(what)}
      for (const one of [what.at, what.ring]) for (const name in one) one[name] *= part
      ;(${drawing})()
      aiboHand.draw(what)
    }`
    await page.executeJavaScript(code).catch(() => {})
  }
  const inside = ({ x, y }) => {
    const [left, top] = now.box ?? [0, 0]
    return { x: x - left, y: y - top }
  }
  return {
    /** She goes to work in this window. The helper is told which window lies on top of it. */
    async on(it) {
      clearTimeout(idle)
      if (now?.window !== it.window) at = undefined
      now = it
      made ??= make()
      const { win, handle } = await made
      await draw({ name: it.name || tr('Aibo'), on: true, at })
      if (!win.isVisible()) win.showInactive()
      return handle
    },
    /** It was moved. What is drawn moves along with it. */
    place(it) {
      if (now === it && at) void draw({ at })
    },
    /** Her pointer goes there, and takes as long as a person needs to see where. */
    async to(it, to, ring) {
      if (now !== it || !made) return
      const next = inside(to)
      const slow = at ? Math.min(420, Math.max(140, Math.hypot(next.x - at.x, next.y - at.y) * 0.5)) : 0
      at = next
      const [x, y, width, height] = ring ?? []
      await draw({ at, slow, ring: ring && { ...inside({ x, y }), width, height } })
      await wait(slow + 40)
    },
    press(it, what) {
      if (now !== it || !at || !['click', 'double', 'right', 'choose', 'drag'].includes(what)) return
      void draw({ at, down: true, wave: true })
        .then(() => wait(130))
        .then(() => now === it && draw({ at, down: false }))
    },
    /** She is done there, or the person goes on in it themself. */
    off(it) {
      if (now !== it) return
      now = at = undefined
      void made?.then(({ win }) => {
        if (now || win.isDestroyed()) return
        win.hide()
        win.setBounds(away)
      })
      clearTimeout(idle)
      idle = setTimeout(() => {
        void made?.then(({ win }) => !win.isDestroyed() && win.destroy())
        made = undefined
      }, 60_000)
      idle.unref?.()
    }
  }
}
module.exports = { handAbove }

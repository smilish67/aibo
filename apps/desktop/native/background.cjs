const { existsSync, writeFileSync } = require('node:fs')
const { tr } = require('./words.cjs')

// While a phone may come in, Aibo goes on without a window. The page is gone, and the microphone
// with it. The sessions stay, and the PC does not fall asleep under them.
function background({
  Menu,
  Notification,
  Tray,
  nativeImage,
  powerMonitor,
  powerSaveBlocker,
  picture,
  told,
  open,
  quit
}) {
  let stay = false
  let tray
  let awake
  function power() {
    // On battery it is better to sleep than to run empty in a bag.
    const wanted = stay && !powerMonitor.isOnBatteryPower()
    if (wanted && awake === undefined) awake = powerSaveBlocker.start('prevent-app-suspension')
    if (wanted || awake === undefined) return
    powerSaveBlocker.stop(awake)
    awake = undefined
  }
  let watching = false
  function set(on) {
    stay = on
    if (!watching) {
      watching = true
      powerMonitor.on('on-battery', power)
      powerMonitor.on('on-ac', power)
    }
    power()
  }
  function face() {
    const whole = nativeImage.createFromPath(picture)
    const icon = nativeImage.createEmpty()
    if (whole.isEmpty()) return icon
    for (const scaleFactor of [1, 1.25, 1.5, 2, 3]) {
      const size = Math.round(16 * scaleFactor)
      const buffer = whole.resize({ width: size, height: size, quality: 'best' }).toPNG()
      icon.addRepresentation({ scaleFactor, width: size, height: size, buffer })
    }
    return icon
  }
  function explain() {
    // Said once. Whoever closes a window expects it to be over.
    const note = told()
    if (existsSync(note)) return
    try {
      writeFileSync(note, '', { mode: 0o600 })
    } catch {
      // Saying it again is better than not saying it.
    }
    const title = tr('Aibo is still running')
    const content = tr(
      'You can go on from your phone. To quit, click Aibo at the right end of the taskbar.'
    )
    if (process.platform === 'win32') tray.displayBalloon({ title, content, respectQuietTime: true })
    else if (Notification.isSupported()) new Notification({ title, body: content }).show()
  }
  function label() {
    tray.setToolTip(tr('Aibo'))
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tr('Open Aibo'), click: open },
        { type: 'separator' },
        { label: tr('Quit'), click: quit }
      ])
    )
  }
  return {
    set,
    /** The phone chose another language while no window is open. */
    renew: () => tray && label(),
    staying: () => stay,
    /** The last window is closed. Without this sign nobody would know that Aibo is still there. */
    rest() {
      if (!tray) {
        tray = new Tray(face())
        label()
        tray.on('click', open)
      }
      explain()
    },
    wake() {
      tray?.destroy()
      tray = undefined
    }
  }
}

module.exports = { background }

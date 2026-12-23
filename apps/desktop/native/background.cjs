const { existsSync, writeFileSync } = require('node:fs')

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
    const title = '아이보는 계속 켜져 있어요'
    const content = '휴대폰에서 이어서 쓸 수 있어요. 끄려면 작업 표시줄 오른쪽의 아이보를 누르세요.'
    if (process.platform === 'win32') tray.displayBalloon({ title, content, respectQuietTime: true })
    else if (Notification.isSupported()) new Notification({ title, body: content }).show()
  }
  return {
    set,
    staying: () => stay,
    /** The last window is closed. Without this sign nobody would know that Aibo is still there. */
    rest() {
      if (!tray) {
        tray = new Tray(face())
        tray.setToolTip('아이보')
        tray.setContextMenu(
          Menu.buildFromTemplate([
            { label: '아이보 열기', click: open },
            { type: 'separator' },
            { label: '끝내기', click: quit }
          ])
        )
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

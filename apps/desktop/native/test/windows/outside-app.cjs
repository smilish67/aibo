// Aibo outside her window on Windows. Only for a desktop that nobody sees, because it takes the
// keyboard for a moment (hidden.ps1): whether the window she stands in is clear, lets presses through
// where nothing of hers is, and leaves the keyboard to the program the person is in.
const { app, BaseWindow, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFile, spawn } = require('node:child_process')
const { mkdtempSync } = require('node:fs')
const { createServer } = require('node:http')
const { join } = require('node:path')
const { promisify } = require('node:util')
const { installOutside } = require('../../outside.cjs')
const home = mkdtempSync(join(__dirname, 'profile-'))
app.setPath('userData', home)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const said = (...words) => console.log(...words)
const styles = { over: 0x8, through: 0x20, tool: 0x80, clear: 0x80000, bar: 0x40000, silent: 0x08000000 }
/** Windows asks this process about its own window while a script looks at it, so nothing may wait here. */
const windows = async () => {
  const { stdout } = await promisify(execFile)('powershell.exe', [
    ...['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, 'windows.ps1')]
  ])
  return stdout
    .trim()
    .split(/\r?\n/)
    .map((row) => {
      const [window, kind, box, style, title] = row.split('\t')
      const bits = parseInt(style, 16)
      const is = Object.keys(styles).filter((name) => bits & styles[name])
      return { window, kind, box: box.split(',').map(Number), is, title }
    })
}
const page = `<!doctype html><title>Room</title><body style="background:#223"><script>
  let now = {}
  aiboOutside.listen((next) => (now = next))
  function comeOut() {
    const view = window.open('about:blank', 'aibo-outside')
    if (!view) return 'no window'
    view.document.body.innerHTML =
      '<style>body{margin:0;background:none;overflow:hidden}i{position:fixed;inset:auto 40px 40px;height:80px;border-radius:40px;background:#f9a68c}input{position:fixed;left:60px;bottom:60px}</style><i></i><input>'
    const i = view.document.querySelector('i')
    let n = 0
    ;(function turn() { i.style.opacity = 0.9 + (n++ % 2) / 20; view.requestAnimationFrame(turn) })()
    window.her = view
    aiboOutside.tell('show')
    return 'open'
  }
</script>`

app.whenReady().then(async () => {
  let failed = false
  let film
  const server = createServer((_, res) => res.setHeader('content-type', 'text/html').end(page))
  try {
    // What fills the screen is asked of Windows itself.
    const watch = spawn(
      'powershell.exe',
      [
        ...['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'],
        ...['-File', join(__dirname, '..', '..', 'windows', 'filled.ps1')]
      ],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    const start = Date.now()
    const answer = await new Promise((resolve) => {
      watch.stdout.once('data', (said) => resolve(String(said).trim()))
      watch.once('exit', () => resolve('ended'))
    })
    said('filled:', answer, 'after', Date.now() - start, 'ms')
    assert.match(answer, /^[01]$/)
    const ends = new Promise((resolve) => watch.once('exit', resolve))
    watch.stdin.end()
    assert.equal(await Promise.race([ends, wait(5000).then(() => 'still there')]), 0)

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const win = new BrowserWindow({
      ...{ width: 700, height: 500, show: false },
      webPreferences: { preload: join(__dirname, '..', '..', 'preload.cjs'), sandbox: true }
    })
    const outside = installOutside(
      win,
      (frame) => assert.ok(frame === win.webContents.mainFrame, 'a stranger'),
      home,
      // On a desktop that nobody sees, Windows always says that something fills the screen.
      (changed) => {
        film = (on) => changed((state.on = on))
        const state = { on: undefined, stop() {} }
        setTimeout(film, 50, false)
        return state
      }
    )
    win.webContents.setWindowOpenHandler((asked) =>
      outside.asked(asked) ? { action: 'allow', createWindow: outside.open } : { action: 'deny' }
    )
    await win.loadURL('http://127.0.0.1:' + server.address().port)
    win.showInactive()
    const js = (code) => win.webContents.executeJavaScript(code, true)
    assert.equal(await js('comeOut()'), 'open')
    const she = async () => {
      const [out] = BaseWindow.getAllWindows().filter((one) => one.id !== win.id)
      if (!out?.isVisible()) return
      const handle = String(out.getNativeWindowHandle().readUInt32LE(0))
      return { out, ...(await windows()).find((one) => one.window === handle) }
    }
    let her
    for (let i = 0; i < 40 && !her; i++) {
      await wait(150)
      her = await she()
    }
    said('she', her?.box, her?.is, JSON.stringify(await js('now')))
    assert.ok(her, 'She does not come out.')
    for (const is of ['over', 'through', 'clear', 'silent']) assert.ok(her.is.includes(is), 'not ' + is)
    assert.ok(!her.is.includes('bar'), 'She stands in the task bar.')

    // Painted, and clear where nothing of hers is.
    const view = her.out.contentView.children[0].webContents
    let last
    let frames = 0
    view.beginFrameSubscription(false, (image) => {
      frames++
      last = image
    })
    await wait(900)
    view.endFrameSubscription()
    const dots = last?.toBitmap() ?? Buffer.alloc(4, 255)
    let clear = 0
    for (let i = 3; i < dots.length; i += 4) if (!dots[i]) clear++
    said('painted', frames, 'times,', Math.round((clear * 400) / dots.length), '% clear')
    assert.ok(
      frames > 1 && clear > dots.length / 8 && clear < dots.length / 4,
      'not painted as it should'
    )

    await js('aiboOutside.tell("touch", true)')
    await wait(150)
    assert.ok(!(await she()).is.includes('through'), 'She cannot be pressed.')
    await js('aiboOutside.tell("write")')
    await wait(300)
    her = await she()
    said('writing', her.is, 'focused', her.out.isFocused(), view.isFocused())
    assert.ok(!her.is.includes('silent') && !her.is.includes('bar'))
    await js('aiboOutside.tell("still")')
    await js('aiboOutside.tell("touch", false)')
    await wait(150)
    her = await she()
    assert.ok(her.is.includes('silent') && her.is.includes('through') && !her.is.includes('bar'))

    // The page of the app hears when it is put away, and when other windows cover it. The second
    // comes from Chromium, which stops looking while the display is switched off.
    win.minimize()
    await wait(600)
    said('folded', await js('[document.hidden, now.gone, now.out]'))
    assert.deepEqual(await js('[now.gone, now.out]'), [true, true])
    win.restore()
    await wait(600)
    const cover = new BrowserWindow({ ...win.getBounds(), show: false, backgroundColor: '#445566' })
    await cover.loadURL('data:text/html,<body style="background:%23456">')
    cover.setBounds({ x: win.getBounds().x - 20, y: win.getBounds().y - 20, width: 800, height: 600 })
    cover.show()
    await wait(3000)
    said('covered', await js('[document.hidden, now.front, now.gone]'))
    cover.destroy()

    film(true)
    await wait(200)
    assert.equal(await she(), undefined, 'She stands in front of a film.')
    film(false)
    await wait(300)
    assert.ok(await she(), 'She does not come back after the film.')
    await js('aiboOutside.tell("hide")')
    await wait(300)
    assert.equal(await she(), undefined, 'She stays.')
    await js('aiboOutside.tell("show")')
    await wait(500)
    assert.ok(await she(), 'She does not come out again.')
    // A new page of the app knows nothing of her.
    win.webContents.reload()
    await wait(800)
    assert.equal(await she(), undefined, 'She stays behind as a picture.')
    said('all ok')
  } catch (error) {
    failed = true
    said('NOT OK', String(error.stack).slice(0, 900))
  }
  server.close()
  app.exit(failed ? 1 : 0)
})

// The clear window with Aibo's hand, on a desktop that nobody sees: whether it lies right on top of
// the window she uses, goes along with it, and lets everything through.
const { app, BaseWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFile, spawn } = require('node:child_process')
const { existsSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { promisify } = require('node:util')
const { handAbove } = require('../../over.cjs')
const { handsOnPrograms } = require('../../programs.cjs')
const home = mkdtempSync(join(__dirname, 'profile-'))
app.setPath('userData', home)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
const log = join(home, 'ledger.log')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Windows asks this process about its own window while a script looks at it, so nothing may wait here. */
const script = (name, ...more) =>
  promisify(execFile)('powershell.exe', [
    ...['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, name)],
    ...more
  ]).then(({ stdout }) => stdout.trim())
const windows = async (...first) =>
  (await script('windows.ps1', ...first)).split(/\r?\n/).map((row) => {
    const [window, kind, box, style, title] = row.split('\t')
    return { window, kind, box: box.split(',').map(Number), style: parseInt(style, 16), title }
  })

app.whenReady().then(async () => {
  let ledger
  let failed = false
  const said = (...words) => console.log(...words)
  try {
    // Beside the screen it can be painted, and still nobody sees it.
    const aside = process.argv.includes('--aside') ? ['1', '-4000'] : []
    ledger = spawn(join(__dirname, 'ledger.exe'), [log, ...aside], { stdio: 'ignore' })
    while (!existsSync(log) || !readFileSync(log, 'utf8').includes('ready')) await wait(100)
    const hands = handsOnPrograms({ tell: () => {}, over: handAbove(), ours: 'c:\\nowhere.exe' })
    // Beside the screen it does not stand in the task bar, so it is in no list either.
    const { window } = (await windows()).find((w) => w.title === '달맞이 장부')
    const { lines } = await hands['app.look']({ window, name: '아이보' })
    await wait(400)
    const n = (words) => Number(new RegExp('\\[(\\d+) ' + words).exec(lines.join('\n'))[1])
    await hands['app.point']({ window, step: { do: 'click', on: n('button 추가') } })
    await wait(300)
    const [over] = BaseWindow.getAllWindows()
    const page = over.contentView.children[0].webContents
    const all = await windows()
    const at = all.findIndex((w) => w.window === window)
    const mine = all[at - 1]
    assert.match(mine?.kind ?? '', /^Chrome_WidgetWin/, 'It is not right above the window.')
    assert.ok(mine.style & 0x20 && mine.style & 0x80000, 'It does not let presses through.')
    assert.ok(mine.style & 0x08000000, 'It could take the keyboard.')
    const inner = await page.executeJavaScript(
      '[innerWidth, innerHeight, devicePixelRatio, document.visibilityState]'
    )
    said('page', inner, 'over', mine.box, 'window', all[at].box)
    const [left, top, width, height] = all[at].box
    // Windows counts an edge that nobody sees.
    assert.ok(
      Math.abs(mine.box[0] - left) < 12 && Math.abs(mine.box[1] - top) < 12,
      'It lies elsewhere.'
    )
    assert.ok(
      Math.abs(mine.box[2] - width) < 20 && Math.abs(mine.box[3] - height) < 20,
      'It is not as large.'
    )
    async function painted(on) {
      let last
      let frames = 0
      page.beginFrameSubscription(false, (image) => {
        frames++
        last = image
      })
      await hands['app.point']({ window, step: { do: 'click', on: n(on) } })
      await wait(700)
      page.endFrameSubscription()
      const dots = last?.toBitmap() ?? Buffer.alloc(4, 255)
      let clear = 0
      for (let i = 3; i < dots.length; i += 4) if (!dots[i]) clear++
      const { width, height } = last?.getSize() ?? {}
      said(
        'painted',
        frames,
        'times,',
        Math.round((clear * 400) / dots.length),
        '% clear',
        width,
        height
      )
      assert.ok(frames > 0 && clear > dots.length / 8, 'It is not painted.')
      return last
    }
    writeFileSync(join(__dirname, 'over.png'), (await painted('button 내역 삭제')).toPNG())
    // Along with the window: elsewhere and larger, folded away, and back.
    const over2 = (all) => all.find((w) => w.window === mine.window)
    const [x] = all[at].box
    const moved = await windows(window, 'move', [x + 200, 160, 1000, 720])
    const [now, then] = [over2(moved).box, moved.find((w) => w.window === window).box]
    said('moved', then, 'over', now)
    assert.ok(
      now.every((n, i) => Math.abs(n - then[i]) < 20),
      'It stays behind.'
    )
    assert.equal(over2(await windows(window, 'fold')), undefined, 'It hangs above nothing.')
    const again = await windows(window, 'unfold')
    assert.equal(
      again.findIndex((w) => w.window === window) - 1,
      again.indexOf(over2(again)),
      'It does not come back.'
    )
    await painted('checkbox 알림')
    const { data } = await hands['app.picture']({ window, width: 1600, quality: 90, hand: true })
    writeFileSync(join(__dirname, 'under.jpg'), Buffer.from(data, 'base64'))
    if (!aside.length) {
      await hands['app.act']({ window, step: { do: 'click', on: n('checkbox 알림') } })
      assert.match(readFileSync(log, 'utf8'), /tick=True/)
    }
    await hands['app.free']()
    await wait(400)
    assert.ok(!(await windows()).some((w) => w.window === mine.window), 'It stays when she is done.')
    said('all ok')
  } catch (error) {
    failed = true
    said('NOT OK', error.code ?? '', error.detail ?? '', String(error.stack).slice(0, 900))
  }
  ledger?.kill()
  app.exit(failed ? 1 : 0)
})

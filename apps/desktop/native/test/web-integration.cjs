// Run explicitly in a temporary home, loopback namespace and Xvfb (docs/ux/local-web.md).
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createServer } = require('node:http')
const { once } = require('node:events')
const { networkInterfaces } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { buildSync } = require('esbuild')
const { _electron } = require('playwright')

async function listen(t, serve) {
  const server = createServer(serve)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function until(check, label) {
  for (let n = 0; n < 120; n++) {
    if (await check()) return
    await delay(40)
  }
  assert.fail(label)
}

test('LocalWeb at 600 × 400 in hidden sandboxed Electron', { timeout: 75000 }, async (t) => {
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
  assert.match(process.env.HOME, /^\/tmp\/aibo-web\.[a-zA-Z0-9_]+$/)
  const files = buildSync({
    stdin: {
      resolveDir: join(__dirname, '../../src'),
      loader: 'tsx',
      contents: `
      import {createRoot} from 'react-dom/client'
      import {useState} from 'react'
      import {Context} from './shared'
      import {LocalWeb} from './local-web'
      import './style.css'
      window.pins=[]
      const host={writable:true,insert:async(...args)=>window.pins.push(args),run:fn=>fn(),notify:m=>window.notice=m}
      function Fixture(){
        const [tab,patch]=useState({id:'one',kind:'web',title:'웹 브라우저'})
        const [active,toggle]=useState(true)
        const [open,set]=useState(true)
        window.toggle=toggle
        window.closeTab=()=>set(false)
        window.saved=tab.url
        return <Context.Provider value={host}><div className="desktop" style={{'--side':'260px'}}>
          <main className="d-stage" style={{gridColumn:2,gridRow:2}}>
            <div className="d-surface" style={{height:'100%'}} hidden={!active}>
              {open && <LocalWeb active={active} tab={tab} patch={data=>patch({...tab,...data})} p="p"/>}
            </div>
          </main>
          <aside className="d-assistant"><input id="companion"/></aside>
          <div className="d-resize" role="separator"/>
        </div></Context.Provider>
      }
      createRoot(document.querySelector('#root')).render(<Fixture/>)
    `
    },
    jsx: 'automatic',
    bundle: true,
    write: false,
    outfile: 'fixture.js',
    define: { 'process.env.NODE_ENV': '"production"' }
  }).outputFiles
  let coreRequests = 0
  const core = await listen(t, (req, res) => {
    if (req.url === '/private') coreRequests++
    if (req.url === '/fixture.js' || req.url === '/fixture.css') {
      res.setHeader('Content-Type', req.url.endsWith('.js') ? 'application/javascript' : 'text/css')
      return res.end(files.find((file) => file.path.endsWith(req.url)).contents)
    }
    res.setHeader('Content-Type', 'text/html')
    res.setHeader('Set-Cookie', 'hostOnly=fixture; HttpOnly')
    res.end(
      '<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/fixture.css"><body style="margin:0"><div id="root"></div><script src="/fixture.js"></script>'
    )
  })
  let leaked = false,
    loads = 0,
    fail = true
  const site = await listen(t, (req, res) => {
    if (req.headers['x-aibo-local'] || req.headers.cookie?.includes('hostOnly')) leaked = true
    if (req.url === '/redirect') {
      res.writeHead(302, { location: core + '/private' })
      return res.end()
    }
    if (req.url === '/retry' && fail) return req.socket.destroy()
    if (req.url === '/download') {
      res.setHeader('Content-Disposition', 'attachment; filename="fixture.txt"')
      return res.end('fixture')
    }
    if (req.url === '/first') loads++
    res.setHeader('Content-Type', 'text/html')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
    res.end(
      '<!doctype html><input><a href="/next?view=full#part">next</a><a download href="/download">download</a>'
    )
  })
  const host = await _electron.launch({
    executablePath: require('electron'),
    chromiumSandbox: true,
    args: ['--ozone-platform=x11', join(__dirname, 'web-host.cjs')],
    env: { ...process.env, TEST_ORIGIN: core },
    timeout: 15000
  })
  t.after(() => host.close())
  const page = await host.firstWindow()
  page.setDefaultTimeout(5000)
  const field = page.getByLabel('웹 주소')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const enter = async (value) => {
    await field.fill(value)
    await field.press('Enter')
  }
  const count = () =>
    host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.length)
  const attached = (expected = 1) =>
    until(async () => (await count()) === expected, 'attached views ' + expected)
  const guest = (code) =>
    host.evaluate(
      ({ BrowserWindow }, code) =>
        BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.executeJavaScript(
          code,
          true
        ),
      code
    )
  await field.waitFor()
  assert.equal(await count(), 0)
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.hidden = true
    document.body.append(frame)
  })
  assert.equal(
    await host.evaluate(({ BrowserWindow }, site) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      const frame = wc.mainFrame.frames[0]
      const id = crypto.randomUUID()
      if (!frame) return false
      wc.ipc.emit('aibo:web', { sender: wc, senderFrame: frame }, id, 'navigate', site)
      wc.ipc.emit('aibo:web', { sender: wc, senderFrame: wc.mainFrame }, id, 'navigate', 'file:///tmp')
      wc.ipc.emit(
        'aibo:web',
        { sender: wc, senderFrame: wc.mainFrame },
        id,
        'navigate',
        'http://localhost:4317/'
      )
      wc.ipc.emit(
        'aibo:web',
        { sender: wc, senderFrame: wc.mainFrame },
        id,
        'navigate',
        'http://127.0.0.1:4310/'
      )
      return true
    }, site),
    true
  )
  for (const bad of [
    'file:///tmp',
    'javascript:alert(0)',
    'https://guest:fixture@example.invalid',
    core.replace('127.0.0.1', 'localhost') + '/private'
  ]) {
    await enter(bad)
    await page.getByRole('alert').waitFor()
    assert.equal(await count(), 0)
  }
  await enter(site.slice(7) + '/first')
  await attached()
  assert.equal(await host.evaluate(({ webContents }) => webContents.getAllWebContents().length), 2)
  assert.equal(
    await guest('!!(window.process || window.require || window.aiboWeb || window.electron)'),
    false
  )
  assert.equal(await guest("window.open('/popup') === null"), true)
  assert.equal(
    await guest('navigator.permissions.query({name:"geolocation"}).then(p=>p.state)'),
    'denied'
  )
  assert.equal(await guest(`fetch('${core}/private',{mode:'no-cors'}).then(()=>false,()=>true)`), true)
  assert.equal(coreRequests, 0)
  assert.equal(leaked, false)
  assert.equal(
    await host.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].contentView.children[0].webContents
      const denied = new Promise((resolve) =>
        wc.session.once('will-download', (event) => resolve(event.defaultPrevented))
      )
      await wc.executeJavaScript("document.querySelector('a[download]').click()", true)
      return denied
    }),
    true
  )
  assert.equal(await page.evaluate(() => pins.length), 0)
  assert.equal(
    await host.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const view = win.contentView.children[0]
      const prefs = view.webContents.getLastWebPreferences()
      const b = view.getBounds()
      return (
        !win.isVisible() &&
        prefs.sandbox &&
        prefs.contextIsolation &&
        !prefs.nodeIntegration &&
        !view.webContents.session.isPersistent() &&
        view.webContents.session !== win.webContents.session &&
        b.x >= 50 &&
        b.y >= 80 &&
        b.width > 400 &&
        b.height > 50 &&
        b.y + b.height <= 250
      )
    }),
    true
  )
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 640))
  await until(
    () =>
      host.evaluate(({ BrowserWindow }) => {
        const b = BrowserWindow.getAllWindows()[0].contentView.children[0]?.getBounds()
        return b?.height > 400 && b.x >= 50 && b.x + b.width <= 737 && b.width > 650
      }),
    'clip view before the right panel resize handle'
  )
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 400))
  await until(
    () =>
      host.evaluate(({ BrowserWindow }) => {
        const b = BrowserWindow.getAllWindows()[0].contentView.children[0]?.getBounds()
        return b && b.y + b.height <= 250
      }),
    'clip view above the companion at minimum height'
  )
  await guest("document.querySelector('input').value='held'")
  await page.evaluate(() => toggle(false))
  await attached(0)
  await page.evaluate(() => toggle(true))
  await attached()
  assert.equal(await guest("document.querySelector('input').value"), 'held')
  for (const markup of [
    '<dialog open>settings</dialog>',
    '<div role="menu">menu</div>',
    '<div data-aibo-web-overlay>overlay</div>'
  ]) {
    await page.evaluate((html) => document.body.insertAdjacentHTML('beforeend', html), markup)
    await attached(0)
    await page.evaluate(() => document.body.lastElementChild.remove())
    await attached()
  }
  await page.evaluate(() => document.dispatchEvent(new DragEvent('dragstart')))
  await attached(0)
  await page.evaluate(() => document.dispatchEvent(new DragEvent('dragend')))
  await attached()
  await page.locator('#companion').focus()
  await page.keyboard.press('Control+l')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'companion')
  await host.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].contentView.children[0].webContents
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: ['control'] })
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'L', modifiers: ['control'] })
  })
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === '웹 주소')
  await field.fill('unfinished')
  await field.press('Escape')
  assert.equal(await field.inputValue(), site + '/first')
  await guest("document.querySelector('a').click()")
  await page.waitForFunction(() => saved?.endsWith('/next'))
  await attached()
  assert.equal(await field.inputValue(), site + '/next?view=full#part')
  await button('주소 복사').click()
  await page.waitForFunction(() => !!window.notice)
  if (await page.evaluate(() => notice.includes('직접'))) {
    await page.waitForFunction(
      () =>
        document.activeElement.selectionEnd === document.activeElement.value?.length &&
        document.activeElement.selectionStart === 0
    )
  } else {
    assert.equal(
      await host.evaluate(({ clipboard }) => clipboard.readText()),
      site + '/next?view=full#part'
    )
  }
  assert.equal(await page.evaluate(() => pins.length), 0)
  await button('보드에 링크 카드로 저장').click()
  assert.deepEqual(await page.evaluate(() => pins.map(([p, type, data]) => [p, type, data.url])), [
    ['p', 'material', site + '/next?view=full#part']
  ])
  await button('뒤로').click()
  await page.waitForFunction(() => saved.endsWith('/first'))
  await button('앞으로').click()
  await page.waitForFunction(() => saved.endsWith('/next'))
  await field.press('Alt+ArrowLeft')
  await page.waitForFunction(() => saved.endsWith('/first'))
  const previous = loads
  await button('새로고침').click()
  await until(() => loads > previous, 'reload')
  await attached()
  await enter(site + '/redirect')
  await page.getByRole('alert').waitFor()
  assert.equal(coreRequests, 0)
  await enter(site + '/retry')
  await page.getByText(/페이지를 열 수 없습니다/).waitFor()
  fail = false
  await button('다시 시도').click()
  await page.waitForFunction(() => saved.endsWith('/retry'))
  await attached()
  await page.evaluate(() => closeTab())
  await attached(0)
  await until(
    () => host.evaluate(({ webContents }) => webContents.getAllWebContents().length === 1),
    'guest released'
  )
  assert.equal(leaked, false)
})

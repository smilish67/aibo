// Linux only. Run with an isolated HOME, network namespace and Xvfb per docs/ux/terminal.md.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { networkInterfaces } = require('node:os')
if (!process.versions.electron && process.argv[2] !== '--isolated') {
  const { mkdtempSync, rmSync } = require('node:fs')
  const { spawnSync } = require('node:child_process')
  const home = mkdtempSync('/tmp/aibo-terminal.')
  try {
    const result = spawnSync(
      'unshare',
      [
        '--map-current-user',
        '--net',
        '--keep-caps',
        'bash',
        '-ec',
        'ip link set lo up; exec xvfb-run -a -s "-screen 0 1024x768x24 -nolisten tcp" node "$1" --isolated',
        'bash',
        __filename
      ],
      { stdio: 'inherit', env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, LANG: 'C.UTF-8' } }
    )
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
  return
}
assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
assert.match(process.env.HOME, /^\/tmp\/aibo-terminal\.[a-zA-Z0-9_]+$/)

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron')
  const { installTerminal } = require('../terminal.cjs')
  const origin = process.env.TEST_ORIGIN
  app.disableHardwareAcceleration()
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 600,
      height: 400,
      webPreferences: {
        sandbox: true,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(__dirname, '../terminal-preload.cjs')
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    global.launches = []
    installTerminal(win, origin, async (target) => {
      global.launches.push(target)
      return {
        file: '/bin/bash',
        args: ['--noprofile', '--norc', '-i'],
        cwd: process.env.HOME,
        env: {
          HOME: process.env.HOME,
          PATH: '/usr/bin:/bin',
          LANG: 'C.UTF-8',
          PS1: 'ready> ',
          HISTFILE: '/dev/null'
        }
      }
    })
    await win.loadURL(origin + '/')
  })
} else {
  const { test } = require('node:test')
  const { createServer } = require('node:http')
  const { _electron } = require('playwright')
  const { build } = require('esbuild')
  test(
    'isolated hidden Electron, sandbox preload, real xterm and Bash at 600 × 400',
    { timeout: 45000 },
    async (t) => {
      const { outputFiles } = await build({
        stdin: {
          resolveDir: join(__dirname, '../../src'),
          loader: 'tsx',
          contents: `
        import { StrictMode, useState } from 'react'
        import { createRoot } from 'react-dom/client'
        import './style.css'
        import { LocalTerminal } from './local-terminal'

        function Test() {
          const [active, show] = useState(true)
          const [auto, set] = useState(false)
          return <>
            <button onClick={() => show(!active)}>전환</button>
            <button onClick={() => set(true)}>추가</button>
            <div className="d-surface" style={{width: '65%', height: 330}}>
              <LocalTerminal key={String(auto)} active={active} autoStart={auto}
                p="p" areaId="tree" tab={{id:'term', title:'셸', kind:'terminal'}} />
            </div>
          </>
        }

        createRoot(document.querySelector('main')).render(<StrictMode><Test/></StrictMode>)
      `
        },
        bundle: true,
        jsx: 'automatic',
        write: false,
        outfile: 'test.js',
        define: { 'process.env.NODE_ENV': '"development"' }
      })
      const assets = new Map(outputFiles.map((f) => [f.path.split('/').pop(), f.contents]))
      const server = createServer((req, res) => {
        if (req.url === '/')
          return res.end(
            '<!doctype html><meta charset=utf-8><link rel=stylesheet href=/test.css><main class=desktop style="display:block"></main><script src=/test.js></script>'
          )
        res.setHeader('Content-Type', req.url.endsWith('css') ? 'text/css' : 'text/javascript')
        res.end(assets.get(req.url.slice(1)))
      })
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      t.after(() => server.close())
      const origin = 'http://127.0.0.1:' + server.address().port
      const app = await _electron.launch({
        executablePath: require('electron'),
        args: ['--ozone-platform=x11', '--disable-gpu', __filename],
        chromiumSandbox: true,
        env: { ...process.env, TEST_ORIGIN: origin },
        timeout: 15000
      })
      t.after(() => app.close())
      const page = await app.firstWindow()
      page.setDefaultTimeout(7000)
      const launches = () => app.evaluate(() => global.launches)
      const button = (name) => page.getByRole('button', { name, exact: true })
      const rows = page.locator('.xterm-rows')
      const printed = async (value) =>
        page.waitForFunction(
          (text) =>
            document.querySelector('.xterm-rows')?.textContent.replaceAll('\u00a0', ' ').includes(text),
          value
        )
      const enter = async (command) => {
        await page.keyboard.type(command)
        await page.keyboard.press('Enter')
      }
      await button('실행').waitFor()
      assert.deepEqual(await launches(), [])
      await page.keyboard.press('Enter')
      await printed('ready>')
      await enter('export AIBO=retained')
      await page.keyboard.type('echo "$AIBO" ')
      await button('전환').click()
      await rows.waitFor({ state: 'hidden' })
      await button('전환').click()
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA')
      await printed('echo')
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.imeSetComposition', { text: '한글', selectionStart: 2, selectionEnd: 2 })
      await cdp.send('Input.insertText', { text: '한글' })
      await page.keyboard.press('Enter')
      await printed('retained 한글')
      assert.doesNotMatch(await rows.textContent(), /한글한글/)
      assert.deepEqual(await launches(), [{ projectId: 'p', areaId: 'tree', tabId: 'term' }])
      await enter('sleep 20 && echo $((8*103))')
      await page.keyboard.press('Control+c')
      await enter('echo $((7*93))')
      await printed('651')
      assert.ok(!(await rows.textContent()).includes('824'))
      const columns = async () => page.locator('.xterm-screen').evaluate((el) => el.clientWidth)
      const before = await columns()
      await page.locator('.d-surface').evaluate((el) => (el.style.width = '98%'))
      await page.waitForFunction((w) => document.querySelector('.xterm-screen').clientWidth > w, before)
      await enter('echo size-$COLUMNS')
      await page.waitForFunction(() =>
        /size-[6-9]\d/.test(document.querySelector('.xterm-rows').textContent)
      )
      await enter('seq 1090 1130')
      await printed('1130ready>')
      await page.keyboard.press('Shift+PageUp')
      await page.waitForFunction(
        () => !document.querySelector('.xterm-rows').textContent.includes('1130')
      )
      await page.keyboard.press('Shift+PageDown')
      await printed('1130ready>')
      await enter('exit 9')
      await button('다시 실행').waitFor()
      assert.match(await page.getByRole('status').textContent(), /9/)
      assert.match(await rows.textContent(), /1130/)
      await button('다시 실행').click()
      await printed('ready>')
      assert.equal((await launches()).length, 2)
      await button('추가').click()
      await printed('ready>')
      assert.equal((await launches()).length, 3)
      await app.evaluate(async ({ session }, url) => {
        const cookies = session.defaultSession.cookies
        await cookies.set({ url, name: 'aibo_session', value: 'temporary', httpOnly: true })
        await cookies.remove(url, 'aibo_session')
      }, origin)
      await button('다시 시도').waitFor()
      assert.equal(await rows.count(), 0)
      assert.equal(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((w) => w.isVisible())
        ),
        false
      )
    }
  )
}

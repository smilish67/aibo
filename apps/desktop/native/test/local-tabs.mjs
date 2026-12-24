// Linux: run node test/local-tabs.mjs in apps/desktop/native after the desktop Vite build.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-tabs')
else
  test(
    'local desktop · one plus menu, browser tabs, real shells and a cold restart',
    { timeout: 90000 },
    journey
  )

async function journey(t) {
  alone()
  const bundle = await stage()
  const start = () => open(bundle)
  let { host, page } = await start()
  t.after(() => host.close().catch(() => {}))
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
  const menu = () => page.getByRole('dialog', { name: '새 탭' })
  const plus = () => page.getByTitle('새 탭', { exact: true }).click()
  const bar = () => page.getByTestId('project-tab-bar')
  const tab = (name) => bar().getByRole('tab', { name, exact: true })
  const address = () => page.getByLabel('웹 주소', { exact: true }).filter({ visible: true })
  const guest = () =>
    host.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].contentView.children[0]?.webContents.getURL() ?? null
    )
  const inGuest = (code) =>
    host.evaluate(
      ({ BrowserWindow }, js) =>
        BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.executeJavaScript(js),
      code
    )
  const saved = (path = '/tabs') =>
    page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'PUT')

  let down = true
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.headers)
    if (req.url === '/retry' && down) return req.socket.destroy()
    if (req.url === '/inside')
      return res.writeHead(302, { location: 'http://127.0.0.1:4317/health' }).end()
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'x-frame-options': 'DENY',
      ...(req.url === '/first' ? { 'set-cookie': 'signed=yes; Max-Age=9999; Path=/' } : {})
    })
    res.end(
      '<title>' +
        ({ '/next': '둘째 쪽', '/retry': '다시 연 쪽' }[req.url] ?? '첫 쪽') +
        '</title><a href="/next" target="_blank">다음</a><p>' +
        (req.headers.cookie ?? '') +
        '</p>'
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const site = 'http://127.0.0.1:' + server.address().port

  // One plus button lists what this PC can really open.
  await plus()
  for (const name of ['웹 브라우저', '터미널', '새 문서', '파일 가져오기'])
    await expect(button(name, menu())).toBeVisible()
  await page.keyboard.type(site + '/first')
  await page.keyboard.press('Enter')
  await expect.poll(guest).toBe(site + '/first')
  await expect(tab('첫 쪽')).toHaveAttribute('aria-selected', 'true')
  assert.ok(seen.every((h) => !h['x-aibo-local'] && !(h.cookie ?? '').includes('aibo_session')))
  assert.deepEqual(await inGuest('[typeof require, typeof process, typeof window.aiboWeb]'), [
    'undefined',
    'undefined',
    'undefined'
  ])
  assert.equal(
    await inGuest('navigator.permissions.query({ name: "geolocation" }).then((p) => p.state)'),
    'denied'
  )
  // Only Aibo's own page opens pages, and only pages.
  const all = () => host.evaluate(({ webContents }) => webContents.getAllWebContents().length)
  const before = await all()
  assert.ok(
    await host.evaluate(({ BrowserWindow }, address) => {
      const [win] = BrowserWindow.getAllWindows()
      const wc = win.webContents
      const [view] = win.contentView.children
      const send = (senderFrame, to) =>
        wc.ipc.emit('aibo:web', { sender: wc, senderFrame }, crypto.randomUUID(), 'navigate', to)
      send(view.webContents.mainFrame, address)
      for (const to of ['file:///tmp', 'javascript:alert(0)', 'https://a:b@example.invalid'])
        send(wc.mainFrame, to)
      return true
    }, site)
  )
  assert.equal(await all(), before)
  // What opens above the page is never hidden behind it.
  await plus()
  await expect.poll(guest).toBe(null)
  await page.keyboard.press('Escape')
  await expect.poll(guest).toBe(site + '/first')
  // The app hears that somebody is at the page, with the pointer or the keyboard.
  const touches = () => page.evaluate(() => window.touches)
  await page.evaluate(() => {
    window.touches = 0
    document.addEventListener('aibo:touched', () => window.touches++)
  })
  await host.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0].contentView.children[0]
    webContents.sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: -40 })
  })
  await expect.poll(touches).toBe(1)
  await page.waitForTimeout(250)
  // The page has the keyboard, and Ctrl+L still leads to the address.
  await host.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0].contentView.children[0]
    webContents.focus()
    for (const type of ['keyDown', 'keyUp'])
      webContents.sendInputEvent({ type, keyCode: 'L', modifiers: ['control'] })
  })
  await expect(address()).toBeFocused()
  assert.equal(await touches(), 2)
  await page.keyboard.press('Escape')
  // A link meant for a new tab becomes a tab, not a window.
  await inGuest('document.querySelector("a").click()')
  await expect(tab('둘째 쪽')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(guest).toBe(site + '/next')
  // Playwright lists page views too, so count real windows.
  assert.equal(await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  // The room's own server is never a page.
  for (const port of [4310, 4317]) {
    await address().fill('http://127.0.0.1:' + port + '/')
    await address().press('Enter')
    await expect(address()).toHaveAttribute('aria-invalid', 'true')
  }
  assert.equal(
    await inGuest("fetch('http://127.0.0.1:4317/health').then(() => 'open', () => 'closed')"),
    'closed'
  )
  await address().fill(site + '/inside')
  await address().press('Enter')
  await button('다시 시도').first().waitFor()
  await address().fill(site + '/next')
  await address().press('Enter')
  await expect.poll(guest).toBe(site + '/next')
  // An unsent address survives other tabs, closing and Undo.
  await address().fill('쓰다 만 주소')
  await tab('보드').click()
  await expect.poll(guest).toBe(null)
  await tab('둘째 쪽').click()
  await expect(address()).toHaveValue('쓰다 만 주소')
  await address().press('Control+w')
  await expect(tab('둘째 쪽')).toHaveCount(0)
  await button('실행 취소', page.locator('.d-toast')).click()
  await expect(address()).toHaveValue('쓰다 만 주소')
  await address().fill(site + '/retry')
  await address().press('Enter')
  await button('다시 시도').first().waitFor()
  down = false
  await button('다시 시도').first().click()
  await expect.poll(guest).toBe(site + '/retry')
  t.diagnostic(
    'Web · address from the plus menu, link to a new tab, closed Core ports, draft, Undo and retry'
  )

  await plus()
  await button('터미널', menu()).click()
  const term = () => page.locator('.d-local-terminal:visible')
  const rows = () => term().locator('.xterm-rows')
  const ready = async () => {
    await expect(rows()).toBeVisible()
    await expect(term().getByLabel('터미널 입력')).toBeFocused()
  }
  await ready()
  await page.keyboard.type('echo $((45*')
  await page.getByTestId('nav-issues').click()
  await page.locator('.d-global').waitFor()
  await page.keyboard.press('Escape')
  await term().locator('.xterm-screen').click()
  await ready()
  await page.keyboard.type('83)); pwd')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('3735')
  await expect(rows()).toContainText(process.env.HOME + '/Aibo/')
  // Korean is put together letter by letter. Enter right after it sends it once.
  await page.keyboard.type('echo in ')
  const keys = await page.context().newCDPSession(page)
  for (const letter of ['ㅎ하한', 'ㄱ그글']) {
    for (const text of letter) {
      await keys.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    await keys.send('Input.insertText', { text: letter.at(-1) })
  }
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText(/echo in 한\s*글\s*in 한\s*글/)
  await page.keyboard.type('sleep 20 && echo $((8*103))')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+c')
  await page.keyboard.type('seq 1090 1160; echo $((7*93))')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('651')
  await expect(rows()).not.toContainText('824')
  await page.keyboard.press('Shift+PageUp')
  await expect(rows()).not.toContainText('651')
  await page.keyboard.press('Shift+PageDown')
  await expect(rows()).toContainText('651')
  // What is said to Aibo must never land in the shell.
  const talk = page.getByLabel('아이보에게 질문', { exact: true })
  await talk.click()
  await tab('보드').click()
  await talk.click()
  await page.keyboard.type('안녕')
  await expect(talk).toHaveValue('안녕')
  await talk.fill('')
  await tab('터미널').click()
  await term().locator('.xterm-screen').click()
  await ready()
  await page.keyboard.type('exit 9')
  await page.keyboard.press('Enter')
  await button('다시 열기', term()).click()
  await ready()
  await page.keyboard.type('echo $((13*47))')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('611')
  t.diagnostic('Real PTY · unfinished input through a global view, readable folder, exit and restart')

  // The same shell opens in another window, where it was left. This one can take it back.
  const [second] = await Promise.all([host.waitForEvent('window'), page.keyboard.press('Control+n')])
  second.setDefaultTimeout(8000)
  await second.locator('.d-network.online').waitFor()
  await second.getByTestId('project-tab-bar').getByRole('tab', { name: '터미널', exact: true }).click()
  await expect(second.locator('.d-local-terminal:visible .xterm-rows')).toContainText('611')
  await expect(term()).toContainText('다른 곳에서 보고 있어요')
  await page.bringToFront()
  await button('여기서 보기', term()).click()
  await expect(second.locator('.d-local-terminal:visible')).toContainText('다른 곳에서 보고 있어요')
  await ready()
  await page.keyboard.type('echo $((7*11*13))')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('1001')
  await second.close()
  await page.bringToFront()

  // A cold start brings the tabs, the page and its sign-in back.
  await Promise.all([saved(), tab('첫 쪽').click()])
  await host.close()
  ;({ host, page } = await start())
  await expect(tab('첫 쪽')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(guest).toBe(site + '/first')
  await expect.poll(() => inGuest('document.querySelector("p").textContent')).toContain('signed=yes')
  await tab('터미널').click()
  await expect(rows()).toBeVisible()
  // Whoever signs out leaves no shell behind.
  await host.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.session.cookies.remove(
      'http://127.0.0.1:4317',
      'aibo_session'
    )
  )
  await expect(button('다시 열기', term())).toBeVisible()
  t.diagnostic('Restart · the same tabs, the site still signed in, a new shell when the tab is opened')
}

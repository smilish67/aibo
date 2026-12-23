// Linux: run node test/local-windows.mjs in apps/desktop/native after the desktop Vite build.
// Parts of the app on the canvas while they run: a page, a session and a file.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-windows')
else
  test('local desktop · a page, a terminal and a file live on the canvas', { timeout: 110000 }, journey)

async function journey(t) {
  alone()
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const bundle = await stage()
  let { host, page } = await open(bundle)
  t.after(() => host.close().catch(() => {}))
  const colours = { '/': 'rgb(200, 0, 0)', '/next?day=2': 'rgb(0, 120, 0)' }
  const loads = []
  const server = createServer((req, res) => {
    if (req.url === '/favicon.ico') return res.writeHead(404).end()
    loads.push(req.url)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' })
    res.end(
      `<title>${req.url === '/' ? '첫 쪽' : '둘째 쪽'}</title>
      <style>body{margin:0;background:${colours[req.url] ?? 'gray'}}a{position:absolute;left:400px;top:200px;width:200px;height:80px;background:white}</style>
      <a href="/next?day=2">다음</a>`
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const site = 'http://127.0.0.1:' + server.address().port

  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
  const tab = (name) => page.getByTestId('project-tab-bar').getByRole('tab', { name, exact: true })
  const card = (kind) => page.locator(`article[data-window=${kind}]`)
  const inside = (kind) => page.locator('.cw').filter({ has: page.locator(kind) })
  const plus = () => page.getByTitle('새 탭', { exact: true }).click()
  /** The colour in the middle of the picture on the card. */
  const colour = () =>
    page.locator('.cw canvas.d-web-picture').evaluate((from) => {
      const to = new OffscreenCanvas(1, 1).getContext('2d')
      to.drawImage(from, from.width / 2, from.height * 0.8, 1, 1, 0, 0, 1, 1)
      const [r, g, b] = to.getImageData(0, 0, 1, 1).data
      return r > 150 && g < 60 ? 'red' : g > 80 && r < 60 ? 'green' : [r, g, b].join()
    })
  /** The page that lies over the window of the app, if one does. */
  const front = () =>
    host.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.find((v) => v.getVisible())
      return view && { ...view.getBounds(), url: view.webContents.getURL() }
    })
  const input = (...events) =>
    host.evaluate(({ BrowserWindow }, events) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children.find((v) => v.getVisible())
      for (const event of events) view.webContents.sendInputEvent(event)
    }, events)

  await plus()
  await page.keyboard.type(site + '/')
  await page.keyboard.press('Enter')
  await expect(tab('첫 쪽')).toBeVisible()
  await button('캔버스에 꺼내기').click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await expect(card('page')).toContainText('첫 쪽')
  await expect.poll(colour).toBe('red')
  assert.equal(await front(), undefined, 'the page itself is out of sight')
  assert.deepEqual(loads, ['/'], 'it is the same page as in its tab, not another one')

  // A click goes in: the page lies over its card at the size of the card.
  await card('page').locator('.glass').click()
  await expect.poll(front).toBeTruthy()
  const view = await front()
  const box = await inside('canvas').boundingBox()
  // Whole pixels, and never over the edge of the card: up to one less on each side.
  assert.ok(Math.abs(view.x - box.x) <= 1 && Math.abs(view.width - box.width) < 2)
  const { width } = await page.locator('.cw canvas').evaluate((c) => ({ width: c.width }))
  const at = { x: Math.round((500 * box.width) / width), y: Math.round((240 * box.width) / width) }
  await input(
    { type: 'mouseDown', ...at, button: 'left', clickCount: 1 },
    { type: 'mouseUp', ...at, button: 'left', clickCount: 1 }
  )
  await expect.poll(async () => (await front())?.url).toBe(site + '/next?day=2')
  await expect(card('page')).toContainText('둘째 쪽')
  await input({ type: 'keyDown', keyCode: 'Escape', modifiers: ['shift'] })
  await expect.poll(front).toBe(undefined)
  await expect.poll(colour).toBe('green')
  await expect(tab('둘째 쪽')).toBeVisible()
  t.diagnostic('Page · runs once for tab and canvas, follows its links, in with a click, out again')

  await plus()
  await button('터미널', page.getByRole('dialog', { name: '새 탭' })).click()
  const shown = (part) => part.locator('.xterm-rows')
  const pane = page.locator('.d-desk .d-surface:not([hidden]) > .d-local-terminal')
  await expect(pane.getByLabel('터미널 입력')).toBeFocused()
  await page.keyboard.type('a=6; echo tab-$((a*7))\n')
  await expect(shown(pane)).toContainText('tab-42')
  // Carried over the panes, the tab shows the canvas and where it will lie.
  const outline = page.locator('.cw-carry i')
  const carry = async (name) => {
    const from = await tab(name).boundingBox()
    await page.mouse.move(from.x + 20, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(700, 300, { steps: 6 })
    await page.mouse.move(720, 420, { steps: 4 })
  }
  await carry('터미널')
  await expect(outline).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(outline).toHaveCount(0)
  await page.mouse.up()
  await expect(pane).toBeVisible()
  await expect(card('session')).toHaveCount(0)
  await carry('터미널')
  await expect(outline).toBeVisible()
  await page.mouse.up()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  const inCard = inside('.d-local-terminal')
  await expect(shown(inCard)).toContainText('tab-42')
  const lies = await card('session').boundingBox()
  assert.ok(
    Math.abs(lies.x + lies.width / 2 - 720) < 3 && Math.abs(lies.y - 404) < 3,
    'under the pointer'
  )
  // Nobody types into it by accident.
  await page.keyboard.type('x')
  await card('session').locator('.glass').click()
  await expect(inCard.getByLabel('터미널 입력')).toBeFocused()
  await page.keyboard.type('echo card-$((a*8))\n')
  await expect(shown(inCard)).toContainText('card-48')
  await expect(shown(inCard)).not.toContainText('x')
  // Zooming leaves the program its rows and columns.
  await page.keyboard.type('stty size\n')
  const size = async () => {
    const lines = (await shown(inCard).innerText()).split('\n').map((line) => line.trim())
    return lines.findLast((line) => /^\d+ \d+$/.test(line))
  }
  await expect.poll(size).toBeTruthy()
  const before = await size()
  await page.keyboard.press('Shift+Escape')
  await expect(card('session')).not.toHaveAttribute('data-entered')
  await button('작게').click()
  await button('작게').click()
  await page.waitForTimeout(400)
  await card('session').locator('.glass').click()
  await expect(inCard.getByLabel('터미널 입력')).toBeFocused()
  await page.keyboard.type('clear; echo now; stty size\n')
  await expect(shown(inCard)).toContainText(/^now/)
  await expect.poll(size).toBe(before)
  await button('원래 크기').click()
  // Back in its tab the session goes on there, and then here again.
  await tab('터미널').click()
  await expect(shown(pane)).toContainText(before)
  await expect(pane.getByLabel('터미널 입력')).toBeFocused()
  await page.keyboard.type('echo back-$((a*9))\n')
  await expect(shown(pane)).toContainText('back-54')
  await tab('보드').click()
  await expect(shown(inCard)).toContainText('back-54')
  await expect(page.getByText('다른 곳에서 보고 있어요').filter({ visible: true })).toHaveCount(0)
  t.diagnostic('Session · dragged out of its tab, typed into, one process wherever it is shown')

  const folder = join(process.env.HOME, 'Aibo', '내 작업')
  await mkdir(join(folder, 'src'), { recursive: true })
  await writeFile(join(folder, 'src/price.ts'), 'export const price = 1\n')
  await page
    .getByLabel('아이보에게 질문', { exact: true })
    .fill(JSON.stringify([['put_on_canvas', { file: 'src/price.ts' }]]))
  await page.keyboard.press('Enter')
  await expect(inside('.sf')).toContainText('price = 1')
  await writeFile(join(folder, 'src/price.ts'), 'export const price = 25000\n')
  await expect(inside('.sf')).toContainText('price = 25000')
  t.diagnostic('File · put there by Aibo, follows the changes on disk')

  // The corner makes a window larger, and it stays that way.
  await card('file').scrollIntoViewIfNeeded()
  await card('file').hover()
  const now = await card('file').boundingBox()
  await page.mouse.move(now.x + now.width - 8, now.y + now.height - 8)
  await page.mouse.down()
  await page.mouse.move(now.x + now.width - 68, now.y + now.height - 98, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await card('file').boundingBox()).width).toBe(now.width - 60)
  await page.waitForTimeout(4200)

  await host.close()
  loads.length = 0
  ;({ host, page } = await open(bundle))
  await expect(card('file')).toHaveCount(1)
  assert.equal((await card('file').boundingBox()).width, now.width - 60)
  await button('모두 보기').click()
  await expect(inside('.sf')).toContainText('price = 25000')
  await expect.poll(colour).toBe('green')
  assert.deepEqual(loads, ['/next?day=2'])
  // Looking at the canvas starts no program.
  await expect(shown(page.locator('.cw'))).toHaveCount(0)
  await button('다시 열기', page.locator('.cw')).click()
  await expect(shown(page.locator('.cw'))).toContainText('$')
  await card('session').getByRole('button', { name: '캔버스에서 치우기' }).click()
  await expect(card('session')).toHaveCount(0)
  await expect(page.locator('.d-toast')).toContainText('캔버스에서 치웠어요')
  await button('실행 취소', page.locator('.d-toast')).click()
  await expect(shown(page.locator('.cw'))).toContainText('$')
  t.diagnostic('Restart · each window where and as large as it was, the page where it went')
}

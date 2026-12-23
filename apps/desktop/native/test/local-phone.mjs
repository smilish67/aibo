// Linux: run node test/local-phone.mjs in apps/desktop/native after the Vite builds.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

const { WebSocket } = createRequire(resolve('../../core/package.json'))('ws')
const name = 'pc.tail1234.ts.net'
const login = 'someone@example.com'

if (!isolated) await isolate('local-phone')
else
  test(
    'local desktop · a phone takes a session over, and the PC goes on without a window',
    { timeout: 90000 },
    journey
  )

/** The program that a person installs for their private network. */
async function tailscale() {
  const bin = join(process.env.HOME, '.local', 'bin')
  const file = join(bin, 'serve.json')
  await mkdir(bin, { recursive: true })
  await writeFile(file, JSON.stringify({ host: name, login, serve: { TCP: {}, Web: {} } }))
  const cli = await readFile(resolve('../../core/test/stand-in-tailscale.cjs'), 'utf8')
  await writeFile(join(bin, 'tailscale'), '#!' + process.execPath + '\n' + cli, { mode: 0o755 })
  const served = async () => Object.values(JSON.parse(await readFile(file, 'utf8')).serve.Web)
  return {
    PATH: bin + ':' + process.env.PATH,
    served,
    door: async () => Number(new URL((await served())[0].Handlers['/'].Proxy).port)
  }
}
/** What reaches the PC when a phone of that person asks for something. */
function phone(port) {
  const headers = {
    host: name,
    origin: 'https://' + name,
    'tailscale-user-login': login,
    'x-forwarded-for': '100.64.0.9',
    'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X)'
  }
  return {
    async ask(path, body) {
      const method = body ? 'POST' : 'GET'
      const more = body ? { 'content-type': 'application/json' } : {}
      const req = request({ port, host: '127.0.0.1', path, method, headers: { ...headers, ...more } })
      req.end(body && JSON.stringify(body))
      const [res] = await once(req, 'response')
      const [cookie] = res.headers['set-cookie'] ?? []
      if (cookie) headers.cookie = cookie.split(';')[0]
      const text = (await res.setEncoding('utf8').toArray()).join('')
      assert.ok(res.statusCode < 300, path + ' ' + res.statusCode + ' ' + text)
      return text && JSON.parse(text)
    },
    async watch(path) {
      const line = new WebSocket('ws://127.0.0.1:' + port + path, { headers })
      let seen = ''
      line.on('message', (raw) => {
        const { type, data = '' } = JSON.parse(raw)
        seen += data
        if (type === 'data') line.send(JSON.stringify({ ack: data.length }))
      })
      await once(line, 'open')
      return {
        type: (data) => line.send(JSON.stringify({ write: data })),
        seen: () => seen,
        async leave() {
          line.close()
          await once(line, 'close')
        }
      }
    }
  }
}

async function journey(t) {
  alone()
  const bundle = await stage()
  await install('claude', 'test/stand-in-agent.cjs')
  const net = await tailscale()
  let { host, page } = await open(bundle, { PATH: net.PATH })
  t.after(() => host.close().catch(() => {}))
  const button = (label, parent = page) => parent.getByRole('button', { name: label, exact: true })
  const tab = (label) =>
    page.getByTestId('project-tab-bar').getByRole('tab', { name: label, exact: true })
  const term = () => page.locator('.d-local-terminal:visible')
  const rows = () => term().locator('.xterm-rows')
  const plus = async (label) => {
    await page.getByTitle('새 탭', { exact: true }).click()
    await button(label, page.getByRole('dialog', { name: '새 탭' })).click()
  }
  const windows = () => host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

  // Off until its person wants it. Then a code lets the phone in.
  assert.deepEqual(await net.served(), [])
  await button('휴대폰에서 쓰기').click()
  await button('켜기').click()
  const code = page.getByRole('img', { name: '연결 QR 코드' })
  await expect(code).toBeVisible()
  await expect(page.getByText(name)).toBeVisible()
  const { url } = await page.evaluate(async () => {
    const headers = { 'content-type': 'application/json' }
    return (await fetch('/api/phone/key', { method: 'POST', headers, body: '{}' })).json()
  })
  const hand = phone(await net.door())
  await hand.ask('/api/phone/pair', { key: new URL(url).searchParams.get('k') })
  await expect(page.getByRole('list', { name: '연결된 휴대폰' })).toContainText('iPhone')
  await page.keyboard.press('Escape')
  const [{ id }] = await hand.ask('/api/workspaces')
  const root = '/api/workspaces/' + id + '/sessions'
  t.diagnostic('Phone · turned on by a click, shared by Tailscale, let in by the code')

  // A shell of the PC in the hand. The PC says where it went, and has it back afterwards.
  await plus('터미널')
  await expect(term().getByLabel('터미널 입력')).toBeFocused()
  await page.keyboard.type('echo $((13*47))')
  await page.keyboard.press('Enter')
  await expect(rows()).toContainText('611')
  const [shell] = await hand.ask(root + '?shells=1')
  const look = () => hand.watch(root + '/' + shell.id + '/live?cols=48&rows=30')
  let view = await look()
  await expect.poll(view.seen).toContain('611')
  await expect(term()).toContainText('휴대폰에서 보고 있어요')
  view.type('echo $((7*11*13))\r')
  await expect.poll(view.seen).toContain('1001')
  await view.leave()
  await expect(term()).not.toContainText('휴대폰에서 보고 있어요')
  await expect(rows()).toContainText('1001')
  t.diagnostic('Terminal · taken over, typed into and given back without a click')

  // The list says which session a phone is looking at.
  await plus('Claude Code')
  await expect(rows()).toContainText('이 폴더를 믿나요?')
  const agent = (await hand.ask(root)).find((s) => s.agent === 'claude')
  const other = await hand.watch(root + '/' + agent.id + '/live?cols=48&rows=30')
  const row = page.getByTestId('session').filter({ hasText: 'Claude Code' })
  await expect(row.getByRole('img', { name: '휴대폰에서 보는 중' })).toBeVisible()
  if (process.env.AIBO_SHOTS) await page.screenshot({ path: join(process.env.AIBO_SHOTS, 'lent.png') })
  await other.leave()
  await expect(row.getByRole('img', { name: '휴대폰에서 보는 중' })).toHaveCount(0)
  await hand.ask(root + '/' + agent.id + '/end', {})
  await expect(row).toHaveCount(0)
  await tab('터미널').click()

  // The window is closed. The phone still has everything, and nothing was started anew.
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await expect.poll(windows).toBe(0)
  view = await look()
  await expect.poll(view.seen).toContain('1001')
  view.type('echo $((17*19))\r')
  await expect.poll(view.seen).toContain('323')
  await view.leave()
  const [again] = await Promise.all([
    host.waitForEvent('window'),
    host.evaluate(({ app }) => void app.emit('second-instance'))
  ])
  page = again
  page.setDefaultTimeout(8000)
  await page.locator('.d-network.online').waitFor()
  await expect(tab('터미널')).toHaveAttribute('aria-selected', 'true')
  await expect(rows()).toContainText('323')
  t.diagnostic('Closed window · the shell went on, and the next window shows it as the phone left it')

  // Without the phone a closed window ends the app, and the address is given back.
  await button('휴대폰에서 쓰기').click()
  await button('휴대폰 연결 끄기').click()
  await expect(button('켜기')).toBeVisible()
  await expect.poll(net.served).toEqual([])
  await page.keyboard.press('Escape')
  await Promise.all([
    host.waitForEvent('close'),
    host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {})
  ])
  t.diagnostic('Off · no address, and the app ends with its window')
}

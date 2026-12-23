// Test the extracted payload on a build host without running the Windows GUI.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { connect } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { workspaceJourney } from './workspace.mjs'

test(
  'local archive isolates, saves and reopens a project, document, channel and restored issue',
  { timeout: 150000 },
  async (t) => {
    const dir = resolve(process.argv[2], 'resources/app')
    const profile = mkdtempSync(join(tmpdir(), 'aibo-local-'))
    t.after(() => rmSync(profile, { recursive: true, force: true }))
    writeFileSync(join(profile, 'language'), 'ko\n')
    const host = '127.0.0.1'
    // Adapt only Electron's parentPort to the test runner's Node IPC channel.
    async function launch(port = 0, data = profile) {
      const child = spawn(
        process.execPath,
        [
          '-e',
          `
      process.parentPort = {
        once: (type, cb) => process.once(type, data => cb({data})),
        postMessage: message => process.send(message)
      }
      require('./core.cjs')
    `
        ],
        {
          cwd: dir,
          env: {
            HOST: host,
            PORT: String(port),
            DATABASE_URL: 'sqlite:' + join(data, 'aibo.sqlite'),
            DATA_ROOT: data
          },
          stdio: ['ignore', 'ignore', 'ignore', 'ipc']
        }
      )
      t.after(() => {
        if (child.exitCode === null) child.kill()
      })
      const exit = once(child, 'exit')
      const ready = await Promise.race([once(child, 'message'), exit.then(() => null)])
      if (!ready) {
        assert.deepEqual(await exit, [7, null])
        return null
      }
      return {
        ...ready[0],
        async signIn() {
          // The channel also carries what Core has to say about terminals.
          const reply = new Promise((resolve) =>
            child.on('message', (message) => message.id === 1 && resolve(message))
          )
          child.send({ id: 1, proof: ready[0].proof, action: 'create' })
          return reply
        },
        async close() {
          child.send('close')
          assert.deepEqual(await exit, [0, null])
        }
      }
    }

    const first = await launch()
    assert(first)
    const origin = 'http://' + host + ':' + first.port
    const header = ({ key }) => ({ 'X-Aibo-Local': key })
    assert.equal((await fetch(origin)).status, 403)
    assert.equal((await fetch(origin + '/api/auth/me')).status, 403)
    const response = await fetch(origin, { headers: header(first) })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-security-policy'), /frame-src 'self';/)
    assert.match(await response.text(), /<html lang="ko" data-aibo-edition="local">/)
    assert.equal(await launch(first.port, join(profile, 'other')), null)
    assert.equal((await fetch(origin + '/health', { headers: header(first) })).status, 200)

    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
    t.after(() => browser.close())
    const context = await browser.newContext({
      extraHTTPHeaders: header(first),
      serviceWorkers: 'block',
      viewport: { width: 600, height: 400 }
    })
    await context.route(
      (url) => url.origin !== origin,
      (route) => route.abort()
    )
    await context.routeWebSocket(
      (url) => url.origin !== origin.replace('http:', 'ws:'),
      (socket) => socket.close()
    )
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    // The desktop shell opens the owner's session over the private channel.
    const { token } = await first.signIn()
    await context.addCookies([
      { name: 'aibo_session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' }
    ])
    await page.goto(origin)
    await page.locator('.d-network.online').waitFor()
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    await page.getByLabel('프로젝트 이름', { exact: true }).fill('기록실')
    await page.getByText('고급 옵션', { exact: true }).click()
    await page.getByLabel('이슈 키', { exact: true }).fill('DOC')
    await page.keyboard.press('Enter')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    await page.getByTitle('새 탭', { exact: true }).click()
    const tabs = page.getByRole('dialog', { name: '새 탭' })
    await tabs.getByRole('button', { name: '웹 브라우저', exact: true }).waitFor()
    await tabs.getByRole('button', { name: '터미널', exact: true }).waitFor()
    assert.equal(await tabs.getByText(/파일 \/ 미디어|자료 추가|원격 VM/).count(), 0)
    await page.keyboard.press('Escape')
    await tabs.waitFor({ state: 'hidden' })
    await page.getByTestId('nav-issues').click()
    await page.locator('.d-global').waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('project-tab-bar').waitFor()
    const checkReopen = await workspaceJourney(page)
    // The last conversation includes the original issue message. A link
    // remains usable when a client has explicitly refused clipboard access.
    await page.getByTitle('채널', { exact: true }).click()
    const msg = page.getByLabel('메시지', { exact: true }).filter({ visible: true })
    const address = 'https://example.invalid/proof?word=1#next'
    await msg.fill('[원문](' + address + ')')
    await msg.press('Enter')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
    })
    const copy = page.getByRole('button', { name: '주소 복사 · example.invalid' })
    await copy.click()
    const picked = page.getByLabel('외부 주소 직접 복사')
    assert.equal(await picked.inputValue(), address)
    assert.equal(await picked.evaluate((el) => el.selectionEnd - el.selectionStart), address.length)
    await picked.press('Escape')
    await picked.waitFor({ state: 'hidden' })
    assert.equal(await copy.evaluate((el) => el === document.activeElement), true)
    assert.equal(context.pages().length, 1)
    // A half-open request must not strand the service on the review port.
    const partial = connect({ host, port: first.port })
    t.after(() => partial.destroy())
    await once(partial, 'connect')
    partial.write('GET /health HTTP/1.1\r\n')
    await page.close()
    const start = performance.now()
    await first.close()
    assert.ok(performance.now() - start < 5000, 'Core must stop before the host kill timeout')

    const next = await launch(first.port)
    assert(next)
    assert.equal((await fetch(origin, { headers: header(first) })).status, 403)
    await context.setExtraHTTPHeaders(header(next))
    const reopened = await context.newPage()
    await reopened.goto(origin)
    await reopened.locator('.d-network.online').waitFor({ timeout: 8000 })
    await reopened.getByTitle('기록실', { exact: true }).waitFor({ timeout: 8000 })
    await checkReopen(reopened)
    await reopened.close()
    await next.close()
  }
)

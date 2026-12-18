// Run the exact extracted application, including Electron's utility process,
// inside a disposable network namespace. Only the runtime binary is Linux.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { networkInterfaces } from 'node:os'
import electron from 'electron'
import { _electron } from 'playwright'
import { workspaceJourney } from './workspace.mjs'

const origin = 'http://127.0.0.1:4317'
const bundle = resolve('out/unpacked/resources/app')
const local = async () => fetch(origin + '/health', { signal: AbortSignal.timeout(2500) })

test(
  'local ZIP · utility process, downloads, two windows, shutdown and recovery',
  {
    timeout: 150000
  },
  async (t) => {
    assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
    assert.match(process.env.HOME, /^\/tmp\/aibo-native\.[a-zA-Z0-9]+$/)
    assert.equal(JSON.parse(await readFile(join(bundle, 'package.json'), 'utf8')).aiboLocal, true)
    const launch = async () => {
      const host = await _electron.launch({
        executablePath: electron,
        args: ['--ozone-platform=x11', bundle],
        chromiumSandbox: true,
        timeout: 20000
      })
      const proc = host.process()
      t.after(async () => {
        if (proc.exitCode === null && proc.signalCode === null) await host.close()
      })
      const page = await host.firstWindow({ timeout: 15000 })
      page.setDefaultTimeout(13000)
      assert.equal(
        await host.evaluate(({ app }) => app.getPath('userData')),
        join(process.env.HOME, '.config', 'AiboLocalReview')
      )
      assert.equal((await local()).status, 403)
      const closeLast = async () => {
        const exit = once(proc, 'exit', { signal: AbortSignal.timeout(10000) })
        await (await host.browserWindow(page)).evaluate((win) => win.close())
        assert.deepEqual(await exit, [0, null])
        await assert.rejects(local, (error) => error.cause?.code === 'ECONNREFUSED')
      }
      return { host, page, closeLast }
    }

    const { host, page, closeLast } = await launch()
    await page.getByRole('button', { name: /처음이신가요/ }).click()
    await page.locator('input[name=name]').fill('로컬 검수자')
    await page.locator('input[name=email]').fill(randomUUID() + '@example.invalid')
    await page.locator('input[name=password]').fill(randomUUID())
    await page.keyboard.press('Enter')
    await page.locator('.d-network.online').filter({ hasText: '로컬 검토판' }).waitFor()
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
    await field('프로젝트 이름').fill('기록실')
    await field('이슈 키').fill('DOC')
    await page.keyboard.press('Enter')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    const checkReopen = await workspaceJourney(page)
    t.diagnostic('Document, canvas, channel and linked issue restored from trash with comment')

    await page.getByTestId('nav-issues').click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('새 이슈').click()
    await field('제목').fill('검토 파일')
    await button('이슈 생성').click()
    const [second] = await Promise.all([
      host.waitForEvent('window', { timeout: 9000 }),
      page.locator('.pl-toast').getByRole('link', { name: '열기' }).click()
    ])
    await second.getByRole('heading', { name: '검토 파일' }).waitFor()
    assert(await second.evaluate(() => !window.require && !window.process && !window.opener))
    await second.close()
    assert.equal((await local()).status, 403)
    await page.bringToFront()

    const address = 'https://example.invalid/notes?view=2#chapter'
    await button('연결 추가').click()
    await field('외부 링크').fill(address)
    await button('추가').click()
    await button('주소 복사 · example.invalid').click()
    await button('복사됨 · example.invalid').waitFor()
    assert.equal(await host.evaluate(({ clipboard }) => clipboard.readText()), address)
    assert.equal(host.windows().length, 1)
    t.diagnostic('External addresses copy to the private display clipboard without opening a window')

    const bytes = Buffer.from('작업공간의 파일 원본')
    await field('파일 첨부').setInputFiles({ name: '원고.txt', mimeType: 'text/plain', buffer: bytes })
    const item = page.getByRole('link', { name: '원고.txt', exact: true })
    await item.waitFor()
    const output = join(process.env.HOME, 'download.txt')
    await host.evaluate(({ session }, path) => {
      globalThis.saved = new Promise((resolve) => {
        session.defaultSession.once('will-download', (_event, download) => {
          download.setSavePath(path)
          const name = download.getFilename()
          download.once('done', (_event, state) => resolve({ name, state }))
        })
      })
    }, output)
    await item.click()
    const result = await host.evaluate(() =>
      Promise.race([globalThis.saved, new Promise((resolve) => setTimeout(() => resolve(null), 10000))])
    )
    assert.deepEqual(result, { name: '원고.txt', state: 'completed' })
    assert.deepEqual(await readFile(output), bytes)
    assert.equal(host.windows().length, 1)
    t.diagnostic('One sandboxed issue window and original bytes saved by Electron')
    await closeLast()
    const again = await launch()
    await again.page.locator('.d-network.online').waitFor()
    await checkReopen(again.page)
    await again.closeLast()
    t.diagnostic('Two last-window exits released 4317 and a cold relaunch reopened the same workspace')
  }
)

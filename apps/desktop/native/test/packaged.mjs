// Run the exact extracted application, including Electron's utility process,
// inside a disposable network namespace. Only the runtime binary is Linux.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { readFile, cp, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { expect } from 'playwright/test'
import { join, resolve } from 'node:path'
import { networkInterfaces } from 'node:os'
import electron from 'electron'
import { _electron } from 'playwright'
import { workspaceJourney } from './workspace.mjs'

const origin = 'http://127.0.0.1:4317'
const source = resolve('out/unpacked/resources/app')
const local = async () => fetch(origin + '/health', { signal: AbortSignal.timeout(2500) })

test(
  'local ZIP · utility process, downloads, two windows, shutdown and recovery',
  {
    timeout: 150000
  },
  async (t) => {
    assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
    assert.match(process.env.HOME, /^\/tmp\/aibo-native\.[a-zA-Z0-9]+$/)
    // Substitute the host PTY binary alongside the Linux Electron runtime.
    // The Windows archive is kept untouched and is also checked on Windows.
    // Suppress first-run prompts only in the disposable home.
    await writeFile(join(process.env.HOME, '.zshrc'), '')
    const bundle = join(process.env.HOME, 'test-app')
    await cp(source, bundle, { recursive: true })
    const native = join(bundle, 'node_modules/node-pty/build/Release')
    await mkdir(native, { recursive: true })
    await cp(resolve('node_modules/node-pty/build/Release/pty.node'), join(native, 'pty.node'))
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
    await page.locator('.d-network.online').filter({ hasText: '이 PC' }).waitFor()
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
    await field('프로젝트 이름').fill('기록실')
    await page.getByText('고급 옵션', { exact: true }).click()
    await field('이슈 키').fill('DOC')
    await page.keyboard.press('Enter')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    await nativeJourney(t, page, host)
    await localModelJourney(t, page, host)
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

async function nativeJourney(t, page, host) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const plus = () => page.getByTitle('새 탭', { exact: true }).click()
  const settings = page.getByRole('dialog', { name: '아이보 설정' })
  await page.keyboard.press('Control+,')
  await settings.getByRole('button', { name: '캐릭터 표시' }).click()
  const range = settings.getByRole('slider')
  await range.fill('410')
  await settings.getByRole('button', { name: '저장', exact: true }).click()
  await settings.waitFor({ state: 'detached' })
  await expect(page.locator('.d-assistant')).toHaveCSS('--pc-portrait', '410px')
  await plus()
  const newTab = page.getByRole('dialog', { name: '새 탭' })
  assert.equal(await newTab.getByText(/보드에서 자료 추가|파일 \/ 미디어/).count(), 0)
  const cwd = await newTab.locator('.pc-location small').textContent()
  assert.ok(cwd.startsWith(process.env.HOME + '/') && cwd.endsWith('/main'))
  await button('터미널').click()
  const term = page.locator('.d-local-terminal:visible')
  const screen = term.locator('.xterm-rows')
  await expect(screen).toBeVisible()
  await expect(term.locator('.d-local-terminal-status')).toHaveCount(0)
  const enter = async (text) => {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  await enter('pwd > workspace.txt; export AIBO_TEST_VALUE=317; echo $((317 * 7))')
  await expect(screen).toContainText('2219')
  await expect
    .poll(async () => readFile(join(cwd, 'workspace.txt'), 'utf8').catch(() => ''))
    .toEqual(cwd + '\n')
  const site = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' })
    res.end('<!doctype html><title>Local fixture</title><p>연구 자료</p>')
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  t.after(() => {
    site.closeAllConnections()
    site.close()
  })
  await plus()
  await button('웹 브라우저').click()
  await field('웹 주소').fill('http://127.0.0.1:' + site.address().port + '/')
  await field('웹 주소').press('Enter')
  const guest = () =>
    host.evaluate(({ BrowserWindow }) => {
      const child = BrowserWindow.getAllWindows()[0].contentView.children[0]
      return child?.webContents.getTitle() ?? null
    })
  await expect.poll(guest).toEqual('Local fixture')
  await plus()
  await expect.poll(guest).toEqual(null)
  await page.keyboard.press('Escape')
  await expect.poll(guest).toEqual('Local fixture')
  await tab('터미널').click()
  await expect.poll(guest).toEqual(null)
  await enter('echo $((AIBO_TEST_VALUE*9))')
  await expect(screen).toContainText('2853')
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('자료')
  await page.getByRole('dialog').getByRole('button', { name: '추가', exact: true }).click()
  await expect(tab('터미널')).toHaveCount(0)
  await plus()
  const folder = await newTab.locator('.pc-location small').textContent()
  assert.notEqual(folder, cwd)
  await button('터미널').click()
  await expect(screen).toBeVisible()
  await expect(term.locator('.d-local-terminal-status')).toHaveCount(0)
  await enter('pwd > workspace.txt; echo $((AIBO_TEST_VALUE+930))')
  await expect(screen).toContainText('930')
  await expect
    .poll(async () => readFile(join(folder, 'workspace.txt'), 'utf8').catch(() => ''))
    .toBe(folder + '\n')
  await button('기본 작업공간').click()
  await expect(screen).toContainText('2853')
  await page.reload()
  await expect(term.getByRole('button', { name: '실행', exact: true })).toBeVisible()
  await expect(term.locator('.xterm-rows')).toHaveCount(0)
  await expect(page.locator('.d-assistant')).toHaveCSS('--pc-portrait', '410px')
  await tab('보드').click()
  t.diagnostic(
    'Local settings and two PTYs use independent folders. Native web hides under modals. Reload does not relaunch the PTY.'
  )
}

async function localModelJourney(t, page, host) {
  // The native chooser is the only stub. The profile, signature, inspection,
  // registration, and saved settings use the packaged Core and native preload.
  const dir = join(process.env.HOME, 'model-source')
  await mkdir(dir)
  await writeFile(join(dir, 'model.moc3'), 'MOC3test')
  await writeFile(
    join(dir, 'face.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1kAAAAASUVORK5CYII=',
      'base64'
    )
  )
  await writeFile(
    join(dir, 'studio.model3.json'),
    JSON.stringify({
      Version: 3,
      FileReferences: { Moc: 'model.moc3', Textures: ['face.png'] }
    })
  )
  await host.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original
      return { canceled: false, filePaths: [folder] }
    }
  }, dir)
  await page.getByTestId('nav-studio').click()
  const studio = page.locator('.aibo-studio')
  await studio.getByRole('button', { name: 'Live2D 폴더 가져오기' }).click()
  await expect(studio.getByLabel('표시 이름', { exact: true })).toHaveValue(/.+/)
  await expect(studio.getByText(/모델을 가져왔습니다/)).toBeVisible()
  await expect(studio.getByRole('button', { name: '활성 캐릭터로 지정' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tab', { name: '보드', exact: true })).toBeVisible()
  t.diagnostic(
    'The signed native folder picker imported a user model without a hand-written manifest or automatic activation'
  )
}

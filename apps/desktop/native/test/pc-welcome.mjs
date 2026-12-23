// From native/, pass the extracted local Windows archive directory.
// On Windows run only inside an isolated, disposable QA VM. Linux substitutes
// the pinned Linux runtime on a private display.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { _electron } from 'playwright'
import { systemWithoutAgents } from '../../../../tests/no-agents.mjs'

const windows = process.platform === 'win32'
const archive = resolve(process.argv[2])
if (!windows && process.argv[3] !== '--isolated') {
  const home = await mkdtemp('/tmp/aibo-welcome.')
  try {
    execFileSync(
      'unshare',
      [
        '--map-current-user',
        '--net',
        '--keep-caps',
        'bash',
        '-ec',
        'ip link set lo up; exec xvfb-run -a -s "-screen 0 1280x900x24 -nolisten tcp" node test/pc-welcome.mjs "$1" --isolated',
        'bash',
        archive
      ],
      {
        stdio: 'inherit',
        env: { HOME: home, TMPDIR: home, PATH: await systemWithoutAgents(home), LANG: 'C.UTF-8' }
      }
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
} else
  test(
    'PC sign-in · opens without a form, keeps one owner between launches and recovers a lost session',
    { timeout: 120000 },
    journey
  )

async function journey(t) {
  if (!windows) {
    assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
    assert.match(process.env.HOME, /^\/tmp\/aibo-welcome\.[a-zA-Z0-9_]+$/)
  }
  const home = await mkdtemp(join(tmpdir(), 'pc-'))
  const root = join(home, 'runtime')
  const bundle = join(root, 'resources/app')
  const data = join(home, 'data')
  await mkdir(data)
  let host
  t.after(async () => {
    if (host?.process().exitCode === null) await host.close()
    await rm(home, { recursive: true, force: true, maxRetries: 4 })
  })
  if (windows) await cp(archive, root, { recursive: true })
  else await cp(join(archive, 'resources/app'), bundle, { recursive: true })
  const manifest = join(bundle, 'package.json')
  const pkg = JSON.parse(await readFile(manifest, 'utf8'))
  assert.ok(pkg.aiboLocal && pkg.main === 'main.cjs')
  // Redirect appData before the package computes its local profile. Never
  // modify the extracted package or rely on APPDATA overriding Windows paths.
  await writeFile(
    join(bundle, 'qa.cjs'),
    [
      "const { app } = require('electron')",
      "app.setPath('appData', " + JSON.stringify(data) + ')',
      // The first page is gone before a test could be sure to see it.
      'global.shown = []',
      "app.on('web-contents-created', (_event, wc) => {",
      "  wc.on('did-finish-load', () => shown.push(decodeURIComponent(wc.getURL())))",
      '})',
      "require('./main.cjs')"
    ].join('\n')
  )
  await writeFile(manifest, JSON.stringify({ ...pkg, main: 'qa.cjs' }))
  const executablePath = windows ? join(root, 'Aibo.exe') : (await import('electron')).default
  const launch = async () => {
    host = await _electron.launch({
      executablePath,
      chromiumSandbox: true,
      timeout: 20000,
      args: [
        '--disable-gpu',
        '--user-data-dir=' + join(home, 'chromium'),
        ...(windows ? [] : ['--ozone-platform=x11', bundle])
      ],
      env: process.env
    })
    const page = await host.firstWindow({ timeout: 18000 })
    page.setDefaultTimeout(8000)
    assert.equal(
      await host.evaluate(({ app }) => app.getPath('userData')),
      join(data, 'AiboLocalReview')
    )
    await (await host.browserWindow(page)).evaluate((win) => win.setContentSize(600, 400))
    return page
  }
  async function close(page) {
    const exit = once(host.process(), 'exit', { signal: AbortSignal.timeout(10000) })
    await (await host.browserWindow(page)).evaluate((win) => win.close())
    assert.deepEqual(await exit, [0, null])
  }
  async function identity(page) {
    await page.locator('.d-network.online').waitFor({ timeout: 30000 })
    return page.evaluate(async () => {
      const { user, deviceId } = await (await fetch('/api/auth/me')).json()
      const spaces = await (await fetch('/api/workspaces')).json()
      return {
        deviceId,
        user: user.id,
        workspace: spaces[0].id,
        count: spaces.length,
        projects: (await (await fetch('/api/workspaces/' + spaces[0].id + '/projects')).json()).map(
          (p) => p.name
        ),
        private: !document.cookie.includes('aibo_session')
      }
    })
  }
  const first = await launch()
  const { deviceId, ...original } = await identity(first)
  // Whoever has just started it sees at once that it is opening, in the window that stays.
  const [opening, app, ...more] = await host.evaluate(() => shown)
  assert.match(opening, /^data:.*Opening Aibo/s)
  assert.deepEqual([app, more], ['http://127.0.0.1:4317/', []])
  assert.ok(original.user && original.workspace && original.private && original.count === 1)
  assert.equal(await first.locator('input[type=email], input[type=password]').count(), 0)
  // One first project is ready, so there is somewhere to work at once.
  assert.deepEqual(original.projects, ['My work'])
  await first.getByRole('tab', { name: 'Board', exact: true }).waitFor()
  // It begins in English and shows the four languages by their own names, until one is chosen.
  const choice = first.locator('.d-languages')
  for (const name of ['English', '한국어', '日本語', '简体中文'])
    await expect(choice.getByRole('button', { name, exact: true })).toBeVisible()
  assert.equal(await first.evaluate(() => document.documentElement.lang), 'en')
  await choice.getByRole('button', { name: '한국어', exact: true }).click()
  await first.getByRole('tab', { name: '보드', exact: true }).waitFor()
  assert.equal(await first.evaluate(() => document.documentElement.lang), 'ko')
  assert.equal((await readFile(join(data, 'AiboLocalReview/core/language'), 'utf8')).trim(), 'ko')
  const { deviceId: _same, ...korean } = await identity(first)
  assert.deepEqual(korean, { ...original, projects: ['내 작업'] })
  // Only the enclosed process can open the room. HTTP never can.
  assert.equal(
    (await fetch('http://127.0.0.1:4317/api/auth/pc-welcome', { method: 'POST' })).status,
    403
  )
  assert.equal(
    await first.evaluate(async () => (await fetch('/api/auth/pc-welcome', { method: 'POST' })).status),
    404
  )
  await close(first)
  const again = await launch()
  const { deviceId: nextDevice, ...restored } = await identity(again)
  assert.deepEqual(restored, korean)
  const [reopening] = await host.evaluate(() => shown)
  assert.match(reopening, /^data:.*아이보를 여는 중이에요/s, 'the language is known before Core runs')
  await expect(again.getByRole('tab', { name: '보드', exact: true })).toBeVisible()
  await expect(again.locator('.d-languages')).toHaveCount(0)
  // Each launch ends the previous one's session, so an old cookie opens nothing.
  assert.ok(deviceId && nextDevice && nextDevice !== deviceId)
  // A window that lost its session asks the enclosed process, not the user.
  await host.evaluate(({ session }) =>
    session.defaultSession.cookies.remove('http://127.0.0.1:4317/', 'aibo_session')
  )
  await again.reload()
  const { deviceId: lastDevice, ...resumed } = await identity(again)
  assert.deepEqual(resumed, korean)
  assert.ok(lastDevice && lastDevice !== nextDevice)
  assert.equal(await again.locator('input[type=email], input[type=password]').count(), 0)
  await close(again)
}

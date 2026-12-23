// Linux only. The local edition's real entry points, utility process and preload in a disposable
// home without a network. Needs the Vite builds of the desktop and the phone app.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright'
import { systemWithoutAgents } from '../../../../tests/no-agents.mjs'

export const isolated = process.argv[2] === '--isolated'

/** Runs the same test file again where nothing of this PC can be reached. */
export async function isolate(name) {
  const home = await mkdtemp('/tmp/aibo-local.')
  try {
    execFileSync(
      'unshare',
      [
        '--map-current-user',
        '--net',
        '--keep-caps',
        'bash',
        '-ec',
        'ip link set lo up; exec xvfb-run -a -s "-screen 0 1440x900x24 -nolisten tcp" node "$1" --isolated',
        'bash',
        'test/' + name + '.mjs'
      ],
      {
        stdio: 'inherit',
        env: {
          HOME: home,
          TMPDIR: home,
          PATH: await systemWithoutAgents(home),
          SHELL: '/bin/bash',
          LANG: 'C.UTF-8',
          ...(process.env.AIBO_SHOTS && { AIBO_SHOTS: process.env.AIBO_SHOTS })
        }
      }
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

// Stage source and link installed Linux dependencies only in the disposable home.
export async function stage(bundle = join(process.env.HOME, 'app')) {
  const dest = (file) => join(bundle, file)
  await mkdir(dest('node_modules/@aibo'), { recursive: true })
  await mkdir(dest('node_modules/@xterm'), { recursive: true })
  await writeFile(dest('.aibo-staging'), 'local')
  for (const folder of [
    'apps/core',
    'packages/protocol',
    'packages/adapters',
    'packages/words',
    'apps/desktop/dist',
    'apps/mobile/dist'
  ])
    await cp(resolve('../../..', folder), dest(folder), { recursive: true })
  const pkg = JSON.parse(await readFile(dest('apps/core/package.json'), 'utf8'))
  for (const name of new Set([...Object.keys(pkg.dependencies), '@aibo/words'])) {
    const target = dest('node_modules/' + name)
    await mkdir(join(target, '..'), { recursive: true })
    await symlink(resolve('../../../node_modules', name), target)
  }
  execFileSync(process.execPath, ['stage.mjs', bundle])
  for (const name of Object.keys(JSON.parse(await readFile('package.json', 'utf8')).dependencies))
    await symlink(resolve('node_modules', name), dest('node_modules/' + name))
  for (const file of await readdir('.'))
    if (/\.cjs$/.test(file) || file === 'terminal-theme.json') await cp(file, dest(file))
  const preloads = await Promise.all(
    ['desktop', 'web', 'terminal'].map((name) => readFile(name + '-preload.cjs', 'utf8'))
  )
  await writeFile(
    dest('preload.cjs'),
    preloads.map((code) => ';(() => {\n' + code + '\n})();').join('\n')
  )
  const index = dest('apps/desktop/dist/index.html')
  await writeFile(
    index,
    (await readFile(index, 'utf8')).replace(
      '<html lang="en">',
      '<html lang="en" data-aibo-edition="local">'
    )
  )
  await writeFile(
    dest('package.json'),
    JSON.stringify({ name: 'local-app', main: 'main.cjs', aiboLocal: true })
  )
  return bundle
}
/** Puts a stand-in where the app looks for a program of that name. */
export async function install(name, file) {
  const bin = join(process.env.HOME, '.local', 'bin')
  await mkdir(bin, { recursive: true })
  const script = '#!' + process.execPath + '\nrequire(' + JSON.stringify(resolve(file)) + ')\n'
  await writeFile(join(bin, name), script, { mode: 0o755 })
}
export function alone() {
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
  assert.match(process.env.HOME, /^\/tmp\/aibo-local\.[a-zA-Z0-9_]+$/)
}
export async function open(bundle, env = {}, switches = [], language = 'ko') {
  // The first start is in English. These tests read Korean, as somebody who has chosen it.
  const config = env.XDG_CONFIG_HOME ?? join(process.env.HOME, '.config')
  const kept = join(config, 'AiboLocalReview', 'core', 'language')
  await mkdir(join(kept, '..'), { recursive: true })
  await writeFile(kept, language + '\n')
  const host = await _electron.launch({
    executablePath: electron,
    args: ['--ozone-platform=x11', '--disable-gpu', ...switches, bundle],
    chromiumSandbox: true,
    env: { ...process.env, ...env },
    timeout: 20000
  })
  const page = await host.firstWindow()
  page.setDefaultTimeout(8000)
  await (await host.browserWindow(page)).evaluate((win) => win.setContentSize(1280, 800))
  await page.locator('.d-network.online').waitFor({ timeout: 30000 })
  return { host, page }
}

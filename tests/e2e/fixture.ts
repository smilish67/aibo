import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import type { TestContext } from 'node:test'
import { chromium } from 'playwright'
import { connect } from '../../apps/core/db/connect.ts'
import { createApp } from '../../apps/core/src/app.ts'
import { serveShell } from '../../apps/core/src/shell.ts'
import { installSecurity } from '../../apps/core/src/security/index.ts'
import { installWork } from '../../apps/core/src/work/index.ts'
import { installDesk } from '../../apps/core/src/desk/index.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'
import { installApps } from '../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../apps/core/src/arcadia/index.ts'

// Until the physical 5G check passes, compile the same pinned candidate as
// scripts/mobile-preview.sh. Build against the exact shared packages under test.
const mobile = '820157a20219106429a7c50ea2d13dccc79724fe'
async function webRoots(tmp: string) {
  const root = join(tmp, 'apps')
  await mkdir(root, { recursive: true })
  await symlink(resolve('apps/desktop'), join(root, 'desktop'), 'dir')
  const field = join(tmp, 'apps/mobile')
  if (existsSync('apps/mobile/src/main.tsx')) {
    await symlink(resolve('apps/mobile'), field, 'dir')
  } else if (existsSync('tests/field-candidate/apps/mobile/src/main.tsx')) {
    await symlink(resolve('tests/field-candidate/apps/mobile'), field, 'dir')
  } else {
    const src = execFileSync('git', ['archive', mobile, 'apps/mobile'], { maxBuffer: 8 * 1024 * 1024 })
    execFileSync('tar', ['-xf', '-', '-C', tmp], { input: src })
  }
  execFileSync(
    process.execPath,
    [resolve('node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'],
    { cwd: field, stdio: 'inherit' }
  )
  return root
}

export async function openProduct(t: TestContext) {
  for (const key of Object.keys(process.env)) {
    if (
      /^(PUBLIC_ORIGIN|VOICE_URL|CHARACTER_DIR|GOOGLE_.*|AIBO_MODEL.*|AIBO_BROWSER_ORIGINS)$/.test(key)
    )
      delete process.env[key]
  }
  await mkdir('.cache', { recursive: true })
  const temp = await mkdtemp(resolve('.cache/ux-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = await webRoots(temp)
  const db = await connect('sqlite::memory:')
  const app = await createApp(
    db,
    [
      installSecurity,
      installDesk,
      installWork,
      installApps,
      installArcadia,
      installCharacters,
      installAssistant,
      serveShell(root)
    ],
    join(temp, 'private')
  )
  t.after(() => app.close())
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const newSurface = async (mobile: boolean) => {
    const context = await browser.newContext({
      locale: 'ko-KR',
      serviceWorkers: 'block',
      isMobile: mobile,
      hasTouch: mobile,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1520, height: 920 }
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
    page.setDefaultTimeout(10000)
    return page
  }
  const page = await newSurface(false)
  const mobilePage = await newSurface(true)
  const account = { email: 'ux-' + randomUUID() + '@example.invalid', password: randomUUID() }
  const headers = { origin }
  const login = await page.request.post(origin + '/api/auth/register', {
    headers,
    data: { name: '검수자', ...account }
  })
  if (!login.ok()) throw Error('Could not register isolated test principal')
  const phone = await mobilePage.request.post(origin + '/api/auth/login', { headers, data: account })
  if (!phone.ok()) throw Error('Mobile sign-in failed')
  const [ws] = await (await page.request.get(origin + '/api/workspaces')).json()
  const projects = origin + '/api/workspaces/' + ws.id + '/projects'
  for (const [keyPrefix, name] of [
    ['A', 'Alpha'],
    ['B', 'Beta']
  ]) {
    const res = await page.request.post(projects, { headers, data: { keyPrefix, name } })
    if (!res.ok()) throw Error('Could not create test project')
  }
  await Promise.all([page.goto(origin), mobilePage.goto(origin + '/mobile/')])
  await page.getByTestId('project-tab-bar').waitFor()
  await mobilePage.getByRole('navigation', { name: '주 메뉴' }).waitFor()
  return { page, mobilePage, projects }
}

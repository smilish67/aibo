import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { chromium } from 'playwright'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'

// This suite runs in a dedicated node --test process. Never inherit service endpoints.
for (const key of ['PUBLIC_ORIGIN', 'VOICE_URL', 'AIBO_MODEL_URL', 'GOOGLE_CLIENT_ID'])
  delete process.env[key]
process.env.AIBO_TIMEZONE = 'Asia/Seoul'

async function serveBuild(app, shell, prefix) {
  const dist = new URL('../../../apps/' + shell + '/dist/', import.meta.url)
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json'
  }
  for (const file of await readdir(dist, { recursive: true })) {
    const mime = types[extname(file)]
    if (!mime) continue
    const path = prefix + (file === 'index.html' ? '' : file)
    app.get(path, async (_, reply) => reply.type(mime).send(await readFile(new URL(file, dist))))
  }
}

export const button = (surface, name) => surface.getByRole('button', { name, exact: true })

export async function submitted(page, path, action, method = 'POST') {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
    action()
  ])
  assert.equal(response.status(), 200, method + ' ' + path)
  return response.json()
}

export function client(context) {
  return async (path, method = 'GET', data, status = 200) => {
    const response = await context.request.fetch(path, { method, data, maxRedirects: 0 })
    assert.equal(response.status(), status, method + ' ' + path)
    return response.json()
  }
}

export const register = (api) =>
  api('/api/auth/register', 'POST', {
    name: '인수 시험',
    email: randomUUID() + '@example.invalid',
    password: randomUUID()
  })

export async function fixture(t) {
  // Start outside a scheduled minute even if the host is just crossing midnight.
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  const at = (time) => new Date(day + 'T' + time + ':00+09:00')
  t.mock.timers.enable({ apis: ['Date'], now: at('02:51') })
  const data = await mkdtemp(join(tmpdir(), 'aibo-memory-'))
  let app, browser, db, ctx
  const errors = []
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      try {
        if (app) await app.close()
        else await db?.close()
      } finally {
        await rm(data, { force: true, recursive: true })
      }
    }
    assert.deepEqual(errors, [])
  })
  db = await connect('sqlite:' + join(data, 'isolated.sqlite'))
  app = await createApp(
    db,
    [
      installSecurity,
      installWork,
      installCharacters,
      installDesk,
      installApps,
      installArcadia,
      installAssistant,
      async (context) => {
        ctx = context
      }
    ],
    data
  )
  await serveBuild(app, 'desktop', '/')
  await serveBuild(app, 'mobile', '/mobile/')
  const baseURL = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  })
  const options = { baseURL, locale: 'ko-KR', timezoneId: 'Asia/Seoul', serviceWorkers: 'block' }
  const owner = await browser.newContext({ ...options, viewport: { width: 1460, height: 880 } })
  const api = client(owner)
  const { user, deviceId } = await register(api)
  const [{ id: workspaceId }] = await api('/api/workspaces')
  const root = '/api/workspaces/' + workspaceId
  const { id: projectId } = await api(root + '/projects', 'POST', { name: '인수 시험', keyPrefix: 'QA' })
  const project = root + '/projects/' + projectId
  const home = join(data, 'arcadia', workspaceId, user.id)

  async function open(context, path, ready) {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.name))
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname.startsWith('/api/auth/'))
        errors.push('second authentication')
    })
    await page.clock.setFixedTime(new Date())
    const socket = page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/api/ws')
    await page.goto(path)
    await page.getByText(ready, { exact: true }).waitFor()
    return { page, ws: await socket }
  }
  const desktop = () => open(owner, '/', '연결됨')
  async function mobile() {
    // Only Core's HttpOnly cookie crosses to the emulated phone, never local storage.
    const cookies = await owner.cookies()
    assert.equal(cookies.length, 1)
    assert.ok(cookies[0].httpOnly)
    const phone = await browser.newContext({
      ...options,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      storageState: { cookies, origins: [] }
    })
    const me = await client(phone)('/api/auth/me')
    assert.ok(me.user.id === user.id && me.deviceId === deviceId)
    return open(phone, '/mobile/', 'Aibo Core · 연결됨')
  }
  const visitor = () => browser.newContext(options)
  return { api, root, project, projectId, home, ctx, day, at, desktop, mobile, visitor }
}

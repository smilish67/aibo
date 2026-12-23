import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { InstructionResult } from '@aibo/protocol'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { assistant, installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'

// This suite runs in a dedicated node --test process. Never inherit service endpoints.
for (const key of ['PUBLIC_ORIGIN', 'VOICE_URL', 'AIBO_MODEL_URL', 'AIBO_MODEL_KEY', 'GOOGLE_CLIENT_ID'])
  delete process.env[key]
process.env.AIBO_TIMEZONE = 'Asia/Seoul'

export const button = (surface, name) => surface.getByRole('button', { name, exact: true })

/** @type {import('../../../apps/core/src/assistant/toolkit.ts').Decision} */
export const watchdog = {
  name: 'artifact',
  args: { kind: 'tool', title: 'API 비용 워치독', metric: 'spend', cron: '*/5 * * * *' }
}

/** @typedef {import('../../../apps/core/src/assistant/brain-tools.ts').Planner} Planner */
/** @typedef {import('../../../apps/core/src/assistant/toolkit.ts').Decision} Decision */

/**
 * @param {string} topic
 * @param {string} text
 * @returns {Planner}
 */
export function nominate(topic, text) {
  return async (_actor, turn) => {
    assert.ok(turn.execute)
    const result = await turn.execute({ name: 'remember', args: { topic } })
    assert.equal(result.status, 'result')
    return { name: 'reply', text }
  }
}

/**
 * @param {import('node:test').TestContext} t
 * @param {(Decision | Planner)[]} decisions
 * @returns {Planner}
 */
export function script(t, decisions) {
  let calls = 0
  t.after(() => assert.equal(calls, decisions.length, 'Unexpected planner call count'))
  return async (actor, turn) => {
    const decision = decisions[calls++]
    assert.ok(decision, 'Unexpected planner turn')
    return typeof decision === 'function' ? decision(actor, turn) : decision
  }
}

export async function submitted(page, path, action, method = 'POST') {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
    action()
  ])
  assert.equal(response.status(), 200, method + ' ' + path)
  if (response.headers()['content-type']?.startsWith('application/x-ndjson')) {
    const frames = (await response.text())
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    const last = frames.pop()
    assert.equal(last.type, 'result', last.code)
    assert.ok(frames.every((f) => ['speak', 'show', 'release', 'tab'].includes(f.type)))
    const result = InstructionResult.parse(last.result)
    assert.equal(result.id, response.request().postDataJSON().id)
    return result
  }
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

export async function fixture(t, decisions) {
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
      installShell,
      installApps,
      installArcadia,
      decisions ? assistant({}, async () => null, script(t, decisions)) : installAssistant,
      async (context) => {
        ctx = context
      }
    ],
    data
  )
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
    await ready(page).waitFor()
    return { page, ws: await socket }
  }
  const desktop = () => open(owner, '/', (page) => page.getByText('연결됨', { exact: true }))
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
    return open(phone, '/mobile/', (page) => page.getByRole('navigation', { name: '주 메뉴' }))
  }
  const visitor = () => browser.newContext(options)
  return { api, root, project, projectId, home, ctx, day, at, desktop, mobile, visitor }
}

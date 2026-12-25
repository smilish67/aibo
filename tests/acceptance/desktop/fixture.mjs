import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { installBrowser } from '../../../apps/core/src/browser/index.ts'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'

// This file runs in a dedicated node --test process. Leave all external services disconnected.
for (const key of ['PUBLIC_ORIGIN', 'VOICE_URL', 'GOOGLE_CLIENT_ID', 'AIBO_MODEL_URL', 'AIBO_MODEL_KEY'])
  delete process.env[key]

/**
 * Plays the model behind Aibo. Each time it is asked, the next turn is its answer: words, calls of
 * Aibo's tools, or a function that gets what it was asked and the response. It returns one of them,
 * or nothing when it writes the response itself. Where several conversations are asked at the same
 * time, one such function in place of the list answers them all.
 * @param {(import('../../../apps/core/test/stand-in-endpoint.ts').Answer | Function)[] | Function} turns
 */
async function model(t, turns) {
  if (typeof turns === 'function') return (await standIn(t, { answer: turns })).asked
  let unexpected = 0
  const { asked } = await standIn(t, {
    async answer(request, response) {
      const next = turns.shift()
      if (!next) unexpected++
      return typeof next === 'function' ? next(request, response) : (next ?? { text: '' })
    }
  })
  t.after(() => {
    assert.equal(unexpected, 0, 'The model was asked more often than expected')
    assert.equal(turns.length, 0, 'Turns that were never asked for')
  })
  return asked
}

async function core(data, site, modules, pc) {
  if (site) {
    assert.match(site, /^http:\/\/127\.0\.0\.1:\d+$/)
    process.env.AIBO_BROWSER_ORIGINS = site
  }
  const db = await connect('sqlite:' + join(data, 'core.sqlite'))
  let ctx
  // What Aibo can do is settled when it starts, and drawing views is something it can do on a PC.
  if (pc) process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  const app = await createApp(
    db,
    [
      installSecurity,
      installWork,
      installCharacters,
      installDesk,
      installShell,
      installApps,
      installArcadia,
      ...(site ? [installBrowser] : []),
      ...modules,
      installAssistant,
      async (context) => {
        ctx = context
      }
    ],
    data
  )
  // From then on the model of the test answers, which only a server would ask.
  if (pc) delete process.env.AIBO_DESKTOP_TOKEN
  return { app, ctx }
}

// The stage only shows the current line. A file that reads the whole
// conversation keeps the history open, also after a reload.
export const transcript = { open: false }
export async function showHistory(page) {
  const history = page.getByRole('button', { name: '지난 대화', exact: true })
  await history.waitFor()
  if ((await history.getAttribute('aria-pressed')) !== 'true') await history.click()
}

/** `modules` are further parts of the Core that a file needs. They are installed before Aibo. With
 * `pc` Aibo has the hands it has on a PC. */
/** Somebody to work with. What only a team needs shows from then on. */
export async function colleague({ page, api, ws }) {
  const { origin } = new URL(page.url())
  const joined = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'colleague@example.invalid', name: '동료', password: randomUUID() })
  })
  const { user } = await joined.json()
  await api(ws + '/invites', { userId: user.id, role: 'member' })
}
export async function desktop(t, site, { empty = false, aibo, modules = [], pc = false } = {}) {
  const data = await mkdtemp(join(tmpdir(), 'aibo-h-'))
  let app, browser, ctx
  const asked = aibo && (await model(t, aibo))
  const errors = []
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      try {
        await app?.close()
      } finally {
        await rm(data, { recursive: true, force: true })
      }
    }
    assert.deepEqual(errors, [])
  })
  ;({ app, ctx } = await core(data, site, modules, pc))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launchPersistentContext(join(data, 'profile'), {
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    locale: 'ko-KR',
    viewport: { width: 1620, height: 920 },
    serviceWorkers: 'block'
  })
  // Block egress. Every same-origin request goes straight to Core.
  await browser.route(
    (url) => url.origin !== origin && url.origin !== site,
    (route) => {
      errors.push('unexpected external request')
      return route.abort()
    }
  )
  await browser.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (ws) => {
      errors.push('unexpected external socket')
      return ws.close()
    }
  )
  const page = browser.pages()[0]
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.name))
  const active = page.locator('.d-desk:visible')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const title = (name) => page.getByTitle(name, { exact: true })
  const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const tabs = page.getByRole('tab')
  async function api(path, data, method = data ? 'POST' : 'GET', status = 200) {
    const r = await page.request.fetch(origin + path, {
      method,
      data,
      headers: { origin },
      maxRedirects: 0
    })
    assert.equal(r.status(), status, method + ' ' + path)
    return r.json()
  }
  async function response(path, action, method = 'POST') {
    const [r] = await Promise.all([
      page.waitForResponse((r) => r.url() === origin + path && r.request().method() === method),
      action()
    ])
    assert.equal(r.status(), 200, method + ' ' + path)
    if (r.headers()['content-type']?.startsWith('application/x-ndjson')) {
      return new Proxy(r, {
        get(target, key) {
          if (key === 'json')
            return async () => {
              const frames = (await target.text())
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line))
              const last = frames.at(-1)
              assert.equal(last?.type, 'result', last?.code)
              assert.equal(last?.result?.id, target.request().postDataJSON().id)
              return last.result
            }
          const v = Reflect.get(target, key)
          return typeof v === 'function' ? v.bind(target) : v
        }
      })
    }
    return r
  }

  // Registration cookies stay on the server-side injection. The browser must authenticate separately.
  const email = 'desktop@example.invalid',
    password = randomUUID()
  const seed = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password, name: '검수자' }
  })
  assert.equal(seed.statusCode, 200)
  await page.goto(origin)
  await page.locator('input[name=email]').fill(email)
  await page
    .locator('input[name=password]')
    .fill(password)
    .catch(() => {
      throw Error('Password field unavailable')
    })
  const [socket] = await Promise.all([
    page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/api/ws'),
    response('/api/auth/login', () => button('로그인').click())
  ])
  await page.locator('.d-network.online').waitFor()
  if (transcript.open) {
    const reload = page.reload.bind(page)
    page.reload = async (options) => {
      const result = await reload(options)
      await showHistory(page)
      return result
    }
    await showHistory(page)
    // In the smallest window the history covers the work, so it waits there.
    const resize = page.setViewportSize.bind(page)
    page.setViewportSize = async (size) => {
      await resize(size)
      const history = page.getByRole('button', { name: '지난 대화', exact: true })
      const pressed = await history.getAttribute('aria-pressed')
      if (size.width > 700 !== (pressed === 'true')) await history.click()
    }
  }
  const [workspace] = await api('/api/workspaces')
  const ws = '/api/workspaces/' + workspace.id
  async function project(name, key) {
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    await field('프로젝트 이름').fill(name)
    await page.getByText('고급 옵션', { exact: true }).click()
    await field('이슈 키').fill(key)
    const created = await response(ws + '/projects', () => button('만들기').click())
    const { id } = await created.json()
    await page.locator('.d-desk[data-project="' + id + '"] editor-host').waitFor({ state: 'attached' })
    await tab('보드').waitFor()
    assert.equal(await active.getAttribute('data-project'), id)
    return id
  }
  const id = empty ? undefined : await project('기록실', 'DOC')
  const root = ws + '/projects/' + id
  async function note(name, body) {
    await button('메모').click()
    await field('메모 내용').fill(name + '\n' + body)
    const res = await response(root + '/board', () => button('추가').click())
    const card = await res.json()
    await active.locator('[data-card-id="' + card.id + '"]').waitFor()
    return card
  }
  async function freeTab(kind) {
    await active.getByTitle('새 탭').click()
    await response(
      ws + '/projects/' + (await active.getAttribute('data-project')) + '/tabs',
      () => dialog.getByRole('button', { name: kind, exact: true }).click(),
      'PUT'
    )
    await tab(kind).waitFor()
  }
  // Arm this before the UI action. Never log the wire payload.
  function frame(type, direction = 'framereceived') {
    return socket
      .waitForEvent(direction, {
        timeout: 8000,
        predicate: ({ payload }) => JSON.parse(payload).type === type
      })
      .then(({ payload }) => JSON.parse(payload))
  }
  return {
    page,
    button,
    title,
    field,
    tab,
    tabs,
    dialog,
    active,
    api,
    response,
    project,
    note,
    freeTab,
    frame,
    id,
    ws,
    root,
    ctx,
    asked
  }
}

export async function checkShell(page) {
  assert.equal(await page.getByRole('tab', { name: /diff|변경점|비교/i }).count(), 0)
  assert.equal(await page.getByRole('tab').first().textContent(), '보드')
  assert.equal(await page.getByTitle('보드 닫기', { exact: true }).count(), 0)
  assert.equal(await page.locator('.d-board input[type=checkbox], .d-board [role=checkbox]').count(), 0)
  assert.equal(await page.locator('.d-board').getByText(/[☑☐]/).count(), 0)
  assert.equal(await page.getByText(/실행 스트립|실행 바|실행 패널/).count(), 0)
  const panes = await page.locator('.d-desk:visible .d-panes').boundingBox()
  // The sheet stands a little off the edge of the window, and nothing lies between them.
  const below = page.viewportSize().height - panes.y - panes.height
  assert(below >= 0 && below <= 10, 'Panes must reach the bottom edge')
  const strips = await page.locator('.desktop *:visible').evaluateAll(
    (nodes) =>
      nodes.filter((el) => {
        const { position } = getComputedStyle(el)
        const rect = el.getBoundingClientRect()
        return (
          ['fixed', 'sticky'].includes(position) &&
          rect.bottom >= innerHeight - 1 &&
          rect.width > innerWidth / 2 &&
          rect.height < innerHeight / 3
        )
      }).length
  )
  assert.equal(strips, 0, 'Unexpected persistent bottom strip')
}

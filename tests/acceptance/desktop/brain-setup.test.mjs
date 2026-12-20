import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { machines } from '../../../apps/core/src/desktop/host.ts'
import { installDesktop } from '../../../apps/core/src/desktop/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { assistant } from '../../../apps/core/src/assistant/index.ts'

const neon = 'gemini-4-neon-high'
const standard = neon + '\tGemini Neon (High)\n'
const alternate = 'other:low\tOther (Low)\n'

// Use the packaged HTML marker with real Core preferences and no Electron IPC.
async function local(t, installed = false) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const data = await mkdtemp(join(tmpdir(), 'aibo-picker-'))
  const previous = process.env
  const home = previous.HOME
  // Also isolate the native environment read by os.homedir.
  previous.HOME = data
  process.env = {
    HOME: data,
    PATH: data,
    TMPDIR: data,
    AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex')
  }
  const db = await connect('sqlite::memory:')
  const app = await createApp(
    db,
    [
      installSecurity,
      installDesk,
      installDesktop,
      installCharacters,
      assistant({}, async () => null),
      installShell
    ],
    data
  )
  t.after(async () => {
    await app.close()
    process.env = previous
    if (home === undefined) delete process.env.HOME
    else process.env.HOME = home
    await rm(data, { recursive: true, force: true })
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const page = await browser.newPage({
    locale: 'ko-KR',
    serviceWorkers: 'block',
    viewport: { width: 600, height: 400 }
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  t.after(() => assert.deepEqual(errors, []))
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await page.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (ws) => ws.close()
  )
  await page.route(origin + '/', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace(
        '<html lang="ko">',
        '<html lang="ko" data-aibo-edition="local">'
      )
    })
  })
  const registered = await page.request.post(origin + '/api/auth/register', {
    headers: { origin },
    data: { email: randomUUID() + '@example.invalid', name: '검수자', password: randomUUID() }
  })
  assert.equal(registered.status(), 200)
  const [workspace] = await (await page.request.get(origin + '/api/workspaces')).json()
  const endpoint = origin + '/api/workspaces/' + workspace.id + '/desktop'
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const field = (name) =>
    dialog
      .getByRole('combobox', { name, exact: true })
      .or(dialog.getByRole('textbox', { name, exact: true }))
  const models = async (text) => {
    const next = join(data, 'next')
    await writeFile(
      next,
      `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = models ] || exit 1
${text === null ? 'exit 1' : "printf '%s' '" + text + "'"}
`,
      { mode: 0o700 }
    )
    await rename(next, join(data, 'agy'))
  }
  if (installed) await models(standard + alternate)
  await machines(true)
  await page.goto(origin)
  await page.locator('.pc-detected').waitFor()
  return { page, dialog, button, field, models, data, endpoint }
}

test(
  'local settings follow detection, preserve deliberate choices and isolate one-off launches',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { page, dialog, button, field, models, data, endpoint } = await local(t)
    const keyboard = (key) => page.keyboard.press(key)
    const model = field('모델')
    const save = button('저장')
    const agents = button('에이전트와 터미널')
    const brain = button('아이보')
    const select = field('대화 에이전트')
    const session = field('작업 에이전트')
    const rescan = button('다시 찾기')
    const reload = button('모델 목록 다시 불러오기')
    const create = page.locator('.d-welcome').getByRole('button', { name: '프로젝트 만들기' })
    await page.locator('.pc-detected').click()
    await expect(select).toHaveValue('shell')
    await agents.click()
    await expect(session).toHaveValue('shell')
    await expect(dialog).toContainText('설치된 에이전트 없음')
    await models(standard)
    await rescan.click()
    await expect(session).toHaveValue('agy')
    await expect(model).toHaveValue(neon)
    await brain.click()
    await expect(select).toHaveValue('agy')
    await expect(model.locator('option')).toHaveCount(1)
    await expect(reload).toBeEnabled()
    await expect(model).toHaveValue(neon)
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))

    await agents.click()
    await expect(reload).toBeEnabled()
    await models(standard + alternate)
    await rescan.click()
    await expect(model.locator('option[value="other:low"]')).toHaveCount(1)
    await model.selectOption('other:low')
    await writeFile(join(data, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    await rescan.click()
    await expect(session.locator('option[value="codex"]')).toHaveCount(1)
    await brain.click()
    await select.selectOption('codex')
    await model.fill('lab/project-2')
    await select.selectOption('agy')
    await agents.click()
    await expect(model).toHaveValue('other:low')
    await brain.click()
    await select.selectOption('codex')
    await expect(model).toHaveValue('lab/project-2')

    let attempts = 0
    await page.route(endpoint, (route) => {
      if (route.request().method() === 'PUT' && ++attempts === 1)
        return route.fulfill({ status: 503, json: { code: 'unavailable' } })
      return route.continue()
    })
    await model.press('Enter')
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(model).toHaveValue('lab/project-2')
    await save.dblclick()
    await expect(dialog).toHaveCount(0)
    assert.equal(attempts, 2)
    await page.reload()
    await expect(page.locator('.pc-detected')).toContainText('Codex · lab/project-2')
    await keyboard('Control+,')
    await expect(model).toHaveValue('lab/project-2')
    await agents.click()
    await expect(model).toHaveValue('other:low')
    await keyboard('Escape')
    await create.click()
    await field('프로젝트 이름').fill('새 프로젝트')
    await keyboard('Enter')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    await keyboard('Control+t')
    await expect(model).toHaveValue('other:low')
    await field('이 탭의 에이전트').selectOption('codex')
    await expect(model).toHaveValue('')
    await model.fill('once')
    const [tabs] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/tabs') && r.request().method() === 'PUT'),
      model.press('Enter')
    ])
    assert.equal(tabs.status(), 200)
    assert.deepEqual((await tabs.json()).tabs.at(-1).launch, { agent: 'codex', model: 'once' })
    await keyboard('Control+t')
    await expect(model).toHaveValue('other:low')
    await keyboard('Escape')

    await models(standard)
    await keyboard('Control+,')
    await agents.click()
    await expect(model.locator('option:checked')).toContainText('목록에 없음')
    await expect(model).toHaveValue('other:low')
    await save.click()
    await expect(dialog).toBeVisible()
    assert.equal(attempts, 2)
    await brain.click()
    await save.click()
    await expect(session).toBeVisible()
    assert.equal(attempts, 2)
    await models(null)
    await reload.click()
    await expect(dialog).toContainText('모델을 불러오지 못했습니다')
    await expect(model).toHaveValue('other:low')
    await models('')
    await reload.click()
    await expect(dialog).toContainText('모델 목록이 비어 있습니다')
    await models(standard + alternate)
    await reload.press('Enter')
    await expect(model.locator('option:checked')).toHaveText('Other (Low)')
    await expect(model).toHaveValue('other:low')
    assert.equal(attempts, 2)
    await unlink(join(data, 'agy'))
    await unlink(join(data, 'codex'))
    await rescan.click()
    await expect(dialog).toContainText('설치된 에이전트 없음')
    await session.selectOption('shell')
    await brain.click()
    await select.selectOption('shell')
    await save.click()
    await expect(dialog).toHaveCount(0)
    await keyboard('Control+t')
    await expect(dialog).toContainText('에이전트를 다시 찾을 수 있습니다')
    await expect(button('터미널')).toBeEnabled()
    await expect(field('이 탭의 에이전트')).toHaveCount(0)
    const { settings } = await (await page.request.get(endpoint)).json()
    assert.deepEqual(settings.session, { agent: 'shell' })
    assert.deepEqual(settings.brain, { agent: 'off', host: 'local' })
  }
)

test(
  'AGY on first launch, host round trip and reopening settings during one slow save',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { page, dialog, button, field, endpoint } = await local(t, true)
    await expect(page.locator('.pc-detected')).toContainText('AGY · Gemini Neon (High)')
    await page.keyboard.press('Control+,')
    const model = field('모델')
    await expect(model.locator('option[value="other:low"]')).toHaveCount(1)
    await model.press('End')
    await expect(model).toHaveValue('other:low')
    const agents = button('에이전트와 터미널')
    const host = field('실행 위치')
    await agents.click()
    await expect(model).toHaveValue(neon)
    const other = 'wsl:' + 'x'.repeat(96)
    // Only simulate the list entry. No operation may target a WSL distribution.
    await page.route(endpoint + '?refresh=1', async (route) => {
      const response = await route.fetch()
      const value = await response.json()
      value.machines.push({ id: other, name: other.slice(4) + ' (WSL)', agents: [], git: false })
      await route.fulfill({ response, json: value })
    })
    await button('다시 찾기').click()
    await expect(host.locator('option')).toHaveCount(2)
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await host.selectOption(other)
    await expect(field('작업 에이전트')).toHaveValue('shell')
    await host.selectOption('local')
    await expect(model).toHaveValue(neon)
    await button('아이보').click()
    await host.selectOption(other)
    await expect(field('대화 에이전트')).toHaveValue('shell')
    await host.selectOption('local')
    await expect(model).toHaveValue('other:low')
    const finish = Promise.withResolvers()
    let saves = 0
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'PUT') {
        saves++
        await finish.promise
      }
      await route.continue()
    })
    try {
      await Promise.all([
        page.waitForRequest((r) => r.url() === endpoint && r.method() === 'PUT'),
        button('저장').press('Enter')
      ])
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+,')
      await expect(dialog).toBeVisible()
    } finally {
      finish.resolve()
    }
    await expect(model).toHaveValue('other:low')
    assert.equal(saves, 1)
    await agents.click()
    await expect(model).toHaveValue(neon)
  }
)

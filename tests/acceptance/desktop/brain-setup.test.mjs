import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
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

/** Puts a Codex on this PC that says it has these models. */
async function codexWith(data, models) {
  const listed = models.map(([id, displayName]) => ({ id, displayName }))
  await writeFile(
    join(data, 'codex'),
    `#!${process.execPath}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  const ok = (result) => console.log(JSON.stringify({ id, result }))
  if (method === 'initialize') ok({})
  if (method === 'model/list') ok({ data: ${JSON.stringify(listed)}, nextCursor: null })
})
`,
    { mode: 0o700 }
  )
}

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
    AIBO_LANGUAGE: previous.AIBO_LANGUAGE,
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
  const checks = []
  const checkUrl = endpoint + '/brain/check'
  await page.route(checkUrl, async (route) => {
    const expected = checks.shift()
    const request = route.request()
    if (
      !expected ||
      request.method() !== 'POST' ||
      !isDeepStrictEqual(request.postDataJSON(), expected.body)
    ) {
      errors.push('Unexpected brain check')
      return route.abort()
    }
    const status = await expected.status
    if (!status) return route.abort()
    await route.fulfill({ json: { status } })
  })
  t.after(() => assert.equal(checks.length, 0))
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
  await page.getByRole('button', { name: '아이보 설정', exact: true }).waitFor()
  return { page, dialog, button, field, models, data, endpoint, checks, checkUrl }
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
    await page.getByRole('button', { name: '아이보 설정', exact: true }).click()
    await expect(select).toHaveValue('shell')
    await expect(button('연결 확인')).toHaveCount(0)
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
    await codexWith(data, [
      ['lab/project-2', 'Project 2'],
      ['lab/small', 'Small']
    ])
    await rescan.click()
    await expect(session.locator('option[value="codex"]')).toHaveCount(1)
    // Its models are chosen like AGY's, and none at all is the first of them.
    await session.selectOption('codex')
    await expect(model.locator('option')).toHaveText(['Codex 기본값', 'Project 2', 'Small'])
    await expect(model).toHaveValue('')
    await expect(reload).toBeEnabled()
    await session.selectOption('agy')
    await expect(model).toHaveValue('other:low')
    await brain.click()
    await select.selectOption('codex')
    await expect(model.locator('option')).toHaveText(['Codex 기본값', 'Project 2', 'Small'])
    await expect(model).toHaveValue('')
    await model.selectOption('lab/project-2')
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
    await save.press('Enter')
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(model).toHaveValue('lab/project-2')
    await save.dblclick()
    await expect(dialog).toHaveCount(0)
    assert.equal(attempts, 2)
    await page.reload()
    await page.getByRole('button', { name: '아이보 설정', exact: true }).waitFor()
    await keyboard('Control+,')
    await expect(model).toHaveValue('lab/project-2')
    await agents.click()
    await expect(model).toHaveValue('other:low')
    await keyboard('Escape')
    // This account was not made by the PC app, so it has no first project yet.
    await page.locator('.d-welcome button').click()
    await page.getByLabel('프로젝트 이름', { exact: true }).fill('작업')
    await page.keyboard.press('Enter')
    await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
    // The plus menu starts what is installed: the chosen model for the usual
    // agent, that agent's own default for any other.
    for (const [name, launch] of [
      ['AGY', { agent: 'agy', model: 'other:low' }],
      ['Codex', { agent: 'codex' }]
    ]) {
      await page.getByTitle('새 탭', { exact: true }).click()
      const [tabs] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/tabs') && r.request().method() === 'PUT'),
        button(name).click()
      ])
      assert.equal(tabs.status(), 200)
      assert.deepEqual((await tabs.json()).tabs.at(-1).launch, launch)
    }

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
    await expect(dialog).toContainText('모델을 불러오지 못했어요')
    await expect(model).toHaveValue('other:low')
    await models('')
    await reload.click()
    await expect(dialog).toContainText('모델 목록이 비어 있어요')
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
    await page.getByTitle('새 탭', { exact: true }).click()
    await expect(button('터미널')).toBeEnabled()
    await expect(button('AGY')).toHaveCount(0)
    await expect(button('Codex')).toHaveCount(0)
    const { settings } = await (await page.request.get(endpoint)).json()
    assert.deepEqual(settings.session, { agent: 'shell' })
    assert.deepEqual(settings.brain, { agent: 'off', host: 'local' })
  }
)

test(
  'AGY on first launch, host round trip and reopening settings during one slow save',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { page, dialog, button, field, endpoint, checks } = await local(t, true)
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
    checks.push({ body: { agent: 'agy', host: 'local', model: 'other:low' }, status: 'ready' })
    await button('연결 확인').click()
    await expect(dialog).toContainText('AGY 연결과 모델 선택을 확인했어요')
    await host.selectOption(other)
    await expect(field('대화 에이전트')).toHaveValue('shell')
    await expect(dialog).not.toContainText('AGY 연결과 모델 선택을 확인했어요')
    await host.selectOption('local')
    await expect(model).toHaveValue('other:low')
    await expect(button('연결 확인')).toBeVisible()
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

test(
  'AGY checks only the draft, ignores late results and keeps keyboard retry in place',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { page, dialog, button, field, endpoint, models, checks, checkUrl } = await local(t, true)
    const model = field('모델')
    const check = button('연결 확인')
    const retry = button('다시 확인')
    const result = dialog.locator('.pc-brain-check').getByRole('status')
    const body = { host: 'local', agent: 'agy', model: 'other:low' }
    const writes = []
    page.on('request', (r) => {
      // Warming the assistant up is not a settings write.
      if (r.method() !== 'GET' && r.url() !== checkUrl && !r.url().endsWith('/companion'))
        writes.push(r.method())
    })
    await page.keyboard.press('Control+,')
    await expect(model.locator('option')).toHaveCount(2)
    await expect(result).toContainText('질문은 보내지 않고')
    const late = Promise.withResolvers()
    checks.push({ body: { ...body, model: neon }, status: late.promise })
    try {
      await Promise.all([page.waitForRequest(checkUrl), check.dblclick()])
      await expect(button('확인 중…')).toBeDisabled()
      await expect(button('저장')).toBeEnabled()
      const aborted = page.waitForEvent('requestfailed', (r) => r.url() === checkUrl)
      await model.press('End')
      await aborted
      await expect(model).toHaveValue(body.model)
      await model.press('Tab')
      await page.keyboard.press('Tab')
      await expect(check).toBeFocused()
      checks.push({ body, status: 'login_required' })
      await page.keyboard.press('Enter')
      await expect(result).toContainText('선택한 실행 위치에서 AGY CLI에 로그인')
    } finally {
      late.resolve('ready')
    }
    await expect(model).toHaveValue(body.model)
    await expect(retry).toBeFocused()
    await expect(result).toBeInViewport()
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    checks.push({ body, status: 'ready' })
    await page.keyboard.press('Space')
    await expect(result).toContainText('AGY 연결과 모델 선택을 확인했어요. 답변은 요청하지 않았어요.')
    await models(alternate)
    await button('모델 목록 다시 불러오기').click()
    await expect(model.locator('option')).toHaveCount(1)
    await expect(check).toBeVisible()
    await expect(model).toHaveValue(body.model)
    for (const [status, message] of [
      [null, '확인 결과를 받지 못했어요'],
      ['busy', '다른 요청'],
      ['timeout', '시간이 초과'],
      ['unavailable', '네트워크'],
      ['missing_tool', 'CLI를 설치'],
      ['unsupported_model', '모델 ID를 확인'],
      ['ready', 'AGY 연결과 모델 선택을 확인했어요']
    ]) {
      checks.push({ body, status })
      await check.or(retry).click()
      await expect(result).toContainText(message)
      await expect(model).toHaveValue(body.model)
    }
    await button('에이전트와 터미널').click()
    await expect(result).toHaveCount(0)
    await expect(model).toHaveValue(neon)
    await page.keyboard.press('Escape')
    assert.deepEqual(writes, [])
    const { configured, settings } = await (await page.request.get(endpoint)).json()
    assert.equal(configured, false)
    assert.equal(settings.brain.model, neon)
    assert.equal(settings.session.model, neon)
  }
)

test(
  'manual AGY fallback preserves IDs across catalog recovery and Codex only checks CLI login',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { page, dialog, button, field, models, data, checks, endpoint } = await local(t, true)
    await models(null)
    await writeFile(join(data, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    await page.getByRole('button', { name: '아이보 설정', exact: true }).click()
    await button('에이전트와 터미널').click()
    await button('다시 찾기').click()
    await expect(field('작업 에이전트').locator('option[value="codex"]')).toHaveCount(1)
    await button('아이보').click()
    const manual = dialog.getByRole('textbox', { name: '모델' })
    const check = button('연결 확인')
    const body = { host: 'local', agent: 'agy', model: neon }
    await expect(dialog).toContainText('모델 ID를 직접 입력')
    await manual.fill('')
    checks.push({ body, status: 'ready' })
    await check.click()
    await expect(dialog).toContainText('AGY 연결과 모델 선택을 확인했어요')
    await manual.fill('invalid id')
    await expect(check).toHaveCount(0)
    await button('에이전트와 터미널').click()
    await button('저장').click()
    await expect(manual).toHaveValue('invalid id')
    await manual.fill('other:low')
    checks.push({ body: { ...body, model: 'other:low' }, status: 'login_required' })
    await check.click()
    await expect(dialog).toContainText('AGY CLI에 로그인')
    await expect(manual).toHaveValue('other:low')
    await models(standard + alternate)
    await button('모델 목록 다시 불러오기').click()
    await expect(field('모델').locator('option:checked')).toHaveText('Other (Low)')
    await expect(check).toBeVisible()
    await field('대화 에이전트').selectOption('codex')
    await expect(dialog).toContainText('모델 ID를 직접 입력')
    await expect(manual).toHaveAttribute('placeholder', 'Codex 기본값')
    await manual.fill('lab/project-2')
    checks.push({ body: { host: 'local', agent: 'codex' }, status: 'ready' })
    await check.click()
    await expect(dialog).toContainText('Codex CLI 로그인을 확인했어요. 모델은 확인하지 않았어요.')
    await manual.fill('another')
    await expect(check).toBeVisible()
    await field('대화 에이전트').selectOption('agy')
    await expect(field('모델')).toHaveValue('other:low')
    await button('저장').click()
    await expect(dialog).toHaveCount(0)
    const { settings } = await (await page.request.get(endpoint)).json()
    assert.deepEqual(settings.brain, { ...body, model: 'other:low' })
    assert.deepEqual(settings.session, { agent: 'agy', model: neon })
  }
)

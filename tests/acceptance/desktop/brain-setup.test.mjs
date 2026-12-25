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
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'

const usual = 'gemini-helium-high'
const neon = 'gemini-4-neon-high'
const standard = usual + '\tGemini Helium (High)\n'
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
    [installSecurity, installDesk, installDesktop, installCharacters, installAssistant, installShell],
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
  const opened = []
  await page.exposeFunction('openedPage', (name) => opened.push(name))
  await page.addInitScript(() => {
    window.aiboPC = { openPage: async (name) => (await window.openedPage(name), true) }
  })
  const registered = await page.request.post(origin + '/api/auth/register', {
    headers: { origin },
    data: { email: randomUUID() + '@example.invalid', name: '검수자', password: randomUUID() }
  })
  assert.equal(registered.status(), 200)
  const [workspace] = await (await page.request.get(origin + '/api/workspaces')).json()
  const endpoint = origin + '/api/workspaces/' + workspace.id + '/desktop'
  // Whether an agent would answer is scripted. A test may hold an answer back.
  const check = { asked: [], answer: () => 'ready' }
  await page.route(endpoint + '/brain/check', async (route) => {
    const body = route.request().postDataJSON()
    check.asked.push(body)
    const status = await check.answer(body)
    // The window may have stopped waiting for this one.
    await route.fulfill({ json: { status } }).catch(() => {})
  })
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const agent = (name) => dialog.getByRole('button', { name })
  const model = dialog.getByRole('combobox', { name: '모델', exact: true })
  const state = dialog.locator('.pc-state[data-state]')
  const settings = page.getByRole('button', { name: '아이보 설정', exact: true })
  const install = async (name, script) => {
    const next = join(data, 'next')
    await writeFile(next, script, { mode: 0o700 })
    await rename(next, join(data, name))
  }
  const models = (text) =>
    install(
      'agy',
      `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = models ] || exit 1
${text === null ? 'exit 1' : "printf '%s' '" + text + "'"}
`
    )
  const codex = () => codexWith(data, [['lab/project-2', 'Project 2']])
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const stored = async () => (await (await page.request.get(endpoint)).json()).settings
  const fits = async () =>
    assert(
      await dialog.evaluate((el) =>
        [el, ...el.querySelectorAll('.pc-settings, .d-stack, .pc-empty')].every(
          (part) => part.scrollWidth <= part.clientWidth + 1
        )
      )
    )
  if (installed) {
    await models(standard + alternate)
    await codex()
  }
  await machines(true)
  await page.goto(origin)
  await settings.waitFor()
  return {
    ...{ page, dialog, button, agent, model, state, settings, data, endpoint, origin },
    ...{ check, opened, models, codex, comeBack, stored, fits }
  }
}
const skip = { skip: process.platform === 'win32' }
const pressed = (locator) => expect(locator).toHaveAttribute('aria-pressed', 'true')

test(
  'somebody without an agent is told what to install, is connected on coming back, and a choice stays',
  skip,
  async (t) => {
    const env = await local(t)
    const { page, dialog, button, agent, state, settings, stored, fits, check, opened } = env
    await settings.click()
    await expect(dialog).toContainText('아이보가 쓸 에이전트가 필요해요')
    await expect(dialog).toContainText('AGY나 Codex')
    await fits()
    await agent(/^AGY/).click()
    await agent(/^Codex/).click()
    await expect.poll(() => opened).toEqual(['agy', 'codex'])
    await button('다시 찾기').click()
    await expect(dialog).toContainText('아직 없어요')
    assert.equal((await stored()).brain.agent, 'off')

    await env.models(standard)
    await env.codex()
    await env.comeBack()
    await pressed(agent(/^AGY/))
    await expect(state).toContainText('준비됐어요')
    assert.deepEqual(check.asked.at(-1), { agent: 'agy', host: 'local', model: usual })

    // Once something was connected, a deliberate choice outlives what is found.
    await button('연결 안 함').click()
    await pressed(button('연결 안 함'))
    await expect(state).toHaveCount(0)
    await expect.poll(async () => (await stored()).brain.agent).toBe('off')
    await page.reload()
    await settings.click()
    await pressed(button('연결 안 함'))
    await fits()

    await agent(/^Codex/).click()
    await pressed(agent(/^Codex/))
    await expect(state).toContainText('준비됐어요')
    assert.deepEqual(check.asked.at(-1), { agent: 'codex', host: 'local' })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.keyboard.press('Control+,')
    await pressed(agent(/^Codex/))
    await page.reload()
    await settings.click()
    await pressed(agent(/^Codex/))
    assert.equal((await stored()).brain.agent, 'codex')
  }
)

test(
  'a late answer about an earlier choice says nothing, and a lost login is named until it is back',
  skip,
  async (t) => {
    const { page, dialog, button, model, state, settings, check, comeBack } = await local(t, true)
    const late = Promise.withResolvers()
    check.answer = (body) => (body.model === usual ? late.promise : 'ready')
    await settings.click()
    await expect.poll(() => check.asked.length).toBe(1)
    await expect(state).toHaveCount(0)
    await expect(dialog).toContainText('확인 중…')
    await model.selectOption('other:low')
    await expect(state).toContainText('준비됐어요')
    late.resolve('login_required')
    await page.evaluate(() => new Promise((done) => setTimeout(done, 500)))
    await expect(state).toContainText('준비됐어요')
    await expect(dialog).not.toContainText('로그인해야')

    check.answer = () => 'login_required'
    await model.selectOption(usual)
    await expect(state).toContainText('AGY에 로그인해야 해요.')
    await expect(state).toContainText('터미널에서 이 명령을 실행하고 돌아와 주세요')
    await expect(button('agy login')).toBeVisible()
    check.answer = () => 'ready'
    await comeBack()
    await expect(state).toContainText('준비됐어요')
  }
)

test(
  'every choice works by keyboard, keeps the model of each agent and goes back when Core refuses it',
  skip,
  async (t) => {
    const env = await local(t, true)
    const { page, dialog, button, agent, model, state, data, endpoint, stored, fits, models } = env
    const notice = page.locator('.d-toast')
    await page.keyboard.press('Control+,')
    await expect(state).toContainText('준비됐어요')
    await model.press('End')
    await expect(model).toHaveValue('other:low')
    await expect.poll(async () => (await stored()).brain.model).toBe('other:low')
    await fits()
    await agent(/^Codex/).press('Enter')
    await pressed(agent(/^Codex/))
    await expect(model.locator('option')).toHaveText(['Codex 기본값', 'Project 2'])
    await model.press('End')
    await expect.poll(async () => (await stored()).brain.model).toBe('lab/project-2')
    await agent(/^AGY/).press('Space')
    await expect(model).toHaveValue('other:low')
    await agent(/^Codex/).press('Enter')
    await expect(model).toHaveValue('lab/project-2')
    await agent(/^AGY/).press('Enter')

    await model.selectOption(usual)
    await expect.poll(async () => (await stored()).brain.model).toBe(usual)
    await expect(state).toContainText('준비됐어요')
    // Core goes by what the agent said last, which may be newer than the list on screen.
    await expect(model.locator('option')).toHaveCount(2)
    await models(standard)
    await page.request.get(endpoint + '/models?host=local&agent=agy')
    await model.selectOption('other:low')
    await expect(notice).toContainText('선택한 모델이 설치된 에이전트의 목록에 없어요.')
    await expect(model).toHaveValue(usual)

    await unlink(join(data, 'codex'))
    await agent(/^Codex/).click()
    await expect(notice).toContainText('선택한 실행 위치에 에이전트가 없어요.')
    await pressed(agent(/^AGY/))
    assert.equal((await stored()).brain.agent, 'agy')

    // Only simulate the list entry. No operation may target a WSL distribution.
    const other = 'wsl:' + 'x'.repeat(96)
    await page.route(endpoint + '?refresh=1', async (route) => {
      const response = await route.fetch()
      const value = await response.json()
      value.machines.push({ id: other, name: other.slice(4) + ' (WSL)', agents: ['codex'], git: false })
      await route.fulfill({ response, json: value })
    })
    await button('작업 에이전트').press('Enter')
    await button('다시 찾기').press('Enter')
    await agent(/^Codex.*WSL/).click()
    await expect(notice).toContainText('설치 위치와 에이전트를 다시 확인하세요.')
    await pressed(agent(/^AGY/))
    await fits()
    assert.equal((await stored()).preferredHost, 'local')

    // Somebody chose this earlier, and now the list cannot be had.
    await models(neon + '\tGemini Neon (High)\n')
    await page.request.get(endpoint + '/models?host=local&agent=agy')
    const saved = await page.request.put(endpoint, {
      headers: { origin: env.origin },
      data: {
        character: 'amadeus',
        settings: { ...(await stored()), brain: { agent: 'agy', host: 'local', model: neon } }
      }
    })
    assert.equal(saved.status(), 200)
    await models(null)
    await page.reload()
    await env.settings.press('Enter')
    await expect(model.locator('option:checked')).toHaveText('Gemini Neon (High)')
    await expect(dialog).toContainText('모델을 불러오지 못했어요.')
    await fits()
    await models(standard + neon + '\tGemini Neon (High)\n')
    await button('다시 불러오기').press('Enter')
    await expect(model.locator('option')).toHaveCount(2)
    await expect(model).toHaveValue(neon)
    await expect(dialog).not.toContainText('불러오지 못했어요')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
)

test('the plus menu starts what is installed, with the model chosen for work', skip, async (t) => {
  const { page, button, model, settings, stored } = await local(t, true)
  await settings.click()
  await button('작업 에이전트').click()
  await model.selectOption('other:low')
  await expect.poll(async () => (await stored()).session.model).toBe('other:low')
  await page.keyboard.press('Escape')
  // This account was not made by the PC app, so it has no first project yet.
  await page.locator('.d-welcome button').click()
  await page.getByLabel('프로젝트 이름', { exact: true }).fill('작업')
  await page.keyboard.press('Enter')
  await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
  // The chosen model is for the usual agent, any other takes its own default.
  for (const [name, launch] of [
    ['AGY', { agent: 'agy', model: 'other:low' }],
    ['Codex', { agent: 'codex' }]
  ]) {
    await page.getByTitle('새 탭', { exact: true }).click()
    const [tabs] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/tabs') && r.request().method() === 'PUT'),
      page.getByRole('button', { name, exact: true }).click()
    ])
    assert.equal(tabs.status(), 200)
    assert.deepEqual((await tabs.json()).tabs.at(-1).launch, launch)
  }
})

test('the switch for the phone stands at the end of its line', skip, async (t) => {
  const { page, dialog, settings, origin } = await local(t)
  const phones = [
    { id: 'a', name: 'iPhone', seenAt: new Date().toISOString(), here: true, notified: true }
  ]
  await page.route(origin + '/api/phone', (route) =>
    route.fulfill({
      json: { on: true, stay: true, address: 'pc.example.ts.net', near: 1, phones, knocks: [] }
    })
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await settings.click()
  await dialog.getByRole('button', { name: '휴대폰', exact: true }).click()
  const [words, stay] = await Promise.all(
    [dialog.getByText('창을 닫아도 휴대폰에서 계속 쓰기'), dialog.getByRole('switch')].map((one) =>
      one.boundingBox()
    )
  )
  const middle = ({ y, height }) => y + height / 2
  assert(Math.abs(middle(words) - middle(stay)) < 2, JSON.stringify([words, stay]))
  assert(stay.x > words.x + words.width, 'The switch stands under what it is for')
})

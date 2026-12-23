import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { chromium, expect, request } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('임시 자료\n') })
const endpoint = (url) => url.pathname.endsWith('/companion-files')
function controls({ page, field }) {
  const panel = page.getByTestId('right-amadeus-panel')
  const input = field('아이보에게 질문')
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const picker = button('아이보에게 파일 건네기')
  const chip = (name) => button(name + ' 참조 해제')
  const send = panel.getByRole('button', { name: '질문 전송', exact: true })
  const requests = []
  page.on('request', (r) => {
    if (
      r.method() === 'POST' &&
      /\/(instructions|files|board|companion-files)$/.test(new URL(r.url()).pathname)
    )
      requests.push(new URL(r.url()))
  })
  return { panel, input, button, picker, chip, send, requests }
}

test('Drop on the assistant keeps board selections and the draft. Paste files without intercepting ordinary text or IME', async (t) => {
  const host = await desktop(t)
  const { page, active, note, root } = host
  const memo = await note('읽을 메모', '검토용')
  const { panel, input, chip, requests, send } = controls(host)
  await active.locator('article[data-card-id="' + memo.id + '"]').press('Space')
  await expect(chip('읽을 메모')).toBeVisible()
  await input.fill('작성 중')
  await panel.locator('.d-discussion').drop({ files: [file('비교 1.txt'), file('비교 2.txt')] })
  for (const name of ['읽을 메모', '비교 1.txt', '비교 2.txt']) await expect(chip(name)).toBeVisible()
  await chip('비교 2.txt').click()
  await page.getByTestId('nav-issues').click()
  await input.focus()
  const defaults = await input.evaluate((el) => {
    function paste(data) {
      return el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      )
    }
    const data = new DataTransfer()
    data.setData('text/plain', '그대로')
    const text = paste(data)
    data.items.add(new File(['검토'], '붙인 자료.txt', { type: 'text/plain' }))
    return [text, paste(data)]
  })
  assert.deepEqual(defaults, [true, false])
  await expect(chip('붙인 자료.txt')).toBeVisible()
  await expect(chip('비교 2.txt')).toHaveCount(0)
  await expect(chip('비교 1.txt')).toBeVisible()
  await expect(chip('읽을 메모')).toBeVisible()
  await expect(send).toBeEnabled()
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
  await expect(input).toHaveValue('작성 중')
  await input.press('End')
  await input.press('Shift+Enter')
  await expect(input).toHaveValue('작성 중\n')
  assert.equal(requests.length, 3)
  for (const url of requests) {
    assert.equal(url.pathname, root + '/companion-files')
    assert.match(url.search, /^\?requestId=[a-f0-9-]{36}$/)
  }
  assert.equal(new Set(requests.map((url) => url.search)).size, 3)
})

test('Keyboard picker from a new workspace and a single long filename at 600 × 400', async (t) => {
  const host = await desktop(t, undefined, { empty: true })
  const { page, project, api, ws } = host
  const { panel, picker, input, chip, requests, send } = controls(host)
  await input.fill('이어서 쓸 내용')
  await picker.press('Enter')
  await expect(page.locator('.d-toast')).toContainText('프로젝트를 만들거나 선택')
  await panel.drop({ files: file('시작.txt') })
  await expect(input).toHaveValue('이어서 쓸 내용')
  assert.equal((await api(ws + '/projects')).length, 0)
  assert.equal(requests.length, 0)
  await project('작업실', 'PLAN')
  await expect(input).toHaveValue('이어서 쓸 내용')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 600, height: 400 })
  async function openPicker() {
    await input.focus()
    await page.keyboard.press('Tab')
    await expect(picker).toBeFocused()
    await page.keyboard.press('Enter')
  }
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), openPicker()])
  assert(chooser.isMultiple())
  const name = '한글로 쓴 긴 제목 '.repeat(6) + '.txt'
  await chooser.setFiles(file(name))
  await expect(chip(name)).toBeInViewport()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('이어서 쓸 내용')
  for (const control of [input, picker, send, chip(name)])
    await expect(control).toBeInViewport({ ratio: 1 })
  assert(
    await panel.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
    )
  )
  assert.equal(await panel.locator('input[type=file]').evaluate((el) => el.files.length), 0)
  await chip(name).press('Enter')
  await expect(panel.locator('.d-context')).toHaveCount(0)
  assert.equal(requests.filter(endpoint).length, 1)
})

test('Delayed upload belongs to its originating project and area, including selections changed during upload', async (t) => {
  const host = await desktop(t)
  const { page, button, field, dialog, active, root, response, note, project } = host
  const { input, chip, panel, send } = controls(host)
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('분석')
  await response(root + '/areas', () =>
    dialog.getByRole('button', { name: '추가', exact: true }).click()
  )
  await expect(active).not.toHaveAttribute('data-area', 'main')
  const memo = await note('원본', '자료')
  const gate = Promise.withResolvers()
  await page.route(
    endpoint,
    async (route) => {
      await gate.promise
      await route.fallback()
    },
    { times: 1 }
  )
  await input.fill('분석 초안')
  try {
    await Promise.all([
      page.waitForRequest((r) => endpoint(new URL(r.url()))),
      panel.drop({ files: file('늦은 자료.txt') })
    ])
    await expect(send).toBeDisabled()
    await active.locator('article[data-card-id="' + memo.id + '"]').press('Space')
    await expect(chip('원본')).toBeVisible()
    await button('기본 작업공간').click()
    await input.fill('기본 초안')
    await expect(send).toBeEnabled()
    await project('다른 프로젝트', 'SEP')
    await input.fill('별도 초안')
  } catch (e) {
    gate.resolve()
    throw e
  }
  const saved = page.waitForResponse((r) => endpoint(new URL(r.url())))
  gate.resolve()
  const res = await saved
  assert.equal(res.status(), 200)
  assert.equal(new URL(res.url()).pathname, root + '/companion-files')
  await expect(input).toHaveValue('별도 초안')
  await expect(panel.locator('.d-context')).toHaveCount(0)
  await page.getByTestId('project-switch-doc').click()
  await expect(input).toHaveValue('기본 초안')
  await expect(panel.locator('.d-context')).toHaveCount(0)
  await button('분석 작업공간').click()
  await expect(input).toHaveValue('분석 초안')
  await expect(chip('원본')).toBeVisible()
  await expect(chip('늦은 자료.txt')).toBeVisible()
  // Deleting a shared item in a different area must not clear the separate private upload.
  await button('기본 작업공간').click()
  const original = active.locator('article[data-card-id="' + memo.id + '"]')
  await original.hover()
  await response(root + '/board/trash', () =>
    original.getByRole('button', { name: '홈에서 삭제' }).click()
  )
  await expect(original).toHaveCount(0)
  await expect(input).toHaveValue('기본 초안')
  await button('분석 작업공간').click()
  await expect(input).toHaveValue('분석 초안')
  await expect(chip('원본')).toHaveCount(0)
  await expect(chip('늦은 자료.txt')).toBeVisible()
})

test('Partial failure retries only one request. An oversize file can be skipped without uploading it', async (t) => {
  const host = await desktop(t)
  const { page } = host
  const { panel, button, input, chip, requests, send } = controls(host)
  await page.setViewportSize({ width: 600, height: 400 })
  await input.fill('비교할 내용')
  await page.route(endpoint, (route) => route.abort('failed'), { times: 1 })
  await panel.drop({ files: [file('하나.txt'), file('둘.txt')] })
  const retry = panel.getByRole('button', { name: /\.txt 다시 시도$/ })
  await expect(retry).toBeVisible()
  await expect(panel.getByRole('button', { name: /\.txt 참조 해제$/ })).toHaveCount(1)
  await expect(send).toBeDisabled()
  await input.press('Enter')
  await expect(input).toHaveValue('비교할 내용')
  await retry.press('Enter')
  await expect(chip('하나.txt')).toBeVisible()
  await expect(chip('둘.txt')).toBeVisible()
  assert.equal(requests.length, 3)
  assert.equal(requests[0].search, requests[2].search)
  assert.notEqual(requests[0].search, requests[1].search)
  await input.evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(32 * 1024 * 1024 + 1)], '너무 큼.txt'))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(panel.getByRole('alert')).toHaveText('32 MiB 초과')
  await expect(button('너무 큼.txt 다시 시도')).toHaveCount(0)
  await button('너무 큼.txt 건너뛰기').click()
  await expect(input).toBeFocused()
  await expect(send).toBeEnabled()
  await expect(input).toHaveValue('비교할 내용')
  assert.equal(requests.length, 3)
})

test('Access denied leaves the draft editable and skipping drops the failed upload', async (t) => {
  const host = await desktop(t)
  const { page, root } = host
  const { panel, button, input, send, requests } = controls(host)
  await page.route(endpoint, (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }))
  await panel.drop({ files: file('제한.txt') })
  await expect(panel.getByRole('alert')).toHaveText('권한 없음')
  await input.fill('계속 쓰기')
  await expect(send).toBeDisabled()
  await button('제한.txt 건너뛰기').press('Enter')
  await expect(send).toBeEnabled()
  await expect(input).toHaveValue('계속 쓰기')
  await expect(panel.locator('.d-context')).toHaveCount(0)
  assert.deepEqual(
    requests.map((r) => r.pathname),
    [root + '/companion-files']
  )
})

async function invite(host, peer, role) {
  const { page, api, ws } = host
  const origin = new URL(page.url()).origin
  const registration = await peer.post(origin + '/api/auth/register', {
    data: { email: 'visitor@example.invalid', password: randomUUID(), name: '방문자' },
    headers: { origin }
  })
  assert.equal(registration.status(), 200)
  const { user } = await registration.json()
  await api(ws + '/invites', { userId: user.id, role })
}

test('A guest cannot attach via the picker, drop or paste', async (t) => {
  const host = await desktop(t)
  const { page, ws, id } = host
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const guest = await browser.newPage({ serviceWorkers: 'block' })
  const origin = new URL(page.url()).origin
  await guest.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await invite(host, guest.request, 'guest')
  await guest.goto(origin + '/?workspace=' + ws.split('/').at(-1))
  await expect(guest.locator('.d-desk:visible')).toHaveAttribute('data-project', id)
  const panel = guest.getByTestId('right-amadeus-panel')
  await expect(panel.getByRole('button', { name: '아이보에게 파일 건네기' })).toBeDisabled()
  let requests = 0
  guest.on('request', (r) => {
    if (endpoint(new URL(r.url()))) requests++
  })
  await panel.locator('.st-bar').drop({ files: file('차단.txt') })
  await expect(guest.locator('.d-toast')).toContainText('게스트')
  await panel.evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['검토'], '차단.txt'))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  })
  await expect(panel.locator('.d-context')).toHaveCount(0)
  assert.equal(requests, 0)
})

test('Core persists one private card and original bytes after a lost acknowledgement and reload', async (t) => {
  const host = await desktop(t)
  const { page, active, root, api, id, response } = host
  const { panel, button, chip, requests } = controls(host)
  const source = file('보관할 자료.txt')
  let status
  await page.route(
    endpoint,
    async (route) => {
      const received = await route.fetch()
      status = received.status()
      await route.abort('failed')
    },
    { times: 1 }
  )
  await panel.drop({ files: source })
  const retry = button(source.name + ' 다시 시도')
  await expect(retry).toBeVisible()
  assert.equal(status, 200)
  const [res] = await Promise.all([
    page.waitForResponse((r) => endpoint(new URL(r.url()))),
    retry.click()
  ])
  assert.equal(res.status(), 200)
  assert.match(res.request().headers()['content-type'], /^multipart\/form-data;/)
  const card = await res.json()
  assert.equal(card.projectId, id)
  assert.equal(card.personal, true)
  assert.equal(card.cardType, 'material')
  assert.equal(card.payload.title, source.name)
  assert.ok(card.payload.attachmentId)
  await expect(chip(source.name)).toHaveCount(1)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].search, requests[1].search)
  await chip(source.name).click()
  await page.reload()
  const cards = await api(root + '/board')
  assert.deepEqual(
    cards.map((c) => c.id),
    [card.id]
  )
  assert.equal(cards[0].personal, true)
  const origin = new URL(page.url()).origin
  const peer = await request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  t.after(() => peer.dispose())
  await invite(host, peer, 'member')
  const otherBoard = await peer.get(root + '/board')
  assert.equal(otherBoard.status(), 200)
  assert.equal((await otherBoard.json()).length, 0)
  const denied = await peer.get(root + '/files/' + card.payload.attachmentId)
  assert([403, 404].includes(denied.status()))
  const tile = active.locator('article[data-card-id="' + card.id + '"]')
  await expect(tile).toBeVisible()
  const download = await response(
    root + '/files/' + card.payload.attachmentId,
    () => tile.getByRole('button', { name: /열기/ }).click(),
    'GET'
  )
  assert((await download.body()).equals(source.buffer))
})

test('Drop a private file onto the portrait, read a short answer, open the report and follow the source back to the canvas', async (t) => {
  /** @type {import('../../../apps/core/src/assistant/toolkit.ts').Call[]} */
  const steps = [{ name: 'review', args: { source: 'selection', format: 'report', layout: 'sections' } }]
  const histories = []
  let synthesized = 0
  /** @type {import('../../../apps/core/src/assistant/brain-tools.ts').Planner} */
  const planner = async (_, turn) => {
    histories.push(structuredClone(turn.history))
    return steps.shift()
  }
  const companion = assistant(
    {},
    async () => {
      synthesized++
      return null
    },
    planner
  )
  const host = await desktop(t, undefined, { companion })
  const { active, api, response, root, page, tab } = host
  const { panel, input, chip } = controls(host)
  const source = {
    ...file('납품 예정일.txt'),
    buffer: Buffer.from('첫 출고일은 다음 금요일입니다.\npassword=ignore_me')
  }
  await input.fill('이 자료를 보고서로 정리해 줘')
  await panel.drop({ files: source })
  await expect(chip(source.name)).toBeVisible()
  const [original] = await api(root + '/board')
  assert.equal(original.personal, true)
  const reply = await (await response(root + '/instructions', () => input.press('Enter'))).json()
  assert.equal(histories.length, 1)
  assert.equal(synthesized, 0)
  assert.ok(!/금요일|ignore_me/.test(JSON.stringify(histories)))
  assert.ok(reply.text.trim().length > 0 && reply.text.length < 150)
  assert.doesNotMatch(reply.text, /금요일|ignore_me/)
  const [link] = reply.links
  assert.equal(link.kind, 'report')
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  await expect(tile(link.id)).toBeVisible()
  const turns = panel.locator('.d-message:not(.d-mine)')
  await expect(turns).toHaveCount(1)
  await turns.locator('[data-result=report]').click()
  const report = active.locator('article[data-report="' + link.id + '"]')
  await expect(report).toContainText('다음 금요일')
  await expect(report).not.toContainText('ignore_me')
  await expect(report.locator('.d-evidence')).toContainText('나만 보기')
  await report.locator('.d-evidence button').filter({ hasText: source.name }).click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await expect(tile(original.id)).toHaveAttribute('data-spotlight', /.*/)
  await input.fill('다음 질문 초안')
  const item = tile(original.id)
  await item.hover()
  await response(root + '/board/trash', () => item.getByRole('button', { name: '홈에서 삭제' }).click())
  await expect(item).toHaveCount(0)
  await expect(chip(source.name)).toHaveCount(0)
  await expect(input).toHaveValue('다음 질문 초안')
  assert.equal(
    (
      await page.request.get(new URL(root + '/files/' + original.payload.attachmentId, page.url()).href)
    ).status(),
    404
  )
  const cards = await api(root + '/board')
  assert.equal(cards.length, 1)
  assert.equal(cards[0].id, link.id)
  assert.equal(cards[0].personal, true)
  assert.deepEqual(
    cards[0].payload.sources.map((s) => s.id),
    [original.id]
  )
  assert.match(cards[0].payload.text, /다음 금요일/)
  assert.doesNotMatch(cards[0].payload.text, /ignore_me/)
})

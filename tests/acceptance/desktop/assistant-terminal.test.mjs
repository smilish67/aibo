import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

// Without WebGL the terminal draws its rows as text that a test can read.
const screen = (page) => page.locator('.xterm-rows')
const shell = () => ({
  id: randomUUID(),
  kind: 'terminal',
  title: '터미널',
  launch: { agent: 'shell' }
})

async function scenario(t, local = true) {
  // Auth, project, area and tab persistence use the real isolated Core. No
  // assistant endpoint or native bridge is installed in this fixture.
  const env = await desktop(t, undefined, { companion: async () => {} })
  const { page, api, root, field, button, response, tab } = env
  const opened = []
  let writes = 0
  if (local) {
    await page.exposeFunction('recordOpen', (target) => opened.push(target))
    await page.exposeFunction('recordWrite', () => writes++)
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.documentElement) return
        document.documentElement.dataset.aiboEdition = 'local'
        observer.disconnect()
      })
      observer.observe(document, { childList: true })
      const context = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === 'webgl2' ? null : context.call(this, kind, ...rest)
      }
      window.aiboTerminal = {
        open(target, cols, rows, receive) {
          window.recordOpen(target)
          receive({ type: 'ready' })
          receive({ type: 'data', data: 'ready>' })
          return { write: () => window.recordWrite(), resize() {}, ack() {}, close() {} }
        }
      }
    })
    await page.reload()
    await tab('보드').waitFor()
  }
  t.after(() => assert.equal(writes, 0))
  const input = field('아이보에게 질문')
  async function save(item) {
    const space = await api(root + '/tabs')
    space.tabs.push(item)
    space.activeTabId = item.id
    await api(root + '/tabs', space, 'PUT')
  }
  async function ask(item, { startShell = false, pointer = false } = {}) {
    await page.route(
      '**' + root + '/instructions',
      async (route) => {
        const id = await route.request().headerValue('x-aibo-turn')
        const frame = { type: 'tab', tabId: item.id, ...(startShell ? { startShell } : {}) }
        await route.fulfill({
          contentType: 'application/x-ndjson',
          body: [frame, frame, { type: 'result', result: { id, text: '확인했어요.' } }]
            .map((event) => JSON.stringify(event) + '\n')
            .join('')
        })
      },
      { times: 1 }
    )
    await input.fill('작업 위치를 보여 줘')
    await response(root + '/instructions', () =>
      pointer ? button('질문 전송').click() : input.press('Enter')
    )
  }
  return { ...env, input, opened, save, ask }
}

test('600×400 · a live local shell opens once without taking the composer. Undo and reload stay idle', async (t) => {
  const { page, id, tab, button, root, api, response, ask, save, input, opened } = await scenario(t)
  await page.setViewportSize({ width: 600, height: 400 })
  const item = shell()
  await save(item)
  await ask(item, { startShell: true })
  await expect(tab(item.title)).toHaveAttribute('aria-selected', 'true')
  await expect(screen(page)).toContainText('ready>')
  await expect(input).toBeFocused()
  await page.keyboard.type('draft')
  await expect(input).toHaveValue('draft')
  await expect(page.getByTestId('right-amadeus-panel')).toBeVisible()
  await response(root + '/tabs', () => page.keyboard.press('Control+w'), 'PUT')
  await response(root + '/tabs', () => button('실행 취소').click(), 'PUT')
  await expect(screen(page)).toContainText('ready>')
  assert.equal(opened.length, 2)
  assert.deepEqual(opened[0], { projectId: id, areaId: 'main', tabId: item.id })
  assert.deepEqual(await api(root + '/board'), [])
})

test('A shown shell is ready at once. Denied and stale lookups cannot switch tabs', async (t) => {
  const { page, tab, ask, save, input, opened, root, response } = await scenario(t)
  const item = shell()
  await save(item)
  await ask(item)
  await expect(screen(page)).toContainText('ready>')
  await expect(input).toBeFocused()
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  assert.equal(opened.length, 1)
  const next = shell()
  await save(next)
  await page.route(
    '**' + root + '/tabs',
    (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }),
    { times: 1 }
  )
  await ask(next, { startShell: true })
  await expect(page.getByText('이 작업에 대한 권한이 없어요.')).toBeVisible()
  const agent = { ...shell(), launch: { agent: 'codex' } }
  await save(agent)
  await ask(agent, { startShell: true })
  await expect(page.getByText('터미널이 바뀌었어요. 목록을 다시 확인해 주세요.')).toBeVisible()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  assert.equal(opened.length, 1)
})

test('A delayed tab lookup cannot start a shell after switching work areas and returning', async (t) => {
  const { page, active, field, button, dialog, root, response, save, ask, opened, tab } =
    await scenario(t)
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교정')
  await response(root + '/areas', () =>
    dialog.getByRole('button', { name: '추가', exact: true }).click()
  )
  await button('기본 작업공간').click()
  await expect(active).toHaveAttribute('data-area', 'main')
  const item = shell()
  await save(item)
  const hold = Promise.withResolvers()
  await page.route(
    '**' + root + '/tabs',
    async (route) => {
      const saved = await route.fetch()
      await hold.promise
      await route.fulfill({ response: saved })
    },
    { times: 1 }
  )
  try {
    await Promise.all([page.waitForRequest('**' + root + '/tabs'), ask(item, { startShell: true })])
    await button('교정 작업공간').click()
    await expect(active).not.toHaveAttribute('data-area', 'main')
    await response(root + '/tabs', () => hold.resolve(), 'GET')
    await button('기본 작업공간').click()
    await expect(active).toHaveAttribute('data-area', 'main')
    await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
    await expect(tab(item.title)).toHaveCount(0)
    assert.deepEqual(opened, [])
  } finally {
    hold.resolve()
  }
})

test('Opening a terminal never takes a draft that is being typed', async (t) => {
  const { page, save, ask, input, tab } = await scenario(t)
  const item = shell()
  await save(item)
  await ask(item, { startShell: true })
  await expect(tab(item.title)).toHaveAttribute('aria-selected', 'true')
  await input.pressSequentially('다음 질문')
  await expect(screen(page)).toContainText('ready>')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('다음 질문')
})

test('Paired relay follows the saved session by pointer, without creating a session or sending input', async (t) => {
  const { page, tab, field, api, root, ask, save, response } = await scenario(t, false)
  const session = { id: randomUUID(), title: '교정' }
  const item = { id: randomUUID(), title: '터미널', kind: 'terminal', resourceId: session.id }
  const base = root + '/terminal/sessions'
  const unexpected = []
  await page.route('**/terminal/sessions**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() !== 'GET' || ![base, base + '/' + session.id].includes(path)) {
      unexpected.push(req.method())
      return route.abort()
    }
    return route.fulfill({ json: path === base ? [session] : { text: 'ready>', cursor: '1' } })
  })
  await save(item)
  await ask(item, { pointer: true })
  await expect(tab(item.title)).toHaveAttribute('aria-selected', 'true')
  await expect(field('터미널 세션')).toHaveValue(session.id)
  await expect(page.locator('.d-terminal pre')).toContainText('ready>')
  await field('명령 입력').fill('draft')
  await response(root + '/tabs', () => ask(item), 'GET')
  await expect(field('아이보에게 질문')).toBeFocused()
  await expect(field('명령 입력')).toHaveValue('draft')
  await expect(tab(item.title)).toHaveCount(1)
  assert.deepEqual(unexpected, [])
  assert.deepEqual(await api(root + '/board'), [])
})

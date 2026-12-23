import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { networkInterfaces } from 'node:os'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import electron from 'electron'
import { instruction } from './instruction.mjs'

const origin = 'http://127.0.0.1:4310'
const update = '검토할 자료를 열게요.'

/** A page of the web on this computer, which is all the network there is. */
async function serve(t, html) {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(html)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port + '/'
}

// Only the model endpoint is synthetic. It has the server look at a page its own browser may open,
// which leaves a session on the canvas, and needs the result of that before it answers. What the
// person said is neither inspected nor recorded.
async function startModel(t, page) {
  const call = {
    id: randomUUID(),
    type: 'function',
    function: { name: 'open', arguments: JSON.stringify({ thing: page }) }
  }
  const responses = [
    { message: { content: update, tool_calls: [call] }, finish_reason: 'tool_calls' },
    { message: { content: '검토할 곳을 알려 주세요.' }, finish_reason: 'stop' }
  ]
  const observations = []
  const server = createServer(async (req, res) => {
    const choice = responses.shift()
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if (choice?.finish_reason === 'stop') {
        const { tool_call_id, content } = JSON.parse(Buffer.concat(chunks)).messages.at(-1)
        observations.push([tool_call_id, JSON.parse(content).status])
      }
      if (!choice) throw Error()
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ choices: [choice] }))
    } catch {
      observations.push(['unexpected request'])
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    done: () => assert.deepEqual(observations, [[call.id, 'displayed']])
  }
}

async function startCore(t) {
  const materials = await serve(t, '<title>자료</title><p>검토할 자료</p>')
  const model = await startModel(t, materials)
  const core = spawn(process.execPath, ['--import', 'tsx', 'apps/core/src/main.ts'], {
    cwd: '../../..',
    stdio: 'ignore',
    env: {
      ...process.env,
      AIBO_MODEL_URL: model.url,
      AIBO_MODEL: 'desktop-fixture',
      AIBO_BROWSER_ORIGINS: new URL(materials).origin,
      DATABASE_URL: 'sqlite:' + join(process.env.HOME, 'core.sqlite'),
      DATA_ROOT: join(process.env.HOME, 'data')
    }
  })
  t.after(async () => {
    if (core.exitCode === null && core.kill()) await once(core, 'exit')
  })
  for (let i = 0; i < 100 && core.exitCode === null; i++) {
    if (
      await fetch(origin + '/health').then(
        (r) => r.ok,
        () => false
      )
    )
      return { ...model, stop: () => (core.kill(), once(core, 'exit')) }
    await delay(100)
  }
  throw Error('Disposable Core did not start')
}

test('T3.1 / T3.3 · production desktop in isolated Electron', { timeout: 80000 }, async (t) => {
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
  assert.match(process.env.HOME, /^\/tmp\/aibo-native\.[a-zA-Z0-9]+$/)
  const launchHost = () =>
    _electron.launch({
      executablePath: electron,
      args: ['--ozone-platform=x11', '--disable-gpu', '--use-fake-device-for-media-stream', '.'],
      chromiumSandbox: true,
      timeout: 15000
    })
  const host = await launchHost()
  const child = host.process()
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) await host.close()
  })
  host.context().setDefaultTimeout(8000)
  const page = await host.firstWindow()
  // Nobody has chosen a language on this computer yet.
  const retry = page.getByText('Try again', { exact: true })
  await retry.waitFor()
  const profile = await host.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(profile, join(process.env.HOME, '.config', 'Aibo'))
  const model = await startCore(t)
  const password = randomUUID(),
    email = 'native@example.invalid'
  const seed = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin },
    body: JSON.stringify({ email, password, name: '검수자' })
  })
  assert.equal(seed.status, 200)
  await retry.click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const title = (name) => page.getByTitle(name, { exact: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const tabs = () => page.getByRole('tab').allTextContents()
  const desk = page.locator('.d-desk:visible')
  await button('Log in').waitFor()
  await button('한국어').click()
  await button('로그인').waitFor()
  await page.locator('input[name=email]').fill(email)
  await page
    .locator('input[name=password]')
    .fill(password)
    .catch(() => {
      throw Error('Login unavailable')
    })
  await button('로그인').click()
  await page.locator('.d-network.online').waitFor()
  assert.equal(page.url(), origin + '/')
  assert(await page.evaluate(() => !window.require && !window.process && !window.electron))
  assert(await host.evaluate(({ app }) => !app.commandLine.hasSwitch('no-sandbox')))
  assert.equal(
    await page.evaluate(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true })
        stream.getTracks().forEach((track) => track.stop())
        return 'granted'
      } catch (error) {
        return error.name
      }
    }),
    'NotAllowedError'
  )
  const audioTracks = () =>
    page.evaluate(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((track) => track.stop())
      return stream.getAudioTracks().length
    })
  assert.equal(await audioTracks(), 1)
  t.diagnostic('Core offline → retry → authenticated Core with WebSocket and synthetic microphone')

  async function project(name, key) {
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    await field('프로젝트 이름').fill(name)
    await page.getByText('고급 옵션', { exact: true }).click()
    await field('이슈 키').fill(key)
    await button('만들기').click()
    await page.locator('.d-rail [aria-current=true]').getByText(name).waitFor()
    await desk.locator('editor-host').waitFor({ state: 'attached' })
    assert.deepEqual(await tabs(), ['보드'])
  }
  async function addTab(kind) {
    await desk.getByTitle('새 탭').click()
    await page.getByRole('dialog').getByRole('button', { name: kind, exact: true }).click()
    await tab(kind).waitFor()
  }
  await project('기록실', 'DOC')
  await addTab('웹 브라우저')
  const local = await serve(t, '<p>Preview</p>')
  await field('웹 주소').fill(local)
  await field('웹 주소').press('Enter')
  const frame = desk.frameLocator('iframe')
  await frame.getByText('Preview').waitFor()
  assert(await frame.locator('body').evaluate(() => !window.require && !window.process))
  await page.evaluate((url) => {
    window.open(url, '_blank')
  }, local)
  await field('웹 주소').fill('기록실 초안')
  await project('설계실', 'UX')
  await addTab('웹 브라우저')
  await field('웹 주소').fill('설계실 초안')
  await title('기록실').click()
  assert.equal(await field('웹 주소').inputValue(), '기록실 초안')
  assert.deepEqual(await tabs(), ['보드', '127.0.0.1'])
  await title('설계실').click()
  assert.equal(await field('웹 주소').inputValue(), '설계실 초안')
  assert.deepEqual(await tabs(), ['보드', '웹 브라우저'])
  const projectId = await desk.getAttribute('data-project')
  assert.equal(host.windows().length, 1)
  await title('메뉴 접기').click()
  assert.equal((await page.locator('.d-rail').boundingBox()).width, 54)
  const panel = await page.locator('.d-assistant').elementHandle()
  for (const name of ['받은 편지함', '이슈', '채널', '아르카디아', '전역 앱', '캐릭터제작소']) {
    await title(name).click()
    const scene = page.locator('.d-global')
    await page.locator('.d-global[aria-label="' + name + '"]').waitFor()
    assert.equal(await scene.getAttribute('aria-label'), name)
    assert.deepEqual(await scene.boundingBox(), await page.locator('.d-stage').boundingBox())
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert(await panel.isVisible())
    assert.equal(await desk.count(), 0)
    await page.keyboard.press('Escape')
    assert.equal(await field('웹 주소').inputValue(), '설계실 초안')
    assert.equal(await desk.getAttribute('data-project'), projectId)
  }
  t.diagnostic(
    'T3.1 · two project drafts, sandboxed loopback web preview, 54 px rail, six globals, same assistant, Escape'
  )

  await tab('보드').click()
  const file = { name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('최신 본문') }
  await desk.locator('.d-board').drop({ files: file })
  await desk.getByRole('article', { name: file.name }).getByRole('button', { name: /열기/ }).click()
  const viewer = desk.locator('.d-view')
  await viewer.getByText('최신 본문').waitFor()
  await button('변경점 보기').click()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    button('비교 원본 선택').click()
  ])
  await chooser.setFiles({ ...file, name: 'before.txt', buffer: Buffer.from('이전 본문') })
  await viewer.getByText('- 이전 본문', { exact: true }).waitFor()
  await viewer.getByText('+ 최신 본문', { exact: true }).waitFor()
  assert.deepEqual(await tabs(), ['보드', '웹 브라우저', file.name])
  await button('변경점 보기').click()
  await tab('보드').click()
  await button('메모').click()
  await field('메모 내용').fill('검토 자료\n검토할 내용')
  await button('추가').click()
  await desk.getByRole('article', { name: '검토 자료' }).waitFor()

  async function read(path) {
    const res = await page.request.get(origin + path)
    assert.equal(res.status(), 200, path)
    return res.json()
  }
  const [workspace] = await read('/api/workspaces')
  const root = '/api/workspaces/' + workspace.id + '/projects/' + projectId
  async function submit(path, action, method = 'POST') {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url() === origin + root + path && r.request().method() === method),
      action()
    ])
    assert.equal(res.status(), 200, path)
    return path === '/instructions' ? instruction(res) : res.json()
  }
  const chat = field('아이보에게 질문')
  await chat.fill('검토할 자료 좀 보여 줘')
  const { progress } = await submit('/instructions', () => chat.press('Enter'))
  model.done()
  // She says what she is about to do before she does it.
  assert.equal(progress.find((frame) => frame.type === 'speak')?.text, update)
  const anchors = await read(root + '/anchors')
  assert.equal(anchors.length, 1)
  const [anchor] = anchors
  const [pageId] = anchor.ownedTabIds
  assert.equal(anchor.ownedTabIds.length, 1)
  // The page is in front of the person, and its session stands on the canvas.
  await page.getByRole('tab', { name: '127.0.0.1', exact: true, selected: true }).waitFor()
  await tab('보드').click()
  assert.match(anchor.colorAccent, /^#[a-f0-9]{6}$/i)
  const rgb = anchor.colorAccent
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16))
  const color = 'rgb(' + rgb.join(', ') + ')'
  const card = desk.locator('article[data-anchor="' + anchor.id + '"]')
  assert.equal(
    await card.evaluate((el) => getComputedStyle(el).getPropertyValue('--accent')),
    anchor.colorAccent
  )
  await card.locator('[data-action=open]').click()
  const dialog = page.getByRole('dialog', { name: anchor.title })
  async function openOwned(name) {
    const pick = dialog.getByRole('button', { name, exact: true })
    const space = await submit('/tabs', () => pick.click(), 'PUT')
    const current = space.tabs.find((item) => item.id === space.activeTabId)
    assert.equal(current.title, name)
    assert.equal(current.anchorId, anchor.id)
    // The owner's colour arrives with the session list, shortly after the tab.
    const accent = () =>
      desk
        .locator('.d-tab', { has: page.locator('[aria-selected=true]') })
        .evaluate((el) => getComputedStyle(el).getPropertyValue('--owner'))
    for (let i = 0; i < 40 && (await accent()) !== anchor.colorAccent; i++) await page.waitForTimeout(50)
    assert.equal(await accent(), anchor.colorAccent)
    return current.id
  }
  const webId = await openOwned('웹 브라우저')
  await button(anchor.title).click()
  const noteId = await openOwned('검토 자료')
  const owned = tab('검토 자료')
  const path = '/anchors/' + anchor.id
  const waiting = await submit(path + '/takeover', () => button('제어권 인수').click())
  assert.equal(waiting.status, 'waiting_approval')
  assert.deepEqual(waiting.ownedTabIds, [pageId, webId, noteId])
  await button('제어권 반환').waitFor()
  await card.getByText('승인 대기').waitFor()
  assert.equal(await field('노트 편집').inputValue(), '검토할 내용')
  const panes = page.getByRole('tabpanel')
  assert.equal(await panes.count(), 2)
  const [left, right] = await Promise.all(
    ['보드', '검토 자료'].map((name) => page.getByRole('tabpanel', { name, exact: true }).boundingBox())
  )
  assert(left.width > 0 && Math.abs(left.width - right.width) <= 1)
  assert(left.y === right.y && Math.abs(left.x + left.width - right.x) <= 1)
  const returned = await submit(path + '/return', () => button('제어권 반환').click())
  assert.equal(returned.status, 'active')
  await button('제어권 반환').waitFor({ state: 'hidden' })
  await card.getByText('진행 중').waitFor()
  assert.equal(await panes.count(), 1)
  assert.equal(await tab('보드').getAttribute('aria-selected'), 'true')
  await owned.click()
  const completed = await submit(path, () => button('세션 완료').click(), 'PATCH')
  assert.equal(completed.status, 'completed')
  await submit(path + '/close-tabs', () => button('관련 탭 닫기').click())
  await owned.waitFor({ state: 'detached' })
  assert.deepEqual(await tabs(), ['보드', '웹 브라우저', file.name])
  assert.deepEqual((await read(root + '/anchors'))[0].ownedTabIds, [])
  t.diagnostic(
    `T3.3 · upload, inline comparison, agent anchor and two tab accents ${color}, ` +
      `takeover ${left.width}/${right.width} px, return, owned-only close`
  )

  // Capture the OS handoff in the test process. Never launch an external browser.
  await host.evaluate(({ shell }) => {
    globalThis.handoffs = []
    shell.openExternal = async (url) => {
      globalThis.handoffs.push(url)
    }
  })
  const consent = origin + '/api/google/start'
  for (const [launch, destination] of [
    [() => page.keyboard.press('Control+n'), local],
    [() => page.keyboard.press('Control+n'), consent]
  ]) {
    const [second] = await Promise.all([host.waitForEvent('window'), launch()])
    await second.locator('.d-network.online').waitFor()
    assert.equal(second.url(), origin + '/')
    assert(await second.evaluate(() => !window.opener && !window.require && !window.process))
    assert.equal(host.windows().length, 2)
    await second.getByTitle('기록실', { exact: true }).click()
    await second.getByRole('tab', { name: '127.0.0.1', exact: true }).waitFor()
    await second.frameLocator('.d-desk:visible iframe').getByText('Preview').waitFor()
    assert.deepEqual(await second.getByRole('tab').allTextContents(), ['보드', '127.0.0.1'])
    assert.deepEqual(await tabs(), ['보드', '웹 브라우저', file.name])
    // Playwright considers a prevented renderer navigation pending. Observe
    // cancellation in the main process, then retire this window.
    const native = await host.browserWindow(second)
    await native.evaluate((win) => {
      win.blocked = new Promise((resolve) => {
        win.webContents.once('will-frame-navigate', (event) => resolve(event.defaultPrevented))
      })
    })
    await second.evaluate((url) => {
      location.href = url
    }, destination)
    assert.equal(await native.evaluate((win) => win.blocked), true)
    assert.equal(second.url(), origin + '/')
    await second.close()
    await page.bringToFront()
  }
  assert.deepEqual(await host.evaluate(() => globalThis.handoffs), [consent])
  await title('이슈').click()
  await button('새 이슈').click()
  const issueTitle = '새 창에서 원고 확인'
  await field('제목').fill(issueTitle)
  await button('이슈 생성').click()
  const share = page.locator('.pl-toast').getByRole('link', { name: '열기', exact: true })
  const link = new URL(await share.getAttribute('href'), origin)
  assert.ok(link.searchParams.has('issue'))
  await page.evaluate((url) => {
    window.open(url + '&next=external')
    window.open(url + '#ignored')
    window.open('/api/auth/me')
  }, link.href)
  const [linked] = await Promise.all([host.waitForEvent('window', { timeout: 8000 }), share.click()])
  await linked
    .getByRole('complementary', { name: '이슈 상세' })
    .getByRole('heading', { name: issueTitle })
    .waitFor({ timeout: 10000 })
  assert.equal(linked.url(), link.href)
  assert(await linked.evaluate(() => !window.opener && !window.require && !window.process))
  assert.equal(host.windows().length, 2)
  await linked.close()
  await page.bringToFront()
  // The original window still shows its own issue peek. Esc unwinds
  // the peek first, then the workspace's global issues view.
  const peek = page.getByRole('complementary', { name: '이슈 상세' })
  await peek.getByRole('heading', { name: issueTitle }).waitFor()
  await page.keyboard.press('Escape')
  await peek.waitFor({ state: 'hidden' })
  await page.locator('.pl-top').waitFor()
  await page.keyboard.press('Escape')
  await desk.waitFor()
  assert.deepEqual(await tabs(), ['보드', '웹 브라우저', file.name])
  assert.deepEqual(await host.evaluate(() => globalThis.handoffs), [consent])
  t.diagnostic('Created issue opens in an isolated app window and preserves the original project')
  const primary = await host.browserWindow(page)
  await primary.evaluate((win) => win.setContentSize(600, 400))
  await page.waitForFunction(() => innerWidth === 600 && innerHeight === 400)
  await page.getByTestId('nav-channels').press('Enter')
  await button('새 대화').click()
  await field('대화 이름').fill('설계 검토')
  await field('대화 이름').press('Enter')
  const composer = field('메시지')
  await composer.fill('전송 전 원고')
  const rooms = await read('/api/workspaces/' + workspace.id + '/channels')
  assert.equal(rooms.length, 1)
  const address = origin + '/?workspace=' + workspace.id + '&channel=' + rooms[0].id
  const wide = address + '&channelScope=all'
  assert.equal(page.url(), wide)
  const replace = (url) => page.evaluate((url) => history.replaceState(history.state, '', url), url)
  await replace(wide + '#/w/other/channel/c')
  await assert.rejects(audioTracks(), /NotAllowedError/)
  await replace(wide)
  assert.equal(await audioTracks(), 1)
  // Only the disposable Xvfb display's clipboard is available here.
  await page.evaluate(() => navigator.clipboard.writeText(location.href))
  assert.equal(await host.evaluate(({ clipboard }) => clipboard.readText()), page.url())
  await button('대화 목록 열기').click()
  await button('모든 프로젝트').press('Enter')
  await page.waitForURL(address)
  await page.keyboard.press('Escape')
  await composer.waitFor()
  const [fresh] = await Promise.all([
    host.waitForEvent('window', { timeout: 8000 }),
    page.keyboard.press('Control+n')
  ])
  await fresh.locator('.d-network.online').waitFor()
  assert.equal(fresh.url(), origin + '/')
  assert(await fresh.evaluate(() => !window.opener && !window.require && !window.process))
  await fresh.close()
  await page.bringToFront()
  assert.equal(page.url(), address)
  assert.equal(await composer.inputValue(), '전송 전 원고')
  await page.keyboard.press('Escape')
  await desk.waitFor()
  assert.equal(page.url(), origin + '/')
  assert.deepEqual(await tabs(), ['보드', '웹 브라우저', file.name])
  t.diagnostic('600 × 400 · channel scope, audio denial and retry, clipboard, Ctrl+N, draft and Escape')
  const bounds = { x: 50, y: 60, width: 1280, height: 810 }
  await primary.evaluate((win, rect) => win.setBounds(rect), bounds)
  assert.deepEqual(await primary.evaluate((win) => win.getNormalBounds()), bounds)
  const exit = once(child, 'exit', { signal: AbortSignal.timeout(8000) })
  await primary.evaluate((win) => win.close())
  assert.deepEqual(await exit, [0, null])
  t.diagnostic('Ctrl+N, blocked cross-origin navigation, stubbed OAuth handoff and final exit')
  const restarted = await launchHost()
  try {
    const restored = await restarted.firstWindow()
    await restored.locator('.d-network.online').waitFor({ timeout: 8000 })
    const window = await restarted.browserWindow(restored)
    assert.deepEqual(await window.evaluate((win) => win.getBounds()), bounds)
    await restored.getByTitle('설계실', { exact: true }).click()
    await restored.getByRole('tab', { name: file.name }).waitFor({ timeout: 8000 })
    assert.deepEqual(await restored.getByRole('tab').allTextContents(), [
      '보드',
      '웹 브라우저',
      file.name
    ])
    // Without the server the program still knows which language was chosen there.
    await model.stop()
    await restored.reload().catch(() => {})
    await restored.getByText('다시 시도', { exact: true }).waitFor()
  } finally {
    await restarted.close()
  }
  t.diagnostic('Session, window bounds and project tabs restored after a process restart')
})

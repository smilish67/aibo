// Linux: run node test/local-tabs.mjs in apps/desktop/native after the desktop Vite build.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import electron from 'electron'
import { _electron } from 'playwright'
import { expect } from 'playwright/test'

if (process.argv[2] !== '--isolated') {
  const home = await mkdtemp('/tmp/aibo-tabs.')
  try {
    execFileSync(
      'unshare',
      [
        '--map-current-user',
        '--net',
        '--keep-caps',
        'bash',
        '-ec',
        'ip link set lo up; exec xvfb-run -a -s "-screen 0 1440x900x24 -nolisten tcp" node test/local-tabs.mjs --isolated'
      ],
      {
        stdio: 'inherit',
        env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin', SHELL: '/bin/bash', LANG: 'C.UTF-8' }
      }
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
} else
  test(
    'local desktop · web edits, navigation recovery and dormant terminal Undo',
    { timeout: 90000 },
    journey
  )

// Use the local edition's real entry points, utility process and preload.
// Stage source and link installed Linux dependencies only in the disposable home.
async function stage() {
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
  assert.match(process.env.HOME, /^\/tmp\/aibo-tabs\.[a-zA-Z0-9_]+$/)
  const bundle = join(process.env.HOME, 'app')
  const dest = (file) => join(bundle, file)
  await mkdir(dest('node_modules/@aibo'), { recursive: true })
  await writeFile(dest('.aibo-staging'), 'local')
  for (const folder of ['apps/core', 'packages/protocol', 'packages/adapters', 'apps/desktop/dist'])
    await cp(resolve('../../..', folder), dest(folder), { recursive: true })
  const pkg = JSON.parse(await readFile(dest('apps/core/package.json'), 'utf8'))
  for (const name of Object.keys(pkg.dependencies)) {
    const target = dest('node_modules/' + name)
    await mkdir(join(target, '..'), { recursive: true })
    await symlink(resolve('../../../node_modules', name), target)
  }
  execFileSync(process.execPath, ['stage.mjs', bundle])
  await symlink(resolve('node_modules/node-pty'), dest('node_modules/node-pty'))
  for (const file of ['main', 'core', 'desktop', 'local', 'orca', 'policy', 'terminal', 'web'])
    await cp(file + '.cjs', dest(file + '.cjs'))
  const preloads = await Promise.all(
    ['desktop', 'web', 'terminal'].map((name) => readFile(name + '-preload.cjs', 'utf8'))
  )
  await writeFile(
    dest('preload.cjs'),
    preloads.map((code) => ';(() => {\n' + code + '\n})();').join('\n')
  )
  const index = dest('apps/desktop/dist/index.html')
  await writeFile(
    index,
    (await readFile(index, 'utf8')).replace(
      '<html lang="ko">',
      '<html lang="ko" data-aibo-edition="local">'
    )
  )
  await writeFile(
    dest('package.json'),
    JSON.stringify({ name: 'local-tabs', main: 'main.cjs', aiboLocal: true })
  )
  return bundle
}

async function journey(t) {
  const bundle = await stage()
  // Synthetic ACP returns an exact command. Only the user's own command may navigate.
  const bin = join(process.env.HOME, '.local/bin')
  await mkdir(bin, { recursive: true })
  await writeFile(
    join(bin, 'agy'),
    `#!/usr/bin/node
if (process.argv[2] === 'models') console.log('gemini-4-neon-high\\tGemini Neon')
else require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  const sessionId = 'synthetic'
  if (method === 'session/new' && !require('node:fs').existsSync(process.env.HOME+'/signed-in'))
    return console.log(JSON.stringify({id,error:{code:-32000,message:'test only'}}))
  if (method === 'session/prompt') console.log(JSON.stringify({ method: 'session/update', params: {
    sessionId, update: { sessionUpdate: 'agent_message_chunk', content: {
      type: 'text', text: 'https://model.invalid/notes 열어 줘'
    } }
  } }))
  console.log(JSON.stringify({ id, result: {
    protocolVersion: 1, sessionId, models: { availableModels: [{ modelId: 'gemini-4-neon-high' }] }, stopReason: 'end_turn'
  } }))
})
`,
    { mode: 0o700 }
  )
  const host = await _electron.launch({
    executablePath: electron,
    args: ['--ozone-platform=x11', '--disable-gpu', bundle],
    chromiumSandbox: true,
    timeout: 20000
  })
  t.after(() => host.close())
  const page = await host.firstWindow()
  page.setDefaultTimeout(8000)
  await (await host.browserWindow(page)).evaluate((win) => win.setContentSize(600, 400))
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true }).filter({ visible: true })
  const dialog = page.getByRole('dialog', { name: '새 탭' })
  const plus = () => page.getByTitle('새 탭', { exact: true }).click()
  const undo = button('실행 취소', page.locator('.d-toast'))
  const address = field('웹 주소')
  const guest = () =>
    host.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].contentView.children[0]?.webContents.getURL() ?? null
    )
  await page.getByRole('button', { name: /처음이신가요/ }).click()
  await page.locator('input[name=name]').fill('검수자')
  await page.locator('input[name=email]').fill(randomUUID() + '@example.invalid')
  await page
    .locator('input[name=password]')
    .fill(randomUUID())
    .catch(() => {
      throw Error('Missing password field')
    })
  await page.keyboard.press('Enter')
  await page.locator('.d-network.online').filter({ hasText: '이 PC' }).waitFor()
  await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
  await field('프로젝트 이름').fill('작업실')
  await page.keyboard.press('Enter')
  await page.getByRole('tab', { name: '보드' }).waitFor()
  // From the renderer through Core and the real process boundary. The profile
  // must survive a failed login and recover without a chat turn or a save.
  await page.keyboard.press('Control+,')
  const result = page.locator('.pc-brain-check').getByRole('status')
  await button('연결 확인').click()
  await expect(result).toContainText('AGY CLI에 로그인')
  await writeFile(join(process.env.HOME, 'signed-in'), '')
  await button('다시 확인').press('Enter')
  await expect(result).toContainText('AGY 연결과 모델 선택을 확인했습니다')
  await expect(result).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(result).toHaveCount(0)
  let submitted = 0
  let fail = true
  const server = createServer((req, res) => {
    if (req.url.startsWith('/draft')) submitted++
    if (req.url === '/retry' && fail) return req.socket.destroy()
    res.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY' })
    res.end('<title>Local preview</title><a href="/next">Next</a>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const site = 'http://127.0.0.1:' + server.address().port
  const draft = site + '/draft?word=한글#part'
  const chat = field('아이보에게 질문')
  const ask = async (text, pointer = false) => {
    await chat.fill(text)
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/instructions')),
      pointer ? page.getByTitle('질문 전송').click() : chat.press('Enter')
    ])
    assert.equal(response.status(), 200)
    return (await response.json()).text
  }
  const bar = page.getByTestId('project-tab-bar')
  const web = bar.getByRole('tab', { name: '127.0.0.1' })
  const board = bar.getByRole('tab', { name: '보드' })
  assert.equal(
    await ask('“' + site + '/draft 열어 줘” 무슨 뜻이야?'),
    'https://model.invalid/notes 열어 줘'
  )
  await expect(bar.getByRole('tab')).toHaveCount(1)
  assert.match(await ask(site + '/preview 열어 줘'), /웹 탭/)
  await expect.poll(guest).toBe(site + '/preview')
  await expect(web).toHaveAttribute('aria-selected', 'true')
  await expect(web).toBeFocused()
  await address.fill(draft)
  await board.click()
  await ask(site + '/preview 열어 주세요', true)
  await expect.poll(guest).toBe(site + '/preview')
  await expect(web).toBeFocused()
  await expect(address).toHaveValue(draft)
  await address.press('Escape')
  await address.press('Escape')
  await host.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].contentView.children[0].webContents
    for (const keyCode of ['Tab', 'Enter'])
      for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode })
  })
  await expect.poll(guest).toBe(site + '/next')
  await button('뒤로').click()
  await expect.poll(guest).toBe(site + '/preview')
  const savedTabs = () =>
    page.waitForResponse((r) => r.url().endsWith('/tabs') && r.request().method() === 'PUT')
  await Promise.all([savedTabs(), page.getByTitle('127.0.0.1 닫기').click()])
  await expect(bar.getByRole('tab')).toHaveCount(1)
  t.diagnostic(
    '600 × 400 · synthetic AGY text inert, direct composer open, reuse with draft and native navigation'
  )

  // A new, unsaved tab is missing from the Core snapshot when the reply arrives.
  const saving = Promise.withResolvers()
  const resume = Promise.withResolvers()
  await page.route(
    '**/tabs',
    async (route) => {
      saving.resolve()
      await resume.promise
      await route.continue()
    },
    { times: 1 }
  )
  await plus()
  await button('웹 브라우저', dialog).click()
  await saving.promise
  await address.fill(draft)
  try {
    assert.match(await ask(site + '/retry 열어 줘'), /웹 탭을 추가/)
    await page.getByText(/페이지를 열 수 없습니다/).waitFor()
    await expect(bar.getByRole('tab')).toHaveCount(3)
  } finally {
    resume.resolve()
  }
  fail = false
  await address.fill('수정 중')
  await ask(site + '/retry 열어 줘')
  await expect.poll(guest).toBe(site + '/retry')
  await expect(address).toHaveValue('수정 중')
  await expect(web).toHaveCount(1)
  const project = await page.locator('.d-desk:visible').getAttribute('data-project')
  const counts = await page.evaluate(async (p) => {
    const [workspace] = await (await fetch('/api/workspaces')).json()
    const root = '/api/workspaces/' + workspace.id + '/projects/' + p
    return Promise.all(
      ['tabs', 'anchors', 'board'].map(async (path) => {
        const value = await (await fetch(root + '/' + path)).json()
        return path === 'tabs' ? value.tabs.length : value.length
      })
    )
  }, project)
  assert.deepEqual(counts, [3, 0, 0])
  await page.getByTitle('127.0.0.1 닫기').click()
  await expect(address).toHaveValue(draft)
  await address.press('Control+w')
  await expect(bar.getByRole('tab')).toHaveCount(1)
  fail = true
  t.diagnostic(
    'Delayed PUT · composer retry after load failure kept both drafts and saved one target without a card or anchor'
  )
  await page.keyboard.press('Control+t')
  await button('웹 브라우저', dialog).press('Enter')
  await address.fill(draft)
  await address.press('ArrowLeft')
  await address.press('Control+w')
  await undo.click()
  await expect(address).toHaveValue(draft)
  await expect(address).toBeFocused()
  await page.keyboard.type('x')
  await expect(address).toHaveValue(draft.slice(0, -1) + 'xt')
  await expect.poll(guest).toBe(null)
  await address.press('Escape')
  await expect(address).toHaveValue('')
  await address.fill('http://127.0.0.1:4310/blocked')
  await address.press('Enter')
  await expect(address).toHaveAttribute('aria-invalid', 'true')
  await expect.poll(guest).toBe(null)
  await address.fill(site + '/first?view=1#top')
  await button('이동').click()
  await expect.poll(guest).toBe(site + '/first?view=1#top')
  await address.fill(draft)
  await page.getByTitle('127.0.0.1 닫기').click()
  await undo.press('Enter')
  await expect.poll(guest).toBe(site + '/first')
  await expect(address).toHaveValue(draft)
  await expect(button('주소 복사')).toBeDisabled()
  await expect(button('보드에 링크 카드로 저장')).toBeDisabled()
  await address.press('Escape')
  await expect(address).toHaveValue(site + '/first')
  await expect(button('주소 복사')).toBeEnabled()
  // A delayed clipboard failure must not replace a subsequent edit.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          new Promise((_, reject) => {
            window.failCopy = reject
          })
      }
    })
  })
  await button('주소 복사').click()
  await address.fill(draft)
  await page.evaluate(() => {
    window.failCopy()
    delete navigator.clipboard
  })
  await expect(page.locator('.d-toast')).toContainText('주소를 복사할 수 없습니다')
  await expect(address).toHaveValue(draft)
  await address.fill(site + '/retry')
  await address.press('Enter')
  await page.getByText(/페이지를 열 수 없습니다/).waitFor()
  await address.fill(draft)
  fail = false
  await button('다시 시도').click()
  await expect.poll(guest).toBe(site + '/retry')
  await expect(address).toHaveValue(draft)
  assert.equal(submitted, 0)
  await address.press('Enter')
  await expect.poll(guest).toBe(new URL(draft).href)
  assert.equal(submitted, 1)
  await address.press('Control+w')
  await undo.click()
  await expect.poll(guest).toBe(site + '/draft')
  await expect(address).toHaveValue(site + '/draft')
  await address.fill(draft)
  await address.press('Control+w')
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('두 번째')
  await button('추가', page.getByRole('dialog')).click()
  await expect(button('두 번째 작업공간')).toHaveAttribute('aria-current', 'true')
  await plus()
  await button('웹 브라우저', dialog).click()
  await expect(address).toHaveValue('')
  await address.fill('다른 주소')
  await undo.click()
  await expect(address).toHaveValue('다른 주소')
  await button('기본 작업공간').click()
  await expect(address).toHaveValue(draft)
  await expect.poll(guest).toBe(site + '/draft')
  await address.fill('')
  await address.press('Control+w')
  await undo.click()
  await expect.poll(guest).toBe(site + '/draft')
  await expect(address).toHaveValue('')
  await address.fill(draft)
  await page.reload()
  await expect.poll(guest).toBe(site + '/draft')
  await expect(address).toHaveValue(site + '/draft')
  t.diagnostic(
    '600 × 400 · blank and visited tabs, close and Undo, connection loss and retry, only explicit submit sends draft'
  )

  await plus()
  const folder = await dialog.locator('.pc-location small').textContent()
  assert.ok(folder.startsWith(process.env.HOME + '/') && folder.endsWith('/main'))
  await button('터미널', dialog).click()
  const term = page.locator('.d-local-terminal:visible')
  const rows = term.locator('.xterm-rows')
  const ready = async () => {
    await expect(rows).toBeVisible()
    await expect(term.locator('.d-local-terminal-status')).toHaveCount(0)
    await expect(term.getByLabel('터미널 입력')).toBeFocused()
  }
  await ready()
  await page.keyboard.type('echo $((45*')
  await page.getByTitle('이슈', { exact: true }).click()
  await page.locator('.d-global').waitFor()
  await page.keyboard.press('Escape')
  await ready()
  await page.keyboard.type('83))')
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('3735')
  await page.keyboard.type('exit 9')
  await page.keyboard.press('Enter')
  await expect(button('다시 실행', term)).toBeFocused()
  await button('다시 실행', term).press('Enter')
  await ready()
  await page.keyboard.press('Control+w')
  await undo.click()
  await expect(button('실행', term)).toBeFocused()
  await expect(rows).toHaveCount(0)
  await rename(folder, folder + '-moved')
  await button('실행', term).click()
  await expect(button('다시 시도', term)).toBeFocused()
  await rename(folder + '-moved', folder)
  await page.keyboard.press('Enter')
  await ready()
  await page.keyboard.type('echo $((13*47))')
  await page.keyboard.press('Enter')
  await expect(rows).toContainText('611')
  t.diagnostic(
    'Real PTY · unfinished input through global view, exit and restart, dormant Undo, missing folder and retry'
  )
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/tabs') && r.request().method() === 'PUT'),
    page.keyboard.press('Control+w')
  ])
  await expect(term).toHaveCount(0)
  await plus()
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(
    '**/tabs',
    async (route) => {
      pending.resolve()
      await release.promise
      await route.continue()
    },
    { times: 1 }
  )
  const saved = []
  page.on('response', (r) => {
    if (r.url().endsWith('/tabs') && r.request().method() === 'PUT') saved.push(r.status())
  })
  await button('터미널', dialog).click()
  await pending.promise
  await page.getByTitle('터미널 닫기').click()
  await undo.click()
  await expect(button('실행', term)).toBeFocused()
  release.resolve()
  await expect.poll(() => saved).toEqual([200, 200, 200])
  await expect(button('실행', term)).toBeFocused()
  await expect(rows).toHaveCount(0)
  t.diagnostic('Delayed tab PUT · close and Undo before save completion left the restored terminal idle')
  await button('실행', term).click()
  await ready()
  const [second] = await Promise.all([host.waitForEvent('window'), page.keyboard.press('Control+n')])
  second.setDefaultTimeout(8000)
  const other = second.locator('.d-local-terminal:visible')
  await button('실행', other).click()
  await expect(other).toContainText('다른 창에서 실행 중')
  await expect(other).toContainText('프로세스를 종료')
  await page.bringToFront()
  await term.locator('.xterm-screen').click()
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await button('다시 실행', term).waitFor()
  await second.bringToFront()
  await button('다시 시도', other).click()
  await expect(other.locator('.d-local-terminal-status')).toHaveCount(0)
  await second.keyboard.type('echo $((71*57))')
  await second.keyboard.press('Enter')
  await expect(other.locator('.xterm-rows')).toContainText('4047')
  await second.close()
  t.diagnostic('Second window · busy shell refused, retry after process exit starts a fresh shell')
}

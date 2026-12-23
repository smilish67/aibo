import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'
import { expect } from 'playwright/test'
import { systemWithoutAgents } from '../../no-agents.mjs'
import { desktop } from './fixture.mjs'

const localApp = process.argv[2] === '--local-app' && process.argv[3]
const ui = (page) => ({
  button: (name) => page.getByRole('button', { name, exact: true }),
  field: (name) => page.getByLabel(name, { exact: true }).filter({ visible: true }),
  tab: (name) => page.getByRole('tab', { name, exact: true }),
  desk: page.locator('.d-desk:visible'),
  plus: () => page.getByTitle('새 탭', { exact: true }).click()
})

async function documents(page) {
  const { button, field, desk, tab } = ui(page)
  await tab('보드').click()
  const editor = desk.locator('.dp-page:visible')
  const title = field('문서 제목')
  const saved = () => expect(editor.locator('.dp-saved')).toHaveAttribute('data-phase', 'ready')
  async function write(name, body) {
    await button('새 문서').click()
    await expect(title).toBeEditable()
    await title.fill(name)
    await title.press('Enter')
    await page.keyboard.insertText(body)
    await page.keyboard.press('Control+s')
    await saved()
    await expect(editor.locator('affine-page-root')).toContainText(body)
  }
  await write('공동 원고', '처음 쓴 문장')
  await button('문서 메뉴').press('Enter')
  await button('프로젝트 홈으로 지정').click()
  await button('즐겨찾기 추가').click()
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('교정')
  await field('작업공간 이름').press('Enter')
  await expect(desk).not.toHaveAttribute('data-area', 'main')
  await expect(title).toHaveValue('공동 원고')
  await expect(page.locator('.dp-page')).toHaveCount(1)
  await button('캔버스 보기').click()
  const note = editor.locator('affine-edgeless-note').first()
  await expect(note).toContainText('처음 쓴 문장')
  const paragraph = await note.locator('affine-paragraph').first().boundingBox()
  await page.mouse.dblclick(paragraph.x + 32, paragraph.y + paragraph.height / 2)
  await expect.poll(() => note.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 교정함')
  await expect(note).toContainText('문장 교정함')
  await page.keyboard.press('Control+s')
  await saved()
  await button('페이지 보기').click()
  await write('두 번째 문서', '다음 문장')
  await button('즐겨찾기 추가').click()
  await button('기본 작업공간').click()
  await expect(desk).toHaveAttribute('data-area', 'main')
  await expect(title).toHaveValue('공동 원고')
  await expect(editor.locator('affine-page-root')).toContainText('문장 교정함')
  await button('문서함').click()
  await button('즐겨찾기').click()
  await expect(desk.locator('.dp-entry')).toHaveCount(2)
  await desk.locator('.dp-entry strong').filter({ hasText: '두 번째 문서' }).click()
  await expect(title).toHaveValue('두 번째 문서')
  await expect(editor.locator('affine-page-root')).toContainText('다음 문장')
  await button('교정 작업공간').click()
  await expect(title).toHaveValue('두 번째 문서')
  await button('프로젝트 홈 열기').click()
  await expect(title).toHaveValue('공동 원고')
  await page.reload()
  await expect(title).toHaveValue('공동 원고')
  await expect(editor.locator('affine-page-root')).toContainText('문장 교정함')
  // Archive from the list in canvas mode, then undo, delete again and
  // restore after reload. The previous area must not replay the old deep link.
  await button('캔버스 보기').click()
  await expect(note).toContainText('문장 교정함')
  await button('문서함').click()
  const row = (name) => desk.locator('.dp-entry').filter({ hasText: name })
  const home = row('공동 원고')
  await home.getByTitle('프로젝트 홈 해제').click()
  await home.getByTitle('프로젝트 홈으로 지정').click()
  await home.getByTitle('휴지통으로 이동').click()
  await expect(home).toHaveCount(0)
  await expect(editor).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button('실행 취소').press('Enter')
  await expect(home.getByTitle('프로젝트 홈 해제')).toBeVisible()
  await home.getByRole('button').first().press('Delete')
  await expect(home).toHaveCount(0)
  await row('두 번째 문서').getByTitle('프로젝트 홈으로 지정').click()
  await page.reload()
  await expect(title).toHaveValue('두 번째 문서')
  await button('문서함').click()
  await button('휴지통').click()
  await home.getByTitle('복원').click()
  await expect(home).toHaveCount(0)
  await button('전체').click()
  await expect(home.getByTitle('프로젝트 홈으로 지정')).toBeAttached()
  await home.locator('strong').click()
  await expect(title).toHaveValue('공동 원고')
  await expect(editor.locator('affine-page-root')).toContainText('문장 교정함')
  await page.reload()
  await expect(title).toHaveValue('공동 원고')
  await button('기본 작업공간').click()
  await expect(desk).toHaveAttribute('data-area', 'main')
  await expect(title).toHaveValue('두 번째 문서')
  await button('보드로 돌아가기').click()
}

if (!localApp) {
  test('문서함에서 삭제 실패, 다른 창의 복원과 재삭제, 이전 실행 취소를 구분한다', async (t) => {
    const { page, root, api, button, field, response } = await desktop(t)
    const doc = await (await response(root + '/documents', () => button('새 문서').click())).json()
    const path = root + '/documents/' + doc.id
    await field('문서 제목').fill('편집 중인 홈')
    await field('문서 제목').press('Control+s')
    await expect.poll(async () => (await api(path)).title).toBe('편집 중인 홈')
    await button('문서 메뉴').click()
    await button('프로젝트 홈으로 지정').click()
    await page.setViewportSize({ width: 600, height: 400 })
    await button('문서함').click()
    const row = page.locator('.dp-entry')
    const trash = row.getByTitle('휴지통으로 이동')
    await expect(trash).toBeInViewport()
    await page.route('**' + path, (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()))
    await trash.click()
    await expect(page.locator('.d-toast').filter({ hasText: /연결 상태/ })).toBeVisible()
    await expect(row).toHaveCount(1)
    await expect(field('문서 제목')).toHaveValue('편집 중인 홈')
    await expect(
      page.locator('.d-toast').getByRole('button', { name: '실행 취소', exact: true })
    ).toHaveCount(0)
    await page.unroute('**' + path)
    const peer = await page.context().newPage()
    await peer.goto(new URL('/', page.url()).href)
    const other = ui(peer)
    await expect(other.field('문서 제목')).toHaveValue('편집 중인 홈')
    await trash.click()
    await expect(row).toHaveCount(0)
    await expect(other.field('문서 제목')).not.toBeEditable()
    await other.button('복원').click()
    await expect(other.field('문서 제목')).toBeEditable()
    await expect(row).toHaveCount(1)
    await other.button('문서 메뉴').click()
    await other.button('휴지통으로 이동').click()
    await expect(row).toHaveCount(0)
    const [stale] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'PUT'),
      button('실행 취소').click()
    ])
    assert.equal(stale.status(), 409)
    assert.ok((await api(path)).archivedAt)
    await button('휴지통').click()
    await row.getByTitle('복원').click()
    await expect(row).toHaveCount(0)
    assert.equal((await api(path)).archivedAt, null)
    await peer.close()
  })
  test('저장 실패 중에도 다른 문서를 정리하고 현재 원고의 보관은 저장 후에만 허용한다', async (t) => {
    const { page, root, api, button, field, response, active } = await desktop(t)
    const sibling = await api(root + '/documents', { title: '별도 원고' })
    const doc = await (await response(root + '/documents', () => button('새 문서').click())).json()
    const path = root + '/documents/' + doc.id
    const title = field('문서 제목')
    await expect(title).toBeEditable()
    await page.route('**' + path, (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()))
    await title.fill('아직 저장하지 못한 원고')
    await title.press('Control+s')
    await expect(active.locator('.dp-notice')).toContainText('저장하지 못했어요')
    await button('문서함').click()
    const rows = active.locator('.dp-entry')
    await rows.filter({ hasText: '별도 원고' }).getByTitle('휴지통으로 이동').click()
    await expect(rows).toHaveCount(1)
    assert.ok((await api(root + '/documents/' + sibling.id)).archivedAt)
    await rows.getByTitle('휴지통으로 이동').click()
    await expect(page.locator('.d-toast').filter({ hasText: '문서를 저장한 뒤' })).toBeVisible()
    await expect(title).toHaveValue('아직 저장하지 못한 원고')
    assert.equal((await api(path)).archivedAt, null)
    await page.unroute('**' + path)
    await rows.getByTitle('휴지통으로 이동').click()
    await expect(rows).toHaveCount(0)
    const saved = await api(path)
    assert.ok(saved.archivedAt)
    assert.equal(saved.title, '아직 저장하지 못한 원고')
    await page.locator('.d-toast').getByRole('button', { name: '실행 취소', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await rows.locator('strong').click()
    await expect(title).toHaveValue(saved.title)
  })
  test('링크로 연 문서는 탭이 늦게 도착해도 프로젝트 홈에 밀리지 않는다', async (t) => {
    const { page, root, api, button, field, response } = await desktop(t)
    const title = field('문서 제목')
    async function write(name) {
      const doc = await (await response(root + '/documents', () => button('새 문서').click())).json()
      await title.fill(name)
      await title.press('Control+s')
      await expect.poll(async () => (await api(root + '/documents/' + doc.id)).title).toBe(name)
      return doc
    }
    await write('프로젝트 홈')
    await button('문서 메뉴').click()
    await button('프로젝트 홈으로 지정').click()
    const linked = await write('링크의 문서')
    await expect.poll(() => new URL(page.url()).searchParams.get('document')).toBe(linked.id)
    // The cards are there first, so the home is already being opened when the link arrives.
    await page.route('**' + root + '/tabs*', async (route) => {
      await new Promise((done) => setTimeout(done, 1200))
      await route.fallback()
    })
    for (let n = 0; n < 2; n++) {
      await page.reload()
      await expect(title).toHaveValue('링크의 문서')
      await page.waitForTimeout(400)
      await expect(title).toHaveValue('링크의 문서')
    }
  })
  test('두 작업공간에서 공유 문서와 즐겨찾기, 홈, 캔버스 편집을 이어 간다', async (t) => {
    const { page } = await desktop(t)
    await documents(page)
  })
} else {
  test('아이보 로컬판 · 내장 Core와 네이티브 창', { timeout: 150000 }, async (t) => {
    const home = process.env.HOME
    assert.match(home, /^\/tmp\/aibo-desk-native\.[a-zA-Z0-9_]+$/)
    assert.deepEqual(Object.keys(networkInterfaces()), ['lo'])
    const bin = join(home, '.local/bin')
    await mkdir(bin, { recursive: true })
    // Only a fixture executable is discoverable as an agent. No provider or account.
    await writeFile(join(bin, 'opencode'), '#!/bin/sh\necho "fixture $1 $2"\nexit 7\n', { mode: 0o700 })
    const executablePath = createRequire(resolve('apps/desktop/native/package.json'))('electron')
    const host = await _electron.launch({
      executablePath,
      args: ['--ozone-platform=x11', '--disable-gpu', resolve(localApp)],
      env: {
        HOME: home,
        PATH: await systemWithoutAgents(home),
        DISPLAY: process.env.DISPLAY,
        XAUTHORITY: process.env.XAUTHORITY,
        LANG: 'C.UTF-8',
        TMPDIR: home
      },
      chromiumSandbox: true
    })
    t.after(() => host.close())
    const page = await host.firstWindow()
    page.setDefaultTimeout(8500)
    await page.getByRole('button', { name: /처음이신가요/ }).click()
    await page.locator('input[name=name]').fill('로컬 검수자')
    await page.locator('input[name=email]').fill(randomUUID() + '@example.invalid')
    await page
      .locator('input[name=password]')
      .fill(randomUUID())
      .catch(() => {
        throw Error('registration')
      })
    await page.keyboard.press('Enter')
    await expect(page.locator('.d-network.online')).toHaveText('이 PC')
    const { field, desk } = ui(page)
    await page.locator('.d-rail').getByTitle('프로젝트 만들기').click()
    await field('프로젝트 이름').fill('기록실')
    await field('프로젝트 이름').press('Enter')
    await expect(desk).toHaveAttribute('data-area', 'main')
    await t.test('터미널', () => terminals(page))
    await page.keyboard.press('Escape')
    await t.test('웹', () => web(t, page, host))
    await t.test('문서', () => documents(page))
    await t.test('파일과 세션', () => filesAndSession(page, host))
  })
}

async function terminals(page) {
  const { plus, button, tab, field, desk } = ui(page)
  const term = desk.locator('.d-local-terminal:visible')
  const screen = term.locator('.xterm-rows')
  await plus()
  await button('터미널').click()
  await expect(screen).toBeVisible()
  await expect(term.locator('[role=status]')).toHaveCount(0)
  await page.keyboard.type('echo $((42*')
  await tab('보드').click()
  await tab('터미널').click()
  await page.keyboard.type('83))')
  await page.keyboard.press('Enter')
  await expect(screen).toContainText('3486')
  await page.keyboard.type('exit 9')
  await page.keyboard.press('Enter')
  await expect(term).toContainText('종료 코드 9')
  await button('다시 실행').press('Enter')
  await expect(term.locator('[role=status]')).toHaveCount(0)
  await expect(screen).not.toContainText('3486')
  await page.keyboard.press('Control+t')
  await page.getByRole('combobox', { name: /이 탭의 에이전트/ }).selectOption('opencode')
  await page.getByRole('textbox', { name: '모델', exact: true }).fill('fixture/basic')
  await button('에이전트 터미널 열기').click()
  await expect(screen).toContainText('fixture --model fixture/basic')
  await expect(term).toContainText('종료 코드 7')
  await page.reload()
  await expect(button('실행')).toBeVisible()
  await expect(screen).toHaveCount(0)
  await button('실행').click()
  await expect(screen).toContainText('fixture --model fixture/basic')
  await tab('보드').click()
}

async function web(t, page, host) {
  const { button, plus, field, tab } = ui(page)
  const site = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY' })
    res.end('<title>Preview</title><input>')
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  t.after(() => {
    site.closeAllConnections()
    site.close()
  })
  const path = 'http://127.0.0.1:' + site.address().port + '/notes'
  const guest = () =>
    host.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children[0]
      return view?.webContents.getTitle() ?? null
    })
  await plus()
  await button('웹 브라우저').click()
  const address = field('웹 주소')
  await address.fill(path + '?page=3#section')
  await address.press('Enter')
  await expect.poll(guest).toBe('Preview')
  await expect(tab('127.0.0.1')).toBeVisible()
  await button('보드에 링크 카드로 저장').click()
  await expect(page.getByText('보드에 링크를 저장했어요.', { exact: true })).toBeVisible()
  await address.fill('작성하던 주소')
  await page.getByTestId('nav-issues').click()
  await expect.poll(guest).toBe(null)
  await page.keyboard.press('Escape')
  await expect.poll(guest).toBe('Preview')
  await expect(address).toHaveValue('작성하던 주소')
  await address.press('Escape')
  await expect(address).toHaveValue(path + '?page=3#section')
  await page.keyboard.press('Control+w')
  await button('실행 취소').click()
  await expect.poll(guest).toBe('Preview')
  await expect(address).toHaveValue(path)
}

async function filesAndSession(page, host) {
  const { button, field, desk, tab } = ui(page)
  // The preceding journey returned to materials. Clicking the selected
  // board tab again would navigate back to the project home.
  await expect(button('파일')).toBeVisible()
  const bytes = Buffer.from('첨부 원문')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('파일').click()])
  await chooser.setFiles({ name: '본문.txt', mimeType: 'text/plain', buffer: bytes })
  const card = desk.getByRole('article', { name: '본문.txt' })
  await card.locator('[data-action=open]').click()
  await expect(desk.locator('.d-view:visible pre')).toHaveText('첨부 원문')
  const output = join(process.env.HOME, 'download.txt')
  await host.evaluate(({ session }, output) => {
    session.defaultSession.once('will-download', (_event, file) => file.setSavePath(output))
  }, output)
  await desk.getByRole('link', { name: '다운로드' }).click()
  await expect.poll(async () => (await readFile(output).catch(() => null))?.equals(bytes)).toBe(true)
  await page.keyboard.press('Control+w')
  await card.locator('[data-action=open]').click()
  await expect(desk.locator('.d-view:visible pre')).toHaveText('첨부 원문')
  // Deterministic local work-start grammar, with no brain or adapter.
  await field('아이보에게 질문').fill('원고 교정 작업을 시작해 줘')
  await field('아이보에게 질문').press('Enter')
  await desk.locator('article[data-anchor] [data-action=open]').click()
  await page.getByRole('dialog').getByRole('button', { name: '본문.txt' }).click()
  await button('제어권 인수').click()
  await expect(desk.locator('.d-panes.split')).toBeVisible()
  await button('제어권 반환').click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await tab('본문.txt').last().click()
  await button('세션 완료').click()
  await desk.locator('.d-control').getByRole('button', { name: '관련 탭 닫기' }).click()
  await expect(tab('본문.txt')).toHaveCount(1)
  await button('실행 취소').click()
  await expect(tab('본문.txt')).toHaveCount(2)
}

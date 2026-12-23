import test from 'node:test'
import assert from 'node:assert/strict'
import { buildField, fieldCleanup } from '../../field.ts'
import { randomUUID } from 'node:crypto'
import { mkdtemp, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright'
import { connect } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { serveShell } from '../../../apps/core/src/shell.ts'

test('Plane · touch controls in the compact mobile work screen', async (t) => {
  for (const k of Object.keys(process.env))
    if (/^(PUBLIC_ORIGIN|VOICE_URL|CHARACTER_DIR|GOOGLE_.*|AIBO_MODEL.*)$/.test(k)) delete process.env[k]
  const tmp = await mkdtemp(join(tmpdir(), 'plane-mobile-'))
  const cleanup = fieldCleanup(t, tmp)
  await symlink(resolve('node_modules'), join(tmp, 'node_modules'), 'dir')
  await buildField(tmp)
  const app = await createApp(
    await connect('sqlite::memory:'),
    [
      installSecurity,
      installDesk,
      installWork,
      installCharacters,
      installApps,
      installAssistant,
      serveShell(join(tmp, 'apps'))
    ],
    join(tmp, 'private')
  )
  cleanup.server = app
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  cleanup.browser = browser
  const page = await browser.newPage({
    locale: 'ko-KR',
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await page.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (socket) => socket.close()
  )
  async function api(path, data) {
    const response = await page.request.fetch(origin + path, {
      headers: { origin },
      method: data ? 'POST' : 'GET',
      data
    })
    assert.equal(response.status(), 200)
    return response.json()
  }
  await api('/api/auth/register', {
    name: '편집자',
    email: randomUUID() + '@example.invalid',
    password: randomUUID()
  })
  const ws = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
  const project = await api(ws + '/projects', { name: '기록실', keyPrefix: 'DOC' })
  const issues = ws + '/projects/' + project.id + '/issues'
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    if (process.env.PLANE_SHOTS)
      await page.screenshot({
        path: process.env.PLANE_SHOTS + '/' + name + '-' + page.viewportSize().width + '.png'
      })
  }
  // The quick list of the phone leads to the whole board, and to a new issue right away.
  const whole = async (page) => {
    await page.getByRole('button', { name: '이슈', exact: true }).tap()
    await page.getByRole('button', { name: '보드, 달력, 표로 보기', exact: true }).tap()
  }
  await page.goto(origin + '/mobile/')
  await button('이슈').tap()
  await button('이슈 만들기').tap()
  await page.getByRole('dialog').getByRole('textbox').fill('기록 보관 기간 검토')
  await shot('mobile-create')
  await button('만들기').tap()
  await button('뒤로').tap()
  await button('보드, 달력, 표로 보기').tap()
  await page.locator('.aw-kanban').waitFor()
  await page.locator('.aw-open').getByText('기록 보관 기간 검토').tap()
  await page.locator('.aw-detail h3').waitFor()
  assert.equal(
    await page.getByRole('button', { name: /보드에 참조|카드 꽂기|보드 편집|Send to Canvas/ }).count(),
    0
  )
  await button('DOC-1 예정 상태로 전환').tap()
  await button('DOC-1 진행 중 상태로 전환').waitFor()
  await shot('mobile-detail')
  await button('상세 닫기').tap()
  assert.equal(await page.locator('.aw-open').count(), 1)
  await shot('mobile-single')
  await button('목록 보기').tap()
  await page.locator('.pl-list').waitFor()
  await shot('mobile-list')
  await button('칸반 보기').tap()
  await page.locator('.aw-kanban').waitFor()
  await shot('mobile-board')
  assert.equal((await api(issues)).length, 1)
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true
  )
  await page.setViewportSize({ width: 320, height: 568 })
  await button('목록 보기').tap()
  await shot('mobile-single')
  await button('새 이슈').tap()
  const name = page.getByLabel('제목', { exact: true })
  await name.fill('모바일 작성 중')
  await shot('mobile-create')
  const create = await button('이슈 생성').boundingBox()
  assert(create.y >= 0 && create.y + create.height <= 568)
  await button('취소').tap()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await shot('mobile-undo')
  await button('초안 열기').tap()
  await button('모바일 작성 중').tap()
  assert.equal(await name.inputValue(), '모바일 작성 중')
  await button('이슈 생성').tap()
  await page.getByRole('heading', { name: '모바일 작성 중' }).waitFor()
  assert.equal((await api(issues)).length, 2)
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true
  )
  const peek = page.locator('.pl-detail')
  await peek.getByRole('button', { name: 'DOC-2 더 보기' }).tap()
  await button('삭제').tap()
  await peek.waitFor({ state: 'detached' })
  await button('실행 취소').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal((await api(issues)).length, 1)
  await shot('mobile-trash-undo')
  await button('실행 취소').tap()
  await page.locator('.aw-open').getByText('모바일 작성 중').waitFor()
  await button('DOC-2 더 보기').tap()
  await button('삭제').tap()
  await button('실행 취소').waitFor()
  await button('휴지통').tap()
  const trash = page.getByRole('dialog', { name: '휴지통' })
  await trash.getByText(/DOC-2 · 모바일 작성 중/).waitFor()
  await shot('mobile-trash')
  const restore = trash.getByRole('button', { name: '복원', exact: true })
  const box = await restore.boundingBox()
  assert(box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 568)
  await restore.tap()
  await trash.getByText('휴지통이 비어 있어요.').waitFor()
  assert.equal((await api(issues)).length, 2)
  // A separate browser context gets a real guest login and cannot inherit the author's controls or drafts.
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: 'ko-KR',
    serviceWorkers: 'block',
    hasTouch: true,
    isMobile: true
  })
  guest.setDefaultTimeout(8000)
  guest.on('pageerror', (e) => errors.push(e.name))
  await guest.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await guest.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (route) => route.close()
  )
  const registration = await guest.request.post(origin + '/api/auth/register', {
    headers: { origin },
    data: { name: '검토자', email: randomUUID() + '@example.invalid', password: randomUUID() }
  })
  assert.equal(registration.status(), 200)
  const { user } = await registration.json()
  await api(ws + '/invites', { userId: user.id, role: 'guest' })
  await guest.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    ['aibo:space:' + user.id, ws.split('/').at(-1)]
  )
  await guest.goto(origin + '/mobile/')
  await whole(guest)
  const scope = guest.locator('.plane')
  await scope.locator('.aw-open').getByText('기록 보관 기간 검토').tap()
  await scope.locator('.pl-detail h3').waitFor()
  await scope.getByText(/읽기 전용/).waitFor()
  assert.equal(await scope.locator('.pl-detail select:enabled').count(), 0)
  assert.equal(
    await scope
      .getByRole('button', {
        name: /새 이슈|빠른 추가|초안 열기|위임|보드에 참조|구독|삭제|휴지통|하위 이슈 만들기/
      })
      .count(),
    0
  )
  assert.equal(await scope.locator('[title="제목 편집"],[title="설명 편집"],textarea').count(), 0)
  if (process.env.PLANE_SHOTS)
    await guest.screenshot({ path: process.env.PLANE_SHOTS + '/mobile-guest-390.png' })
  const denied = await guest.request.post(origin + issues, {
    headers: { origin },
    data: { title: '권한 확인' }
  })
  assert.equal(denied.status(), 403)
  assert.equal((await api(issues)).length, 2)
  assert.deepEqual(errors, [])
})

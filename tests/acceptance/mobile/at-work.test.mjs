import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { pc } from './fixture.mjs'

const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  // Sheets and notices slide in.
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(pictures, name + '.png') })
}
async function touchable(locator) {
  const box = await locator.boundingBox()
  assert.ok(Math.round(box.width) >= 44 && Math.round(box.height) >= 44, `${box.width} × ${box.height}`)
}

const long = '로그인 화면이 두 번 뜨는 문제를 고치고 알림 설정까지 함께 정리하는 아주 긴 세션'

test('who is at which issue, on the phone', { timeout: 170000 }, async (t) => {
  const it = await pc(t)
  const { owner, base, project } = it
  const here = project.split('/').at(-1)
  const other = await owner.api(base + '/projects', 'POST', { name: '다른 일', keyPrefix: 'OT' })
  const issue = await owner.api(project + '/issues', 'POST', { title: '로그인이 두 번 뜨는 문제' })
  const key = issue.issueKey ?? issue.key

  const session = (id, more) => ({
    id,
    projectId: here,
    areaId: 'main',
    agent: 'claude',
    title: id,
    parts: [],
    alive: true,
    open: false,
    startedAt: new Date().toISOString(),
    changedAt: new Date().toISOString(),
    ...more
  })
  const at = { issue: { id: issue.id, key } }
  const login = session('login', {
    ...at,
    title: long,
    state: 'done',
    say: '로그인을 고쳤어요. 확인해 주세요.',
    copy: { branch: 'aibo/login', waits: true }
  })
  const alerts = session('alerts', {
    ...at,
    agent: 'codex',
    title: '알림 설정 화면',
    state: 'working',
    copy: { branch: 'aibo/alerts', waits: true }
  })
  const before = session('before', { ...at, title: '원인 찾기', alive: false })
  let sessions = [login, alerts, before]

  const mine = await it.phone()
  const { page, button, sheet } = mine
  await page.route(
    (url) => url.pathname === base + '/sessions',
    (route) => route.fulfill({ json: sessions })
  )
  await page.routeWebSocket(/\/sessions\/[^/]+\/live/, (socket) => {
    socket.send(JSON.stringify({ type: 'ready' }))
    const rows = Array.from({ length: 40 }, (_, i) => `${i + 1}  apps/core/src/login.ts  ok`)
    socket.send(JSON.stringify({ type: 'data', data: rows.join('\r\n') + '\r\n> ' }))
  })
  const asked = []
  const merge = 'a'.repeat(40)
  let brought = () => ({ json: { files: ['M a', 'M b', 'A c'], behind: 0, merge } })
  const hindered = [{ status: 409, json: { code: 'merge_held', files: ['가격표.md'] } }]
  await page.route(
    (url) => url.pathname.endsWith('/bring'),
    (route) => {
      const method = route.request().method()
      asked.push(method)
      if (method === 'DELETE') assert.match(route.request().url(), new RegExp('merge=' + merge))
      if (method === 'DELETE') {
        if (hindered.length) return route.fulfill(hindered.shift())
        login.copy.waits = true
        return route.fulfill({ status: 204 })
      }
      const answer = brought()
      if (!answer.status) delete login.copy.waits
      return route.fulfill(answer)
    }
  )
  // What Aibo is asked to tell, and in which project.
  const told = []
  let busy = 0
  let composing
  let tasks = []
  await page.route(
    (url) => url.pathname === base + '/scheduled',
    (route) => route.fulfill({ json: tasks })
  )
  await page.route(
    (url) => url.pathname.endsWith('/companion'),
    async (route) => {
      const { action, id, prompt } = route.request().postDataJSON()
      const url = new URL(route.request().url())
      const where = url.pathname.split('/').at(-2) + url.search
      if (action === 'say') {
        told.push({ where, prompt })
        return route.fulfill({ json: { ok: true } })
      }
      if (action !== 'news') return route.continue()
      told.push({ where, news: true })
      if (busy-- > 0) return route.fulfill({ status: 409, json: { code: 'conversation_busy' } })
      await composing
      // As Core does it: what the sessions have to say first, and what was set for a time only
      // when they have nothing.
      const rest = sessions.filter((s) => !s.news || where !== s.projectId + area(s))
      if (rest.length === sessions.length) tasks = tasks.map((task) => ({ ...task, news: false }))
      sessions = rest
      const text =
        '로그인을 고쳤고 시험도 모두 통과했어요. 확인 화면은 이제 한 번만 떠요. 프로젝트로 가져올까요?'
      return route.fulfill({ json: { id, text, links: [] } })
    }
  )
  const area = (s) => (s.areaId === 'main' ? '' : '?area=' + s.areaId)
  await page.route(
    (url) => url.pathname.endsWith('/projects/' + other.id + '/areas'),
    (route) => route.fulfill({ json: [{ id: 'fix', name: '수정 작업' }] })
  )
  // As another phone, not as a keyboard that covers part of this one.
  const size = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  }
  const reread = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.goto(await it.key())
  await expect(button('아이보')).toBeVisible()

  await t.test('each row of the sessions says which issue it is about', async () => {
    await button(/^작업/).tap()
    const row = sheet.locator('.session').filter({ hasText: '아주 긴 세션' })
    await expect(row.locator('.key')).toHaveText(key)
    assert.ok(await row.locator('.key').evaluate((k) => k.scrollWidth <= k.clientWidth))
    await expect(sheet).not.toContainText('aibo/login')
    await picture(page, 'work')
  })

  await t.test('finished work is brought in with one touch, and taken out again', async () => {
    await sheet.locator('.session').filter({ hasText: '아주 긴 세션' }).tap()
    const bring = button('프로젝트로 가져오기')
    await touchable(bring)
    await touchable(button(key))
    await expect(page.locator('.xterm-rows')).toContainText('login.ts')
    const screen = () => page.locator('.screen').boundingBox()
    // It slides in first.
    await expect.poll(async () => (await screen()).x).toBe(0)
    const stood = await screen()
    assert.ok((await bring.boundingBox()).y < stood.y)
    await picture(page, 'session')
    await bring.tap()
    await expect(page.locator('.toast')).toContainText('파일 3개를 프로젝트로 가져왔어요.')
    await expect(bring).toHaveCount(0)
    await touchable(button('되돌리기'))
    assert.deepEqual(await screen(), stood, 'the screen of the session does not move')
    await picture(page, 'brought')
    // While a program holds a file nothing happens, and the way back stays.
    await button('되돌리기').tap()
    await expect(page.locator('.toast')).toContainText('그 프로그램을 닫고 다시 해 주세요. (가격표.md)')
    await touchable(button('되돌리기'))
    await picture(page, 'held')
    await button('되돌리기').tap()
    await expect(page.locator('.toast')).toContainText('되돌렸어요.')
    await expect(bring).toBeVisible()
    assert.deepEqual(asked, ['POST', 'DELETE', 'DELETE'])
  })

  await t.test('nothing to bring is said', async () => {
    brought = () => ({ json: { files: [], behind: 0 } })
    await button('프로젝트로 가져오기').tap()
    await expect(page.locator('.toast')).toContainText('프로젝트에 가져올 것이 없어요.')
    login.copy.waits = true
    await reread()
  })

  await t.test('what is in the way is said, and can be left to Aibo', async () => {
    const files = ['src/a.ts', '가격표.md', 'c.txt', 'd.txt']
    brought = () => ({ status: 409, json: { code: 'merge_in_the_way', files } })
    await button('프로젝트로 가져오기').tap()
    const toast = page.locator('.toast')
    await expect(toast).toContainText(
      '이 파일들에 커밋하지 않은 변경이 있어요. (src/a.ts, 가격표.md, c.txt …)'
    )
    const leave = toast.getByRole('button')
    await touchable(leave)
    await picture(page, 'in-the-way')
    await leave.tap()
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => told.find((m) => m.prompt)).toBeTruthy()
    const { where, prompt } = told.find((m) => m.prompt)
    assert.equal(where, here)
    assert.ok(prompt.includes(long) && prompt.includes('프로젝트로 가져오고'), prompt)
  })

  await t.test('nothing is offered while the session is working', async () => {
    await button(/^작업/).tap()
    await sheet.locator('.session').filter({ hasText: '알림 설정 화면' }).tap()
    await expect(button(key)).toBeVisible()
    await expect(button('프로젝트로 가져오기')).toHaveCount(0)
    await button(key).tap()
  })

  await t.test('an issue shows who is at it, and leads there', async () => {
    const rows = sheet.locator('.at-work button')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('아주 긴 세션')
    await expect(rows.nth(0)).toContainText('끝남')
    await expect(rows.nth(2)).toContainText('원인 찾기')
    await touchable(rows.nth(1))
    await picture(page, 'issue')
    await size(320, 640)
    await page.addStyleTag({ content: ':root { font-size: 23px } small { font-size: 18px }' })
    await rows.nth(2).scrollIntoViewIfNeeded()
    await picture(page, 'issue-narrow')
    await rows.nth(0).tap()
    for (const one of [button(key), button('프로젝트로 가져오기')]) await touchable(one)
    await picture(page, 'session-narrow')
    await page.locator('.terminal').getByRole('button', { name: '뒤로' }).tap()
    await expect(rows).toHaveCount(3)
    await button('아이보').tap()
    await button(/^작업/).tap()
    await picture(page, 'work-narrow')
    await button('아이보').tap()
    await size(402, 874)
  })

  await t.test('the marks among all issues lead to the session, too', async () => {
    await button('이슈').tap()
    await sheet.locator('.more').tap()
    const marks = page.locator('.original .at-marks button')
    await expect(marks).toHaveCount(2)
    await touchable(marks.first())
    await picture(page, 'all-issues')
    await marks.first().tap()
    await expect(page.locator('.terminal header')).toContainText('아주 긴 세션')
    await page.locator('.terminal').getByRole('button', { name: '뒤로' }).tap()
    await expect(marks).toHaveCount(2)
    await page.locator('.original').getByRole('button', { name: '뒤로' }).tap()
    await button('아이보').tap()
  })

  await t.test('news from elsewhere is said for a moment, with the place it is from', async () => {
    // The words above were only caught by the test, so nothing would ever answer them.
    await page.reload()
    await expect(button('아이보')).toBeVisible()
    told.length = 0
    busy = 1
    const elsewhere = { projectId: other.id, state: 'done', news: 'done' }
    sessions = [
      session('there', elsewhere),
      session('there-too', elsewhere),
      session('there-fix', { ...elsewhere, areaId: 'fix' }),
      session('mine', { state: 'done', news: 'done' })
    ]
    await reread()
    const toast = page.locator('.toast')
    await expect(toast.locator('small')).toHaveText('다른 일', { timeout: 20000 })
    await expect(toast).toContainText('로그인을 고쳤고 시험도 모두 통과했어요.')
    await picture(page, 'news')
    await expect(toast.locator('small')).toHaveText('다른 일 · 수정 작업', { timeout: 20000 })
    await page.waitForTimeout(11000)
    assert.deepEqual(
      told.map((m) => m.where),
      [here, other.id, other.id + '?area=fix', here],
      'the open project first and again after being busy, then each other place once'
    )
  })

  await t.test('the button of the notice opens what it is about', async () => {
    // A work area has no conversation on the phone. Its session is there to see.
    await page.locator('.toast').getByRole('button', { name: '결과 보기' }).tap()
    await expect(page.locator('.terminal header')).toContainText('there-fix')
    await page.locator('.terminal').getByRole('button', { name: '뒤로' }).tap()
    await button('이슈').tap()
    // Now the first project is the one that is not on screen.
    sessions = [session('again', { state: 'error', news: 'error' })]
    await reread()
    const open = page.locator('.toast').getByRole('button', { name: '결과 보기' })
    await touchable(open)
    await open.tap()
    await expect(button('아이보')).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('.hud .glass').first()).toContainText('드래곤')
  })

  await t.test('what was set for a time is told after the sessions, and only once', async () => {
    told.length = 0
    sessions = [session('both', { state: 'done', news: 'done' })]
    const last = { at: new Date().toISOString(), text: '마감이 두 개예요.' }
    const task = { id: 'morning', name: '아침 정리', cron: '0 9 * * *', on: true, news: true, last }
    tasks = [{ ...task, task: '', projectId: here, made: [], next: null, running: false }]
    // Both are there from the start, as after opening the app.
    await page.reload()
    await expect.poll(() => tasks[0].news, { timeout: 20000 }).toBe(false)
    await page.waitForTimeout(4000)
    assert.deepEqual(
      told.map((m) => m.where),
      [here, here]
    )
  })

  await t.test('news that arrives after a switch of project is said, with its place', async () => {
    await page.reload()
    await expect(button('아이보')).toBeVisible()
    told.length = 0
    const ready = Promise.withResolvers()
    composing = ready.promise
    sessions = [session('later', { state: 'done', news: 'done' })]
    await reread()
    await expect.poll(() => told.length, { timeout: 20000 }).toBe(1)
    await page.locator('.hud .glass').first().tap()
    await sheet.getByRole('radio', { name: '다른 일' }).tap()
    await expect(page.locator('.hud .glass').first()).toContainText('다른 일')
    ready.resolve()
    const toast = page.locator('.toast')
    await expect(toast.locator('small')).toHaveText('드래곤')
    await expect(toast).toContainText('로그인을 고쳤고 시험도 모두 통과했어요.')
  })
})

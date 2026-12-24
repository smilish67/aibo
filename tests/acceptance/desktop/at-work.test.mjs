import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

const shots = async (page, name) => {
  if (!process.env.AIBO_WORK_SHOTS) return
  // Notices fade in.
  await page.waitForTimeout(500)
  await page.screenshot({ path: process.env.AIBO_WORK_SHOTS + '/' + name + '.png' })
}
const long = '로그인할 때 확인 화면이 두 번 뜨는 문제를 고치고 시험까지 하기'

/** The Core answers as it does. Only the sessions, which live with the window of the PC, are played. */
async function scene(t) {
  const env = await desktop(t)
  const { page, api, ws, root, tab } = env
  const project = root.split('/').at(-1)
  const first = await api(root + '/issues', { title: '로그인 확인 화면' })
  const second = await api(root + '/issues', { title: long })
  const other = await api(ws + '/projects', { name: '다른 프로젝트' })
  const yesterday = new Date(Date.now() - 864e5).toISOString()
  const session = (title, values) => ({
    id: randomUUID(),
    projectId: project,
    areaId: 'main',
    agent: 'claude',
    title,
    named: true,
    parts: [],
    alive: true,
    open: false,
    startedAt: yesterday,
    changedAt: yesterday,
    ...values
  })
  const issue = (row) => ({ id: row.id, key: row.issueKey })
  const sessions = {
    working: session('로그인 고치기', {
      state: 'working',
      issue: issue(first),
      copy: { branch: 'aibo/1a2b3c4d' }
    }),
    done: session(long, {
      agent: 'codex',
      state: 'done',
      issue: issue(second),
      copy: { branch: 'aibo/5e6f7a8b', waits: true }
    }),
    asking: session('알림 설정 화면을 새로 만들기', {
      agent: 'agy',
      state: 'blocked',
      kind: 'question',
      issue: issue(second)
    }),
    past: session('지난번 조사', {
      alive: false,
      issue: issue(second),
      copy: { branch: 'aibo/9c0d1e2f', waits: true }
    }),
    loose: session('문서 손보기', { alive: false, copy: { branch: 'aibo/3a4b5c6d', waits: true } })
  }
  const sent = { bring: [], back: [], asked: [] }
  const answers = []
  const hindered = []
  await page.route(
    (url) => url.pathname.startsWith(ws + '/sessions'),
    async (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === ws + '/sessions') return route.fulfill({ json: Object.values(sessions) })
      if (!pathname.endsWith('/bring')) return route.fulfill({ json: {} })
      const id = pathname.split('/').at(-2)
      if (route.request().method() === 'DELETE') {
        sent.back.push(id + new URL(route.request().url()).search)
        return route.fulfill(hindered.shift() ?? { status: 204 })
      }
      sent.bring.push(id)
      return route.fulfill(answers.shift())
    }
  )
  await page.route(
    (url) => url.pathname.endsWith('/instructions'),
    async (route) => {
      const id = await route.request().headerValue('x-aibo-turn')
      const { pathname } = new URL(route.request().url())
      sent.asked.push({ pathname, body: route.request().postData() })
      await route.fulfill({
        contentType: 'application/x-ndjson',
        body: JSON.stringify({ type: 'result', result: { id, text: '살펴볼게요.' } }) + '\n'
      })
    }
  )
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    })
    observer.observe(document, { childList: true })
    window.aiboTerminal = {
      watch(changed) {
        window.sessionsChanged = changed
        return () => {}
      },
      open(target, cols, rows, receive) {
        receive({ type: 'ready' })
        return { write() {}, resize() {}, ack() {}, close() {} }
      }
    }
  })
  await page.reload()
  await tab('보드').waitFor()
  const changed = () => page.evaluate(() => window.sessionsChanged())
  const rail = page.locator('.d-rail')
  const row = (s) => rail.getByTestId('session').filter({ hasText: s.title })
  const notice = page.locator('.d-toast')
  return { ...env, first, second, other, sessions, sent, answers, hindered, changed, rail, row, notice }
}

const still = async (locator) => JSON.stringify(await locator.boundingBox())

test('A row in the list shows the issue and the copy, and each leads to its place', async (t) => {
  const { page, sessions, rail, row, first, second } = await scene(t)
  const working = row(sessions.working)
  const done = row(sessions.done)
  await expect(working.getByRole('button', { name: first.issueKey + ' 열기' })).toBeVisible()
  await expect(
    working.getByRole('img', { name: '자기 복사본에서 작업해요 (aibo/1a2b3c4d)' })
  ).toBeVisible()
  const waits = done.getByRole('img', { name: '복사본에 아직 프로젝트에 없는 것이 있어요' })
  await expect(waits).toBeVisible()
  const colour = (l) => l.evaluate((el) => getComputedStyle(el).color)
  assert.notEqual(await colour(waits), await colour(working.locator('.ws-copy')))
  await rail.getByRole('button', { name: /지난 세션/ }).click()
  // The time gives way to the key, and stays where there is only the sign.
  await expect(row(sessions.past).locator('small')).toHaveCount(0)
  await expect(row(sessions.loose).locator('small')).toHaveText('어제')
  await shots(page, 'list')

  // What a session needs from the person has the room. Its issue is in the menu.
  await expect(row(sessions.asking).locator('em')).toHaveText('질문 있음')
  await expect(row(sessions.asking).locator('.ws-key')).toHaveCount(0)
  await row(sessions.asking).click({ button: 'right' })
  await expect(
    page.getByRole('menuitem', { name: second.issueKey + ' 열기', exact: true })
  ).toBeVisible()
  await page.keyboard.press('Escape')

  for (const s of [sessions.done, sessions.past]) {
    const key = row(s).locator('.ws-key')
    const sign = row(s).locator('.ws-copy')
    const before = [await still(key), (await sign.count()) && (await still(sign))]
    await row(s).hover()
    await expect(row(s).locator('.ws-close')).toHaveCSS('opacity', '0.8')
    assert.deepEqual([await still(key), (await sign.count()) && (await still(sign))], before)
    const [k, x] = [await key.boundingBox(), await row(s).locator('.ws-close').boundingBox()]
    assert(k.x + k.width <= x.x, 'the key and the button that closes do not overlap')
  }
  await shots(page, 'list-hover')
  for (const s of Object.values(sessions)) {
    const fits = await row(s).evaluate((el) =>
      [...el.querySelectorAll('.ws-copy,.ws-key,em,small')].every((part) => {
        const [a, b] = [part.getBoundingClientRect(), el.getBoundingClientRect()]
        return a.left >= b.left && a.right <= b.right && part.scrollWidth <= part.clientWidth + 1
      })
    )
    assert(fits, 'signs are whole in the row of ' + s.title)
  }

  await done.locator('.ws-key').focus()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await expect(detail.getByRole('heading', { name: second.title })).toBeVisible()
})

test('The issue shows who is at it, and one press leads into the session', async (t) => {
  const { page, sessions, changed, button, first, second } = await scene(t)
  await page.getByTitle('이슈', { exact: true }).click()
  const issue = (row) => page.locator('.plane article[data-issue="' + row.id + '"]')
  const marks = issue(second).locator('.ws-marks button')
  await expect(marks).toHaveCount(3)
  await expect(issue(first).locator('.ws-marks button')).toHaveCount(1)
  await shots(page, 'issues-list')

  await issue(second).locator('.aw-open').click()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const lines = detail.locator('.ws-at button')
  await expect(lines).toHaveCount(3)
  await expect(lines.last()).toContainText('지난번 조사')
  await expect(lines.last()).toContainText('어제')
  await expect(lines.last()).toHaveAttribute('data-rest', 'true')
  await shots(page, 'issue-detail')
  await page.setViewportSize({ width: 600, height: 400 })
  await shots(page, 'issue-detail-small')
  assert(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  for (const line of await lines.all())
    assert(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await button('상세 닫기').click()
  await shots(page, 'issues-list-small')
  const [mark, title] = [
    await issue(second).locator('.ws-marks').boundingBox(),
    await issue(second).locator('.aw-open').boundingBox()
  ]
  assert(mark.x >= title.x + title.width, 'the marks cover nothing of the row')
  await page.setViewportSize({ width: 1620, height: 920 })
  await button('칸반 보기').click()
  await expect(marks).toHaveCount(3)
  await shots(page, 'issues-cards')

  // Nothing at all once nobody is or was at it, without opening anything anew.
  delete sessions.working
  await changed()
  await expect(issue(first).locator('.ws-marks')).toHaveCount(0)

  await marks.first().focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.plane')).toHaveCount(0)
  await expect(page.getByRole('tab', { selected: true })).toContainText(sessions.done.title)
})

test('Bringing in says how it went, can be undone, and can be left to Aibo', async (t) => {
  const { page, sessions, row, notice, sent, answers, hindered, other, root } = await scene(t)
  const menu = page.getByRole('menuitem')
  await row(sessions.working).click({ button: 'right' })
  await expect(menu.first()).toHaveText(/^\S+ 열기$/)
  await expect(menu.filter({ hasText: '프로젝트로 가져오기' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const bring = async () => {
    await row(sessions.done).locator('button').first().focus()
    await page.keyboard.press('Shift+F10')
    await expect(menu.first()).toHaveText('프로젝트로 가져오기')
    await page.keyboard.press('Enter')
  }
  const files = ['M a.ts', 'M b.ts', 'A c.ts']
  answers.push({ json: { files, behind: 0, merge: 'a'.repeat(40) } })
  await bring()
  await expect(notice.filter({ hasText: '파일 3개를 프로젝트로 가져왔어요.' })).toBeVisible()
  await shots(page, 'brought')
  // While a program holds a file nothing happens, and the way back stays.
  const undo = notice.getByRole('button', { name: '실행 취소', exact: true })
  hindered.push({ status: 409, json: { code: 'merge_held', files: ['a.ts'] } })
  await undo.click()
  await expect(notice.filter({ hasText: '그 프로그램을 닫고 다시 해 주세요. (a.ts)' })).toBeVisible()
  await shots(page, 'held')
  await undo.click()
  await expect(notice.filter({ hasText: '되돌렸어요.' })).toBeVisible()
  assert.deepEqual(sent.back, Array(2).fill(sessions.done.id + '?merge=' + 'a'.repeat(40)))

  answers.push({ json: { files: [], behind: 0 } })
  await bring()
  await expect(notice.filter({ hasText: '프로젝트에 가져올 것이 없어요.' })).toBeVisible()

  const refuse = (code) => ({ status: 409, json: { code } })
  answers.push(refuse('session_working'))
  await bring()
  const working = notice.filter({ hasText: '세션이 아직 작업 중이에요.' })
  await expect(working).toBeVisible()
  await expect(notice.getByRole('button', { name: '아이보에게 맡기기', exact: true })).toHaveCount(0)

  answers.push(refuse('merge_conflict'))
  await bring()
  await expect(notice.filter({ hasText: '그사이에 프로젝트의 같은 곳이 바뀌었어요.' })).toBeVisible()
  await shots(page, 'in-the-way')
  await notice.getByRole('button', { name: '아이보에게 맡기기', exact: true }).click()
  await expect.poll(() => sent.asked.length).toBe(1)
  assert.equal(sent.asked[0].pathname, root + '/instructions')
  assert.match(sent.asked[0].body, /세션의 작업을 프로젝트로 가져오고/)

  // From another project, its own project comes forward first.
  await page.locator('.d-rail').getByTitle(other.name, { exact: true }).click()
  await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', other.id)
  answers.push(refuse('merge_in_the_way'))
  await bring()
  await notice.getByRole('button', { name: '아이보에게 맡기기', exact: true }).click()
  await expect.poll(() => sent.asked.length).toBe(2)
  assert.equal(sent.asked[1].pathname, root + '/instructions')
  await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', root.split('/').at(-1))
})

test('News of a session reaches the person in another project, and leads back there', async (t) => {
  const { page, api, ws, root, sessions, changed, notice, other } = await scene(t)
  const here = page.locator('.d-desk:visible')
  const area = await api(root + '/areas', { name: '알림 고치기' })
  const asked = []
  let busy = 1
  const told = '로그인을 고쳤고 시험도 통과했어요.'
  await page.route(
    (url) => url.pathname.endsWith('/companion'),
    async (route) => {
      const { action, id } = route.request().postDataJSON()
      if (action !== 'news') return route.fallback()
      const { pathname, searchParams } = new URL(route.request().url())
      const [project, where] = [pathname.split('/').at(-2), searchParams.get('area') ?? 'main']
      asked.push([project, where])
      if (busy-- > 0) return route.fulfill({ status: 409, json: { code: 'conversation_busy' } })
      for (const s of Object.values(sessions))
        if (s.projectId === project && s.areaId === where) delete s.news
      await route.fulfill({
        contentType: 'application/x-ndjson',
        body: JSON.stringify({ type: 'result', result: { id, text: told, links: [] } }) + '\n'
      })
      await changed()
    }
  )
  await page.locator('.d-rail').getByTitle(other.name, { exact: true }).click()
  await expect(here).toHaveAttribute('data-project', other.id)

  // What is on screen comes first, also when it has to be asked for a second time.
  sessions.mine = { ...sessions.done, id: randomUUID(), projectId: other.id, news: 'done' }
  sessions.done.news = 'done'
  sessions.past.areaId = area.id
  sessions.past.news = 'done'
  await changed()
  const project = root.split('/').at(-1)
  await expect.poll(() => asked.length, { timeout: 30000 }).toBe(4)
  assert.deepEqual(asked, [
    [other.id, 'main'],
    [other.id, 'main'],
    [project, 'main'],
    [project, area.id]
  ])
  const last = notice.filter({ hasText: '기록실 · 알림 고치기' })
  await expect(last).toContainText(told)
  await shots(page, 'news')
  await expect(here).toHaveAttribute('data-project', other.id)
  await last.getByRole('button', { name: '작업공간 열기', exact: true }).click()
  await expect(here).toHaveAttribute('data-project', project)
  // The words are in the conversation they belong to.
  await expect(page.locator('.st-subtitle').filter({ hasText: told })).toBeVisible()
})

test('News about a session elsewhere leaves the screen alone and offers the way there', async (t) => {
  const { page, sessions, changed, notice, other } = await scene(t)
  const here = page.locator('.d-desk:visible')
  const told = '로그인을 고쳤어요. 화면에서 확인해 보세요.'
  const from = sessions.done.projectId
  await page.route(
    (url) => url.pathname.endsWith('/companion'),
    async (route) => {
      const { action, id } = route.request().postDataJSON()
      if (action !== 'news') return route.fallback()
      delete sessions.done.news
      // While telling it, Aibo asks for the session to be put in front.
      const frames = [
        { type: 'tab', tabId: sessions.done.id, session: true },
        { type: 'result', result: { id, text: told, links: [] } }
      ]
      await route.fulfill({
        contentType: 'application/x-ndjson',
        body: frames.map((frame) => JSON.stringify(frame) + '\n').join('')
      })
      await changed()
    }
  )
  await page.locator('.d-rail').getByTitle(other.name, { exact: true }).click()
  await expect(here).toHaveAttribute('data-project', other.id)
  sessions.done.news = 'done'
  await changed()
  const last = notice.filter({ hasText: told })
  await expect(last).toBeVisible({ timeout: 20000 })
  await expect(here).toHaveAttribute('data-project', other.id)
  await last.getByRole('button', { name: '결과 보기', exact: true }).click()
  await expect(here).toHaveAttribute('data-project', from)
  await expect(page.getByRole('tab', { selected: true })).toContainText(sessions.done.title)
})

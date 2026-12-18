// Run against the built desktop and an isolated, loopback Core. Simulate
// Plane's trash transition in this test's private DB, never via a test route.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { connect, sql } from '../../../apps/core/db/connect.ts'
import { createApp } from '../../../apps/core/src/app.ts'
import { installSecurity } from '../../../apps/core/src/security/index.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installShell } from '../../../apps/core/src/shell.ts'

for (const key of ['PUBLIC_ORIGIN', 'VOICE_URL', 'GOOGLE_CLIENT_ID', 'AIBO_MODEL_URL', 'AIBO_MODEL_KEY'])
  delete process.env[key]

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'buzz-issue-'))
  const db = await connect('sqlite::memory:')
  let security, browser, app
  const errors = []
  t.after(async () => {
    await browser?.close()
    await app?.close()
    await rm(dir, { recursive: true, force: true })
    assert.deepEqual(errors, [])
  })
  app = await createApp(
    db,
    [
      installSecurity,
      installWork,
      installDesk,
      installCharacters,
      installShell,
      async (ctx) => {
        security = ctx.security
      }
    ],
    dir
  )
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-gpu']
  })
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    locale: 'ko-KR',
    serviceWorkers: 'block'
  })
  page.on('pageerror', (e) => errors.push(e.name))
  page.setDefaultTimeout(8000)
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort()
  )
  await page.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (socket) => socket.close()
  )
  async function api(path, data, method = data ? 'POST' : 'GET', status = 200) {
    const response = await page.request.fetch(origin + path, { data, method, headers: { origin } })
    assert.equal(response.status(), status, method + ' ' + path.split('?')[0])
    return response.json()
  }
  const { user } = await api('/api/auth/register', {
    email: randomUUID() + '@example.invalid',
    name: '검수자',
    password: randomUUID()
  })
  const [workspace] = await api('/api/workspaces')
  const ws = '/api/workspaces/' + workspace.id
  const project = await api(ws + '/projects', { name: '독서 모임', keyPrefix: 'BOOK' })
  const room = await api(ws + '/channels', { name: '공부', projectId: project.id })
  const channel = ws + '/channels/' + room.id
  const path = channel + '/messages'
  const enter = async () => {
    await page.locator('.d-network.online').waitFor()
    if (!(await page.locator('.aibo-work.bz').isVisible()))
      await page.getByTitle('채널', { exact: true }).click()
    await page.locator('.bz-title').waitFor()
  }
  const change = (issueId) =>
    security.publish(
      { workspaceId: workspace.id },
      { type: 'issue:changed', projectId: project.id, issueId }
    )
  async function trash(issueId, notify = true) {
    const trashId = randomUUID()
    await db.transaction(async (tx) => {
      await tx.rows(sql`INSERT INTO work_trash(id,project_id,kind,target_id,label,actor_id)
        VALUES(${trashId},${project.id},'issues',${issueId},'검증',${user.id})`)
      await tx.rows(sql`UPDATE issues SET trash_id=${trashId} WHERE id=${issueId}`)
    })
    if (notify) await change(issueId)
    return async (notify = true) => {
      await db.rows(sql`DELETE FROM work_trash WHERE id=${trashId}`)
      if (notify) await change(issueId)
    }
  }
  async function reconnect() {
    const next = page.waitForEvent('websocket')
    for (const socket of app.websocketServer.clients) socket.close(1012)
    await next
    await page.locator('.d-network.online').waitFor()
  }
  return { page, api, enter, origin, ws, channel, path, project, trash, reconnect, db }
}

async function shot(page, name) {
  if (process.env.BUZZ_SHOTS)
    await page.screenshot({ path: join(process.env.BUZZ_SHOTS, name + '.png'), animations: 'disabled' })
}

test('Buzz issue chip · live state, thread, stale click, Trash, reconnect and restored deep link', async (t) => {
  const { page, api, enter, origin, ws, path, project, trash, reconnect } = await setup(t)
  const message = await api(path, {
    contentMd: '다음 모임에서 읽을 자료 정리\n읽을 부분을 함께 정해요.'
  })
  const promote = path + '/' + message.id + '/promote'
  await page.goto(origin)
  await enter()
  const article = page.locator('.aw-conversation article')
  await article.click({ button: 'right' })
  const pending = page.waitForResponse((r) => r.url().endsWith(promote))
  await page.getByRole('button', { name: '이슈로 만들기' }).click()
  const issue = await (await pending).json()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await detail.getByText(issue.title, { exact: true }).waitFor()
  await enter()
  const chip = article.locator('button.bz-issue')
  await chip.filter({ hasText: 'BOOK-1' }).getByText('백로그').waitFor()
  await page.reload()
  await enter()
  await chip.getByText('백로그').waitFor()
  await shot(page, 'issue-link-1366')
  const states = await api(ws + '/projects/' + project.id + '/states')
  const done = states.find((s) => s.stateGroup === 'completed')
  const started = states.find((s) => s.stateGroup === 'started')
  const update = (state) => api(ws + '/issues/' + issue.id, { stateId: state.id }, 'PATCH')
  await update(started)
  await chip.getByText('진행 중').waitFor()
  await article.press('t')
  const root = page.locator('.aw-thread .bz-root')
  await root.locator('.bz-issue').getByText('진행 중').waitFor()
  await update(done)
  await root.locator('.bz-issue').getByText('완료').waitFor()
  await page.keyboard.press('Escape')
  await chip.getByText('완료').waitFor()
  const restore = await trash(issue.id)
  const removed = article.locator('[data-issue-status=trashed]')
  await removed.filter({ hasText: /BOOK-1 삭제됨.*독서 모임.*휴지통/ }).waitFor()
  assert.equal(await chip.count(), 0)
  assert.equal(await removed.getByRole('button').count(), 0)
  await article.press('Shift+F10')
  await page.getByRole('dialog').waitFor()
  assert.equal(await page.getByText('이슈로 만들기', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await api(promote, {}, 'POST', 409)
  await page.reload()
  await enter()
  await removed.waitFor()
  await page.setViewportSize({ width: 560, height: 650 })
  await removed.scrollIntoViewIfNeeded()
  await shot(page, 'issue-trash-560')
  assert(
    await removed.evaluate(
      (e) =>
        e.scrollWidth <= e.clientWidth + 1 &&
        e.closest('.aw-message').scrollWidth <= e.closest('.aw-message').clientWidth + 1
    )
  )
  await restore(false)
  // ws:ready triggers both the feed reload and a mounted-link refresh. Drain
  // the latter before simulating a deletion the client cannot know about.
  const refresh = page.waitForResponse((r) => r.url().includes('/issue-links?ids=' + message.id))
  await reconnect()
  const [restored] = await (await refresh).json()
  assert.equal(restored.linkedIssue.status, 'active')
  await chip.getByText('완료').waitFor()
  const restoreAgain = await trash(issue.id, false)
  // No invalidation was delivered. A click must re-check the same visible
  // message rather than opening the stale issue detail.
  await chip.click()
  await removed.waitFor()
  assert.equal(await detail.count(), 0)
  await restoreAgain()
  await chip.getByText('완료').waitFor()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await chip.focus()
  await shot(page, 'issue-restored-1920')
  await page.keyboard.press('Enter')
  await detail.getByText(issue.title, { exact: true }).waitFor()
  assert.equal((await api(ws + '/projects/' + project.id + '/issues')).length, 1)
})

test('Buzz issue chip · many visible links need no requests per message and reconnect in a batch', async (t) => {
  const { page, api, enter, origin, path, channel, reconnect } = await setup(t)
  for (let i = 0; i < 12; i++) {
    const message = await api(path, { contentMd: '이번 주 독서 기록 ' + i })
    await api(path + '/' + message.id + '/promote', {})
  }
  await page.goto(origin)
  await page.locator('.d-network.online').waitFor()
  let lookups = 0
  const batches = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (/\/(issues|messages)\/[^/]+$/.test(url.pathname)) lookups++
    if (url.pathname === channel + '/issue-links')
      batches.push(url.searchParams.get('ids').split(',').length)
  })
  await enter()
  const chips = page.locator('article button.bz-issue')
  await chips.nth(11).waitFor()
  assert.equal(await chips.count(), 12)
  assert.equal(lookups, 0)
  assert.deepEqual(batches, [])
  const refreshed = page.waitForResponse((r) => new URL(r.url()).pathname === channel + '/issue-links')
  await reconnect()
  await refreshed
  assert.deepEqual(batches, [12])
  assert.equal(lookups, 0)
  await chips.nth(11).getByText('백로그').waitFor()
})

test('Buzz issue chip · transient failure retries without opening, inaccessible links expose no target', async (t) => {
  const { page, api, enter, origin, ws, path, channel, db } = await setup(t)
  const message = await api(path, { contentMd: '연결 상태 확인' })
  const issue = await api(path + '/' + message.id + '/promote', {})
  const other = await api(ws + '/projects', { name: '다른 사업', keyPrefix: 'DIFF' })
  const target = await api(ws + '/projects/' + other.id + '/issues', { title: '다른 프로젝트의 업무' })
  await page.goto(origin)
  await enter()
  const article = page.locator('article.aw-message')
  const chip = article.locator('button.bz-issue')
  await chip.getByText(issue.issueKey).waitFor()
  const match = (url) => url.pathname === channel + '/issue-links'
  await page.route(match, (route) => route.abort(), { times: 1 })
  await chip.click()
  await article.getByRole('button', { name: '다시 확인' }).click()
  await chip.getByText(issue.issueKey).waitFor()
  await db.rows(sql`UPDATE messages SET linked_issue_id=${target.id} WHERE id=${message.id}`)
  await chip.click()
  const unavailable = article.locator('[data-issue-status=unavailable]')
  await unavailable.waitFor()
  await page.reload()
  await enter()
  await unavailable.waitFor()
  assert.equal(await chip.count(), 0)
  assert.equal(await unavailable.getByRole('button').count(), 0)
  const markup = await article.evaluate((e) => e.outerHTML)
  for (const field of [target.id, target.issueKey, target.title, other.name, '휴지통'])
    assert(!markup.includes(field))
  await article.press('Shift+F10')
  await page.getByRole('dialog').waitFor()
  assert.equal(await page.getByText('이슈로 만들기', { exact: true }).count(), 0)
})

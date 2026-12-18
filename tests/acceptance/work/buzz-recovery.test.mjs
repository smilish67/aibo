// Independent review reproductions, running against the built desktop and a
// fresh loopback Core. Only the indicated transfer requests are interrupted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { desktop } from '../desktop/fixture.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const input = (page, name = '메시지') => page.getByRole('textbox', { name, exact: true })
const channel = (page, name) => page.locator('.bz-room').filter({ hasText: name })
const shot = async (page, name) => {
  if (process.env.BUZZ_SHOTS)
    await page.screenshot({ path: process.env.BUZZ_SHOTS + '/' + name + '.png', animations: 'disabled' })
}
const focused = async (el) => assert(await el.evaluate((node) => node === document.activeElement))
async function section(page, name = '채널') {
  await page.getByTitle(name, { exact: true }).click()
  await page.locator('.aibo-work[aria-label="' + name + '"]').waitFor()
}
async function user(t, app, role = 'member', name = '가을') {
  const origin = new URL(app.page.url()).origin
  const browser = app.page.context().browser()
  const context = await browser.newContext({
    locale: 'ko-KR',
    viewport: { width: 1640, height: 850 },
    serviceWorkers: 'block'
  })
  const errors = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  await context.route(
    (url) => url.origin !== origin,
    (r) => r.abort()
  )
  await context.routeWebSocket(
    (url) => url.origin !== origin.replace('http:', 'ws:'),
    (s) => s.close()
  )
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.name))
  const api = async (path, data, method = data ? 'POST' : 'GET', status = 200) => {
    const r = await page.request.fetch(origin + path, { method, data, headers: { origin } })
    assert.equal(r.status(), status, method + ' ' + path.split('?')[0])
    return r.json()
  }
  const creds = { email: randomUUID() + '@example.invalid', password: randomUUID() }
  const { user } = await api('/api/auth/register', { ...creds, name })
  await app.api(app.ws + '/invites', { userId: user.id, role })
  const open = async () => {
    await page.goto(origin)
    await page.locator('.d-network.online').waitFor()
    await section(page)
  }
  return { page, api, user, creds, open }
}
async function create(app, name, extra = {}) {
  const room = await app.api(app.ws + '/channels', { name, projectId: app.id, ...extra })
  return app.ws + '/channels/' + room.id
}
const stopPost = (route) => (route.request().method() === 'POST' ? route.abort() : route.continue())
const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('로컬 시험') })
const pending = (page) => page.locator('article[data-delivery=unknown], article[data-delivery=failed]')
const sent = (page) => page.locator('article[data-delivery=sent]')
async function until(check) {
  for (let n = 0; n < 80; n++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail('Expected Core state did not arrive')
}

test('Buzz revision · drawer owns focus, blocks hidden sends and receipts, returns Escape to the opener', async (t) => {
  const app = await desktop(t)
  const { page, api, button } = app
  const peer = await user(t, app)
  const room = await create(app, '안내')
  const path = room + '/messages'
  await page.setViewportSize({ width: 560, height: 650 })
  await section(page)
  await input(page).fill('편집 중')
  const open = button('대화 목록 열기')
  await open.click()
  const search = page.locator('.bz-search input')
  await focused(search)
  await page.keyboard.press('Escape')
  await focused(open)
  await page.locator('.bz-sidebar').waitFor({ state: 'hidden' })
  await open.click()
  await page.keyboard.press('Control+l')
  await focused(search)
  await page.keyboard.insertText('가려진 입력')
  await page.keyboard.press('Enter')
  const hidden = page.locator('.aw-composer textarea')
  assert(await hidden.evaluate((node) => !!node.closest('[inert]')))
  assert.equal(await hidden.inputValue(), '편집 중')
  assert.equal((await api(path)).length, 0)
  await peer.api(path, { contentMd: '목록을 보는 중' })
  await sent(page).waitFor({ state: 'attached' })
  await shot(page, 'drawer-560')
  await page.keyboard.press('Escape')
  await focused(search)
  assert.equal((await api(room)).unreadCount, 1)
  await page.keyboard.press('Escape')
  await focused(open)
  await until(async () => (await api(room)).unreadCount === 0)
  await open.click()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.locator('.bz-sidebar[data-open=false]').waitFor()
  await page.keyboard.press('Control+l')
  await focused(input(page))
  await page.setViewportSize({ width: 560, height: 650 })
  await input(page).press('Enter')
  await sent(page).filter({ hasText: '편집 중' }).waitFor()
  assert.equal((await api(path)).length, 2)
  await input(page).press('ArrowUp')
  await page.keyboard.press('t')
  const reply = input(page, '스레드 답장')
  await reply.waitFor()
  await page.keyboard.press('Control+l')
  await focused(reply)
  assert(await hidden.first().evaluate((node) => !!node.closest('[inert]')))
  await page.keyboard.press('Escape')
  await input(page).waitFor()
})

test(
  'Buzz revision · aborted send and staged file survive navigation, retry only sends the original row once',
  { timeout: 40000 },
  async (t) => {
    const app = await desktop(t)
    const { page, api, button, response } = app
    const path = (await create(app, '기록')) + '/messages'
    const other = (await create(app, '독서')) + '/messages'
    await section(page)
    await channel(page, '기록').click()
    const editor = input(page)
    await editor.fill('미전송 원고')
    await page.locator('.aw-composer input[type=file]').setInputFiles(file('첨부문서.txt'))
    await page.getByText(/준비됨/).waitFor()
    let originalId
    await page.route('**' + path, (r) => {
      if (r.request().method() === 'POST') originalId = r.request().postDataJSON().client_msg_id
      return stopPost(r)
    })
    await editor.press('Enter')
    await button('다시 보내기').waitFor()
    await page.unroute('**' + path)
    await editor.fill('새 초안')
    await section(page, '이슈')
    const history = (url) => url.pathname === path && url.searchParams.has('limit')
    await page.route(history, (route) => route.abort())
    await section(page)
    await page.getByText(/메시지를 불러오지 못했습니다/).waitFor()
    await pending(page).filter({ hasText: '미전송 원고' }).waitFor()
    await page.unroute(history)
    await button('다시 시도').click()
    await page.getByText(/메시지를 불러오지 못했습니다/).waitFor({ state: 'hidden' })
    await pending(page)
      .getByText(/첨부문서/)
      .waitFor()
    assert.equal(await editor.inputValue(), '새 초안')
    await channel(page, '독서').click()
    assert.equal(await pending(page).count(), 0)
    assert.equal(await editor.inputValue(), '')
    await page.setViewportSize({ width: 560, height: 650 })
    await button('대화 목록 열기').click()
    await channel(page, '기록').click()
    await pending(page).waitFor()
    await shot(page, 'retry-560')
    assert.equal((await api(path)).length, 0)
    const delivered = await (await response(path, () => button('다시 보내기').click())).json()
    assert.equal(delivered.clientMsgId, originalId)
    await sent(page).filter({ hasText: '미전송 원고' }).waitFor()
    await page.locator('.aw-file').filter({ hasText: '첨부문서' }).waitFor()
    assert.equal(await editor.inputValue(), '새 초안')
    assert.equal((await api(path)).length, 1)
    assert.equal((await api(other)).length, 0)
    assert.equal(await pending(page).count(), 0)
    assert.equal(delivered.attachments.length, 1)
    const replay = await api(path, {
      contentMd: '미전송 원고',
      client_msg_id: originalId,
      attachmentIds: [delivered.attachments[0].id]
    })
    assert.equal(replay.id, delivered.id)
    assert.equal((await api(path)).length, 1)
  }
)

test(
  'Buzz revision · pending thread send settles away, restores reply context and resends idempotently',
  { timeout: 40000 },
  async (t) => {
    const app = await desktop(t)
    const { page, api, button } = app
    const path = (await create(app, '질문')) + '/messages'
    const root = await api(path, { contentMd: '원글' })
    const target = await api(path, { contentMd: '인용 대상', parentMessageId: root.id })
    await section(page)
    await sent(page).waitFor()
    await input(page).press('ArrowUp')
    await page.keyboard.press('t')
    const reply = input(page, '스레드 답장')
    const child = page.locator('.aw-thread article').filter({ hasText: '인용 대상' })
    await child.click({ button: 'right' })
    await page.getByRole('dialog').getByRole('button', { name: '답글', exact: true }).click()
    await reply.fill('답장 복구')
    const gate = Promise.withResolvers()
    const start = Promise.withResolvers()
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      start.resolve(route.request().postDataJSON().client_msg_id)
      await gate.promise
      return route.abort()
    })
    await reply.press('Enter')
    const clientId = await start.promise
    await page.locator('.aw-thread [data-delivery=sending]').waitFor()
    await button('스레드 닫기').click()
    await button('전송 중인 답글 보기').waitFor()
    await section(page, '이슈')
    gate.resolve()
    await section(page)
    await button('미전송 답글 보기').click()
    await pending(page).filter({ hasText: '답장 복구' }).waitFor()
    await page.unroute('**' + path)
    await button('다시 보내기').click()
    await sent(page).filter({ hasText: '답장 복구' }).waitFor()
    const rows = await api(path + '?parentMessageId=' + root.id)
    assert.equal(rows.length, 2)
    assert.equal(rows[1].clientMsgId, clientId)
    assert.equal(rows[1].replyToId, target.id)
  }
)

test(
  'Buzz revision · uploading and failed files keep their draft, delayed receipt reconciles once',
  { timeout: 40000 },
  async (t) => {
    const app = await desktop(t)
    const { page, api, button } = app
    const path = await create(app, '자료')
    await create(app, '실험')
    await section(page)
    await channel(page, '자료').click()
    const upload = path + '/attachments'
    const pause = Promise.withResolvers(),
      requested = Promise.withResolvers()
    let attempts = 0
    await page.route('**' + upload, async (route) => {
      if (++attempts === 1) {
        requested.resolve()
        await pause.promise
        return route.abort()
      }
      return route.continue()
    })
    await input(page).fill('첨부 중인 글')
    await page.locator('.aw-composer input[type=file]').setInputFiles(file('전환.txt'))
    await requested.promise
    await page.getByText(/업로드 중/).waitFor()
    await section(page, '이슈')
    await section(page)
    await page.getByText(/업로드 중/).waitFor()
    await channel(page, '실험').click()
    pause.resolve()
    assert.equal(await page.locator('.bz-files>div').count(), 0)
    await channel(page, '자료').click()
    await button('전환.txt 다시 시도').waitFor()
    await section(page, '이슈')
    await section(page)
    await button('전환.txt 다시 시도').click()
    await page.getByText(/준비됨/).waitFor()
    assert.equal(attempts, 2)
    assert.equal(await input(page).inputValue(), '첨부 중인 글')
    const gate = Promise.withResolvers(),
      start = Promise.withResolvers(),
      accepted = Promise.withResolvers()
    await page.route('**' + path + '/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      start.resolve()
      await gate.promise
      const r = await route.fetch()
      assert.equal(r.status(), 200)
      accepted.resolve()
      return route.abort()
    })
    await input(page).press('Enter')
    await start.promise
    await section(page, '이슈')
    gate.resolve()
    await accepted.promise
    await section(page)
    await sent(page).filter({ hasText: '첨부 중인 글' }).waitFor()
    assert.equal(await pending(page).count(), 0)
    assert.equal(await button('다시 보내기').count(), 0)
    assert.equal(await page.locator('.aw-file').count(), 1)
    const saved = await api(path + '/messages')
    assert.equal(saved.length, 1)
    assert.equal(saved[0].attachments.length, 1)
  }
)

test('Buzz revision · archived access removal can be undone without opening the channel for writing', async (t) => {
  const app = await desktop(t)
  const { page, button, api, response } = app
  const peer = await user(t, app)
  const path = await create(app, '보관', { kind: 'private', memberIds: [peer.user.id] })
  await api(path + '/messages', { contentMd: '기록' })
  const member = path + '/members/' + peer.user.id
  await peer.api(member, { notifyLevel: 'none' }, 'PUT')
  await section(page)
  await page.locator('.bz-title').click()
  await button('대화 보관').click()
  await page.getByText('보관된 대화입니다.').waitFor()
  await page.locator('.bz-title').click()
  await response(member, () => button('가을 멤버 제외').click(), 'DELETE')
  await peer.api(path, undefined, 'GET', 404)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await response(member, () => button('실행 취소').click(), 'PUT')
  assert.equal((await api(path + '/members')).length, 2)
  assert.equal((await peer.api(path)).notifyLevel, 'none')
  await peer.api(path + '/messages', { contentMd: '쓰기 차단' }, 'POST', 409)
  assert.equal(await page.locator('.aw-composer').count(), 0)
  await shot(page, 'archive-undo')
})

test('Buzz revision · guest marks a visible channel read automatically and another from its menu', async (t) => {
  const app = await desktop(t)
  const guest = await user(t, app, 'guest')
  const a = await create(app, '가나다')
  const b = await create(app, '자료')
  const hidden = await create(app, '제한', { kind: 'private' })
  const first = await app.api(a + '/messages', { contentMd: '처음 확인' })
  const second = await app.api(b + '/messages', { contentMd: '다음 확인' })
  const { page, api } = guest
  await guest.open()
  await sent(page).filter({ hasText: '처음 확인' }).waitFor()
  await until(async () => (await api(a)).lastReadMessageId === first.id)
  assert.equal(await page.locator('.aw-composer').count(), 0)
  assert.equal((await api(b)).unreadCount, 1)
  await channel(page, '자료').click({ button: 'right' })
  await button(page, '읽음 처리').click()
  await button(page, '이 기기에서 미확인으로 표시').waitFor()
  const state = await api(b)
  assert.equal(state.unreadCount, 0)
  assert.equal(state.lastReadMessageId, second.id)
  assert.equal(await channel(page, '제한').count(), 0)
  await api(hidden, undefined, 'GET', 404)
  await api(b + '/messages', { contentMd: '읽기만 허용' }, 'POST', 403)
  await shot(page, 'guest-read')
})

test('Buzz revision · revoked private transfer and draft never reappear after reinvitation or a login change', async (t) => {
  const app = await desktop(t)
  const member = await user(t, app)
  const other = await user(t, app, 'member', '겨울')
  const pub = await create(app, '공개')
  const room = await create(app, '제한', { kind: 'private', memberIds: [member.user.id] })
  const url = room + '/members/' + member.user.id
  const { page } = member
  await member.open()
  await channel(page, '제한').click()
  await page.route('**' + room + '/messages', stopPost)
  await input(page).fill('개인 실패 원고')
  await input(page).press('Enter')
  await pending(page).waitFor()
  await input(page).fill('남겨둔 비공개 초안')
  await section(page, '이슈')
  await app.api(url, undefined, 'DELETE')
  await member.api(room, undefined, 'GET', 404)
  await section(page)
  await input(page).waitFor()
  assert.equal(await channel(page, '제한').count(), 0)
  assert.equal(await pending(page).count(), 0)
  await app.api(url, {}, 'PUT')
  await channel(page, '제한').click()
  assert.equal(await input(page).inputValue(), '')
  assert.equal(await pending(page).count(), 0)
  assert.equal(
    await page.evaluate(() =>
      Object.keys(localStorage).some(
        (key) => key.includes('.draft.') && localStorage.getItem(key)?.includes('남겨둔 비공개 초안')
      )
    ),
    false
  )
  await channel(page, '공개').click()
  await page.route('**' + pub + '/messages', stopPost)
  await input(page).fill('이전 계정의 미전송 글')
  await input(page).press('Enter')
  await pending(page).waitFor()
  await input(page).fill('이전 계정의 초안')
  await page.getByTitle('계정 및 작업공간').click()
  await button(page, '로그아웃').click()
  await page.locator('input[name=email]').fill(other.creds.email)
  await page.locator('input[name=password]').fill(other.creds.password)
  await button(page, '로그인').click()
  await page.locator('.d-network.online').waitFor()
  await section(page)
  await channel(page, '공개').click()
  assert.equal(await input(page).inputValue(), '')
  assert.equal(await pending(page).count(), 0)
  assert.equal(await channel(page, '제한').count(), 0)
  assert.equal((await app.api(pub + '/messages')).length, 0)
})

test(
  'Buzz revision · delayed private POST is rejected after a new invitation replaces the original grant',
  { timeout: 30000 },
  async (t) => {
    const app = await desktop(t)
    const member = await user(t, app)
    const { page } = member
    const room = await create(app, '개별 검토', { kind: 'private', memberIds: [member.user.id] })
    await create(app, '공개')
    const target = room + '/members/' + member.user.id
    await member.open()
    await channel(page, '개별 검토').click()
    const gate = Promise.withResolvers(),
      started = Promise.withResolvers()
    await page.route('**' + room + '/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      started.resolve()
      await gate.promise
      return route.continue()
    })
    await input(page).fill('이전 참여 기간에 전송')
    await input(page).press('Enter')
    await started.promise
    await page.locator('article[data-delivery=sending]').waitFor()
    await section(page, '이슈')
    await app.api(target, undefined, 'DELETE')
    await app.api(target, {}, 'PUT')
    const rejected = page.waitForResponse(
      (r) => r.url().endsWith(room + '/messages') && r.request().method() === 'POST'
    )
    gate.resolve()
    assert.equal((await rejected).status(), 403)
    await section(page)
    await channel(page, '개별 검토').click()
    await input(page).waitFor()
    assert.equal(await page.locator('.aw-message').count(), 0)
    assert.equal((await app.api(room + '/messages')).length, 0)
    await input(page).fill('다시 초대받은 뒤 작성')
    await input(page).press('Enter')
    await sent(page).filter({ hasText: '다시 초대받은 뒤 작성' }).waitFor()
  }
)

test('Buzz revision · switching workspaces keeps same-name channel drafts and retries apart', async (t) => {
  const app = await desktop(t)
  const member = await user(t, app)
  const { page, api } = member
  const list = await api('/api/workspaces')
  const home = list.find((w) => !app.ws.endsWith(w.id))
  const shared = list.find((w) => app.ws.endsWith(w.id))
  const path = (await create(app, '기록')) + '/messages'
  const rooms = '/api/workspaces/' + home.id + '/channels'
  const other = await api(rooms, { name: '기록' })
  await member.open()
  const switchTo = async (w) => {
    await page.getByTitle('계정 및 작업공간').click()
    await button(page.getByRole('dialog'), w.name).click()
    await page.locator('.d-network.online').waitFor()
    await section(page)
    await input(page).waitFor()
  }
  await page.route('**' + path, stopPost)
  await input(page).fill('팀 작업공간에서 전송')
  await input(page).press('Enter')
  await pending(page).waitFor()
  await input(page).fill('팀 작업공간의 초안')
  await switchTo(home)
  assert.equal(await input(page).inputValue(), '')
  assert.equal(await pending(page).count(), 0)
  await input(page).fill('다른 작업공간의 초안')
  await switchTo(shared)
  await pending(page).filter({ hasText: '팀 작업공간에서 전송' }).waitFor()
  assert.equal(await input(page).inputValue(), '팀 작업공간의 초안')
  await page.unroute('**' + path)
  await button(page, '다시 보내기').click()
  await sent(page).filter({ hasText: '팀 작업공간에서 전송' }).waitFor()
  assert.equal((await api(path)).length, 1)
  assert.equal((await api(rooms + '/' + other.id + '/messages')).length, 0)
  await switchTo(home)
  assert.equal(await input(page).inputValue(), '다른 작업공간의 초안')
})

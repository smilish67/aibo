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
    await page.getByText(/메시지를 불러오지 못했어요/).waitFor()
    await pending(page).filter({ hasText: '미전송 원고' }).waitFor()
    await page.unroute(history)
    await button('다시 시도').click()
    await page.getByText(/메시지를 불러오지 못했어요/).waitFor({ state: 'hidden' })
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
  await page.getByText('보관된 대화예요.').waitFor()
  await page.locator('.bz-title').click()
  await response(member, () => button('가을 멤버 제외').click(), 'DELETE')
  await peer.api(path, undefined, 'GET', 404)
  // The server response can precede React dismissing the member dialog.
  await until(async () => (await page.getByRole('dialog').count()) === 0)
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
  await page.getByTitle('계정 및 워크스페이스').click()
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

for (const [label, method, suffix] of [
  ['메시지 고정', 'PATCH', ''],
  ['반응', 'POST', '/reactions'],
  ['메시지 삭제', 'DELETE', ''],
  ['실행 취소', 'POST', '/restore']
]) {
  test(
    'Buzz · 재초대 전의 ' + label + ' 요청은 이전 가입 기간에만 유효하다',
    { timeout: 25000 },
    async (t) => {
      const app = await desktop(t)
      const member = await user(t, app)
      const { page } = member
      const room = await create(app, '비공개 검토', { kind: 'private', memberIds: [member.user.id] })
      const path = room + '/messages'
      const message = await member.api(path, { contentMd: '확인할 내용' })
      const before = await member.api(room)
      const membership = room + '/members/' + member.user.id
      const target = path + '/' + message.id + suffix
      await member.open()
      await channel(page, '비공개 검토').click()
      const row = page.locator('article[data-message-id="' + message.id + '"]').first()
      const started = Promise.withResolvers()
      const release = Promise.withResolvers()
      await page.route('**' + target, async (route) => {
        if (route.request().method() !== method) return route.continue()
        started.resolve(route.request().headers())
        await release.promise
        await route.continue()
      })
      await row.press('Shift+F10')
      if (label === '반응') await page.locator('.bz-emojis button').first().click()
      else if (label === '실행 취소') {
        await button(page, '메시지 삭제').click()
        await row.waitFor({ state: 'detached' })
        await button(page, '실행 취소').click()
      } else await button(page, label).click()
      const headers = await started.promise
      try {
        await app.api(membership, undefined, 'DELETE')
        await app.api(membership, {}, 'PUT')
        assert.notEqual((await member.api(room)).joinedAt, before.joinedAt)
      } finally {
        release.resolve()
      }
      const response = await page.waitForResponse(
        (r) => r.url().endsWith(target) && r.request().method() === method
      )
      assert.equal(response.status(), 403)
      assert.equal(headers['x-aibo-joined'], before.joinedAt)
      assert.equal(headers['x-aibo-viewer'], member.user.id)
      assert.equal(headers['x-aibo-login'], before.viewerSession)
      const visible = (await app.api(path)).find((r) => r.id === message.id)
      if (label === '실행 취소') assert.equal(visible, undefined)
      else {
        assert.equal(visible.contentMd, message.contentMd)
        assert.equal(visible.isPinned, false)
        assert.deepEqual(visible.reactions ?? [], [])
      }
    }
  )
}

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
    await page.getByTitle('계정 및 워크스페이스').click()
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

async function reloadChannels(page) {
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  if (!(await page.locator('.aibo-work.bz').isVisible())) await section(page)
  await page.locator('.bz-title').waitFor()
}
const records = (page) =>
  page.evaluate(
    () => Object.keys(sessionStorage).filter((key) => key.startsWith('aibo.buzz.outbox.v1.')).length
  )
async function insideWork(page, dialog = page.locator('dialog[open]')) {
  await dialog.waitFor()
  const rect = await dialog.evaluate((node) => {
    const { left, top, right, bottom } = node.closest('.aibo-work.bz').getBoundingClientRect()
    const box = node.getBoundingClientRect()
    return [
      box.left - Math.max(0, left),
      box.top - Math.max(0, top),
      Math.min(innerWidth, right) - box.right,
      Math.min(innerHeight, bottom) - box.bottom
    ]
  })
  assert(
    rect.every((margin) => margin >= 0),
    'Visible work margins ' + rect.join(', ')
  )
}

test('Buzz B2 · independent forwarding notes, destination privacy and a lost receipt across reload', async (t) => {
  const app = await desktop(t)
  const { page, api, button, field, ws } = app
  const peer = await user(t, app)
  const project = await api(ws + '/projects', { name: '연구실', keyPrefix: 'LAB' })
  const source = await create(app, '가 원본', { kind: 'private' })
  const a = await create(app, '논의', { kind: 'private' })
  const b = await create(app, '논의', { projectId: project.id })
  const first = await api(source + '/messages', { contentMd: '접근 제한 원문' })
  const other = await api(source + '/messages', { contentMd: '별개 원문' })
  await page.setViewportSize({ width: 1366, height: 768 })
  await section(page)
  await channel(page, '가 원본').click()
  const target = field('전달할 대화')
  const comment = field('덧붙일 말')
  const start = async (id) => {
    await page.locator('article[data-message-id="' + id + '"]').click({ button: 'right' })
    await button('메시지 전달').click()
    await insideWork(page)
    assert.equal(await target.inputValue(), '')
    assert.equal(await comment.inputValue(), '')
    assert(await comment.isDisabled())
    assert(await button('전달').isDisabled())
  }
  const choose = (path) => target.selectOption(path.split('/').at(-1))
  await start(first.id)
  const labels = await target.locator('option').allTextContents()
  assert(labels.some((s) => /기록실.*DOC.*비공개.*논의/.test(s)))
  assert(labels.some((s) => /연구실.*LAB.*공개.*논의/.test(s) && !s.includes('비공개')))
  await choose(a)
  await comment.fill('제한된 메모')
  await choose(b)
  assert.equal(await comment.inputValue(), '')
  await comment.fill('받는 팀 전용')
  await choose(a)
  assert.equal(await comment.inputValue(), '제한된 메모')
  await page.keyboard.press('Escape')
  await start(other.id)
  await choose(a)
  assert.equal(await comment.inputValue(), '')
  await page.keyboard.press('Escape')
  await start(first.id)
  await choose(a)
  assert.equal(await comment.inputValue(), '제한된 메모')
  await button('전달').click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal((await api(a + '/messages')).length, 1)
  await start(first.id)
  await choose(a)
  assert.equal(await comment.inputValue(), '')
  await choose(b)
  assert.equal(await comment.inputValue(), '받는 팀 전용')
  await shot(page, 'forward-scope-1366')
  const path = b + '/messages'
  const loss = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    await route.abort()
  }
  await page.route('**' + path, loss)
  await button('전달').click()
  await page.getByText(/전달 여부를 확인하지 못했어요/).waitFor()
  await page.unroute('**' + path, loss)
  assert.equal(await records(page), 1)
  await reloadChannels(page)
  await start(first.id)
  await choose(b)
  await page.getByText(/전달 여부를 확인하지 못했어요/).waitFor()
  assert.equal(await comment.inputValue(), '받는 팀 전용')
  const saved = await peer.api(path)
  assert.equal(saved.length, 1)
  assert.match(saved[0].contentMd, /^받는 팀 전용\n/)
  assert(!/제한된 메모|접근 제한 원문/.test(saved[0].contentMd))
  await peer.api(ws + '/messages/' + first.id, undefined, 'GET', 404)
  const response = await app.response(path, () => button('전달').click())
  assert.equal((await response.json()).id, saved[0].id)
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal((await api(path)).length, 1)
  assert.equal(await records(page), 0)
  await start(first.id)
  await choose(b)
  assert.equal(await comment.inputValue(), '')
})

test('Buzz B2 · reload restores failed files and replies without replay, acknowledgement clears ciphertext', async (t) => {
  const app = await desktop(t)
  const { page, api, button, response, field } = app
  const room = await create(app, '기록', { kind: 'private' })
  const path = room + '/messages'
  const root = await api(path, { contentMd: '답글의 원문' })
  await section(page)
  const main = pending(page.locator('.aw-conversation'))
  const thread = pending(page.locator('.aw-thread'))
  const retry = (row) => row.getByRole('button', { name: '다시 보내기', exact: true })
  const editor = input(page)
  await editor.fill('오프라인에 쓴 글')
  await page.locator('.aw-composer input[type=file]').setInputFiles(file('읽기.txt'))
  await page.getByText(/준비됨/).waitFor()
  await page.context().setOffline(true)
  await editor.press('Enter')
  await retry(main).waitFor()
  const id = await main.getAttribute('data-message-id')
  await page.context().setOffline(false)
  await editor.fill('이어서 적은 초안')
  await sent(page).press('t')
  const reply = field('스레드 답장')
  const attachment = { ...file('답글.txt'), buffer: Buffer.from('답글의 첨부 자료') }
  await page.locator('.aw-thread .aw-composer input[type=file]').setInputFiles(attachment)
  await page
    .locator('.aw-thread')
    .getByText(/준비됨/)
    .waitFor()
  await page.route('**' + path, stopPost)
  await reply.fill('전송되지 않은 답글')
  await reply.press('Enter')
  await page.locator('.aw-thread article[data-delivery=unknown]').waitFor()
  const replyId = await thread.getAttribute('data-message-id')
  assert(id && replyId && id !== replyId)
  await page.unroute('**' + path, stopPost)
  await reply.fill('다음 답글 초안')
  assert.equal(await records(page), 2)
  assert(
    await page.evaluate(
      () =>
        !/오프라인에 쓴 글|읽기\.txt|전송되지 않은 답글|답글\.txt|답글의 첨부 자료|blob:|로컬 시험/.test(
          JSON.stringify(sessionStorage)
        )
    )
  )
  await reloadChannels(page)
  await retry(main).waitFor()
  assert.equal(await editor.inputValue(), '이어서 적은 초안')
  assert.equal(await main.getAttribute('data-message-id'), id)
  await main.getByText(/읽기\.txt/).waitFor()
  // The desktop may already have restored the thread from its share URL.
  // The isolated channel host instead exposes the unsent-reply shortcut.
  const reopen = button('미전송 답글 보기')
  await reply.or(reopen).waitFor()
  if (!(await reply.isVisible())) await reopen.click()
  await retry(thread).waitFor()
  assert.equal(await thread.getAttribute('data-message-id'), replyId)
  assert.equal(await reply.inputValue(), '다음 답글 초안')
  await thread.getByText(/답글\.txt/).waitFor()
  const replies = path + '?parentMessageId=' + root.id
  assert.equal((await api(replies)).length, 0)
  assert.equal((await api(path)).length, 1)
  await shot(page, 'restore-reload')
  const row = await (await response(path, () => retry(main).click())).json()
  assert.equal(row.clientMsgId, id)
  assert.equal(row.contentMd, '오프라인에 쓴 글')
  assert.equal(row.parentMessageId, null)
  assert.equal(row.attachments.length, 1)
  const download = await page.request.get(
    new URL(room + '/attachments/' + row.attachments[0].id, page.url()).href
  )
  assert.equal(await download.text(), '로컬 시험')
  assert.deepEqual(await download.body(), file('읽기.txt').buffer)
  await retry(thread).waitFor()
  assert.equal((await api(replies)).length, 0)
  const replyRow = await (await response(path, () => retry(thread).click())).json()
  assert.equal(replyRow.clientMsgId, replyId)
  assert.equal(replyRow.contentMd, '전송되지 않은 답글')
  assert.equal(replyRow.parentMessageId, root.id)
  assert.notEqual(replyRow.id, row.id)
  assert.equal(replyRow.attachments.length, 1)
  const second = await page.request.get(
    new URL(room + '/attachments/' + replyRow.attachments[0].id, page.url()).href
  )
  assert.deepEqual(await second.body(), attachment.buffer)
  assert.equal(await editor.inputValue(), '이어서 적은 초안')
  assert.equal(await reply.inputValue(), '다음 답글 초안')
  await until(async () => (await records(page)) === 0)
  assert.equal((await api(replies)).length, 1)
  await reloadChannels(page)
  await sent(page).filter({ hasText: '오프라인에 쓴 글' }).waitFor()
  assert.equal(await pending(page).count(), 0)
  assert.equal((await api(path)).length, 2)
})

test('Buzz B2 · menu and edit Escape return to the row, clipboard denial offers selectable text, all dialogs fit the work area', async (t) => {
  const app = await desktop(t)
  const { page, api, button, field, ws } = app
  const room = await create(app, '공부')
  const row = await api(room + '/messages', { contentMd: '한 줄을 복사합니다.' })
  await page.setViewportSize({ width: 1366, height: 768 })
  await section(page)
  const article = sent(page)
  await article.focus()
  await page.keyboard.press('Shift+F10')
  await insideWork(page)
  await page.keyboard.press('Escape')
  await focused(article)
  await page.keyboard.press('e')
  await field('메시지 수정').waitFor()
  await page.keyboard.press('Escape')
  await focused(article)
  await page.keyboard.press('t')
  await field('스레드 답장').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.aw-thread').waitFor({ state: 'hidden' })
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) }
    })
  )
  for (const label of ['내용 복사', '링크 복사']) {
    await article.press('Shift+F10')
    await button(label).filter({ visible: true }).last().click()
    const manual = field('복사할 내용')
    await manual.waitFor()
    await insideWork(page)
    const expected =
      label === '내용 복사'
        ? row.contentMd
        : new URL(page.url()).origin + '/?workspace=' + ws.split('/').at(-1) + '&thread=' + row.id
    assert.equal(await manual.inputValue(), expected)
    assert(await manual.evaluate((e) => e.selectionStart === 0 && e.selectionEnd === e.value.length))
    await shot(page, 'copy-fallback')
    await page.keyboard.press('Escape')
    await focused(article)
  }
  const box = await article.boundingBox()
  await page.mouse.click(box.x + box.width - 32, box.y + box.height / 2, { button: 'right' })
  await button('이슈로 만들기').waitFor()
  await insideWork(page)
  await shot(page, 'menu-edge-1366')
  for (const width of [560, 390, 1366]) {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 650 })
    await page.waitForFunction(() => {
      const area = document.querySelector('.aibo-work.bz').getBoundingClientRect()
      const menu = document.querySelector('dialog[open]').getBoundingClientRect()
      return (
        menu.left >= area.left &&
        menu.top >= area.top &&
        menu.right <= area.right &&
        menu.bottom <= area.bottom
      )
    })
    await insideWork(page)
    await button('이슈로 만들기').scrollIntoViewIfNeeded()
    await shot(page, 'menu-resize-' + width)
  }
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 560, height: 650 })
  await input(page).fill('/')
  await insideWork(page, page.locator('.aw-suggest'))
  await input(page).fill('')
  await page.keyboard.press('Control+f')
  await field('검색어').waitFor()
  await insideWork(page)
  await page.keyboard.press('Escape')
  await article.click({ button: 'right' })
  await button('메시지 전달').click()
  await insideWork(page)
  await shot(page, 'forward-560')
  await page.keyboard.press('Escape')
  await button('대화 목록 열기').click()
  await page.keyboard.press('Control+l')
  await focused(page.locator('.bz-search input'))
  await page.keyboard.insertText('공부')
  await page.keyboard.press('Enter')
  assert.equal(await input(page).inputValue(), '')
  assert.equal((await api(room + '/messages')).length, 1)
})

test('Buzz B2 · revoked grants and same-account sign-in cannot decrypt, display or submit the old outbox', async (t) => {
  const app = await desktop(t)
  const member = await user(t, app)
  const { page, api, creds } = member
  const privateRoom = await create(app, '비공개실', { kind: 'private', memberIds: [member.user.id] })
  const pub = await create(app, '공개실')
  const memberPath = privateRoom + '/members/' + member.user.id
  const interrupt = async (room, text) => {
    const path = '**' + room + '/messages'
    await page.route(path, stopPost)
    await input(page).fill(text)
    await input(page).press('Enter')
    await pending(page).waitFor()
    await page.unroute(path, stopPost)
    assert.equal(await records(page), 1)
  }
  await member.open()
  await channel(page, '비공개실').click()
  await interrupt(privateRoom, '이전 권한으로 만든 원고')
  await section(page, '이슈')
  await app.api(memberPath, undefined, 'DELETE')
  await app.api(memberPath, {}, 'PUT')
  await reloadChannels(page)
  await channel(page, '비공개실').click()
  await input(page).waitFor()
  assert.equal(await records(page), 0)
  assert.equal(await pending(page).count(), 0)
  await channel(page, '공개실').filter({ hasNotText: '비공개실' }).click()
  await interrupt(pub, '새 로그인이 볼 수 없는 글')
  const before = await api(pub)
  await api('/api/auth/login', creds)
  const after = await api(pub)
  assert.notEqual(before.viewerSession, after.viewerSession)
  assert.notEqual(before.recoveryKey, after.recoveryKey)
  const origin = new URL(page.url()).origin
  const response = await page.request.post(origin + pub + '/messages', {
    headers: { origin, 'X-Aibo-Login': before.viewerSession },
    data: { contentMd: '이전 로그인에서 전송' }
  })
  assert.equal(response.status(), 403)
  await reloadChannels(page)
  await channel(page, '공개실').filter({ hasNotText: '비공개실' }).click()
  await input(page).waitFor()
  assert.equal(await records(page), 0)
  assert.equal(await pending(page).count(), 0)
  assert.equal((await app.api(pub + '/messages')).length, 0)
})

test('Buzz B2 · a revoked destination invalidates the open note even on reinvitation', async (t) => {
  const app = await desktop(t)
  const member = await user(t, app)
  const { page } = member
  const source = await create(app, '시작')
  const target = await create(app, '대상', { kind: 'private', memberIds: [member.user.id] })
  const membership = target + '/members/' + member.user.id
  await app.api(source + '/messages', { contentMd: '초대받은 분께' })
  await member.open()
  await channel(page, '시작').click()
  await sent(page).click({ button: 'right' })
  await button(page, '메시지 전달').click()
  const select = page.getByLabel('전달할 대화')
  const comment = input(page, '덧붙일 말')
  await select.selectOption(target.split('/').at(-1))
  await comment.fill('멤버 제외 전 메모')
  await app.api(membership, undefined, 'DELETE')
  await page.getByText(/더 이상 전달할 수 없어요/).waitFor()
  assert.equal(await comment.inputValue(), '')
  assert(await button(page, '전달').isDisabled())
  await app.api(membership, {}, 'PUT')
  await select.selectOption(target.split('/').at(-1))
  assert.equal(await comment.inputValue(), '')
  assert.equal((await app.api(target + '/messages')).length, 0)
})

test('Buzz B2 · corrupted recovery data and sensitive temporary messages never cause replay', async (t) => {
  const app = await desktop(t)
  const { page, api } = app
  const path = (await create(app, '문서')) + '/messages'
  await section(page)
  await page.route('**' + path, stopPost)
  await input(page).fill('임시 보관 원고')
  await input(page).press('Enter')
  await pending(page).waitFor()
  await input(page).fill('인증 코드 관련 문의')
  await input(page).press('Enter')
  await page.getByText(/이 글은 이 창에서만 보관돼요/).waitFor()
  assert.equal(await records(page), 1)
  await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith('aibo.buzz.outbox.v1.'))
    sessionStorage.setItem(key, sessionStorage.getItem(key).slice(0, -5))
  })
  await page.unroute('**' + path, stopPost)
  await reloadChannels(page)
  await until(async () => (await records(page)) === 0)
  assert.equal(await pending(page).count(), 0)
  assert.equal((await api(path)).length, 0)
})

// Hold just the browser's receipt. The real Core has already committed and
// sent its socket event when the test starts the next edit or navigation.
async function holdReceipt(page, path, method) {
  const committed = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(
    '**' + path,
    async (route) => {
      if (route.request().method() !== method) return route.continue()
      const result = await route.fetch()
      committed.resolve(result.status())
      await release.promise
      await route.fulfill({ response: result })
    },
    { times: 1 }
  )
  return {
    ready: async () => {
      const timeout = AbortSignal.timeout(8000)
      const expired = new Promise((_, reject) =>
        timeout.addEventListener('abort', () => reject(new Error('Core did not commit ' + method)), {
          once: true
        })
      )
      assert.equal(await Promise.race([committed.promise, expired]), 200)
    },
    async deliver() {
      const response = page.waitForResponse(
        (r) => new URL(r.url()).pathname === path && r.request().method() === method
      )
      release.resolve()
      const payload = await (await response).json()
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
      return payload
    }
  }
}

test('Buzz PB4 · edits survive a late PATCH, a second editor and reload, but explicit cancellation discards them', async (t) => {
  const app = await desktop(t)
  const { page, api, field } = app
  const path = (await create(app, '교열', { kind: 'private' })) + '/messages'
  const source = await api(path, { contentMd: '초판' })
  const endpoint = path + '/' + source.id
  await section(page)
  const row = sent(page)
  const editor = field('메시지 수정')
  const enter = async (text) => {
    await row.press('e')
    assert.equal(await editor.inputValue(), text)
  }
  await enter(source.contentMd)
  await editor.fill('초판 교열')
  const first = await holdReceipt(page, endpoint, 'PATCH')
  await editor.press('Enter')
  await first.ready()
  await editor.fill('초판 교열 마지막 변경')
  await first.deliver()
  await button(page, '저장').waitFor()
  assert.equal(await editor.inputValue(), '초판 교열 마지막 변경')
  await focused(editor)
  assert.equal((await api(path))[0].contentMd, '초판 교열')
  await shot(page, 'later-edit')
  const second = await holdReceipt(page, endpoint, 'PATCH')
  await editor.press('Enter')
  await second.ready()
  await section(page, '이슈')
  await section(page)
  await enter('초판 교열 마지막 변경')
  await editor.fill('이동 뒤 다음 교정')
  await second.deliver()
  await button(page, '저장').waitFor()
  assert.equal(await editor.inputValue(), '이동 뒤 다음 교정')
  await section(page, '이슈')
  await section(page)
  await enter('이동 뒤 다음 교정')
  await until(async () => (await records(page)) === 1)
  assert(
    await page.evaluate(
      () => !JSON.stringify([localStorage, sessionStorage]).includes('이동 뒤 다음 교정')
    )
  )
  await reloadChannels(page)
  await enter('이동 뒤 다음 교정')
  await editor.press('Escape')
  await focused(row)
  assert.equal(await records(page), 0)
  await enter('초판 교열 마지막 변경')
  await editor.fill('취소할 수정')
  await button(page, '취소').click()
  await enter('초판 교열 마지막 변경')
  await editor.fill('마지막으로 저장')
  await editor.press('Enter')
  await editor.waitFor({ state: 'hidden' })
  assert.equal(await records(page), 0)
  assert.equal((await api(path))[0].contentMd, '마지막으로 저장')
  await enter('마지막으로 저장')
  await editor.fill('처음 저장한 본문')
  const third = await holdReceipt(page, endpoint, 'PATCH')
  await editor.press('Enter')
  await third.ready()
  const changed = page.waitForResponse(
    async (r) =>
      new URL(r.url()).pathname === app.ws + '/messages/' + source.id &&
      (await r.json()).contentMd === '다른 창에서 저장한 본문'
  )
  await api(endpoint, { contentMd: '다른 창에서 저장한 본문' }, 'PATCH')
  await changed
  await third.deliver()
  await editor.waitFor({ state: 'hidden' })
  await row.getByText('다른 창에서 저장한 본문').waitFor()
})

test('Buzz PB4 · a private edit cannot follow a reinvitation or a replacement login', async (t) => {
  const app = await desktop(t)
  const member = await user(t, app)
  const { page, api, creds } = member
  const room = await create(app, '비공개 교정', { kind: 'private', memberIds: [member.user.id] })
  const memberPath = room + '/members/' + member.user.id
  const msg = await api(room + '/messages', { contentMd: '내 원문' })
  await member.open()
  const editor = input(page, '메시지 수정')
  const begin = async () => {
    await sent(page).press('e')
    assert.equal(await editor.inputValue(), msg.contentMd)
    assert.equal(await records(page), 0)
  }
  await begin()
  await editor.fill('초대가 끊기기 전 초안')
  await until(async () => (await records(page)) === 1)
  await section(page, '이슈')
  await app.api(memberPath, undefined, 'DELETE')
  await app.api(memberPath, {}, 'PUT')
  await section(page)
  await begin()
  await editor.fill('교체 전 로그인 초안')
  await until(async () => (await records(page)) === 1)
  await api('/api/auth/login', creds)
  await reloadChannels(page)
  await begin()
  await editor.fill('비밀번호는 공유하지 마세요')
  await page.getByText(/이 수정은 이 창에서만/).waitFor()
  assert.equal(await records(page), 0)
  await editor.fill('이전 로그인으로 저장할 수 없는 초안')
  await until(async () => (await records(page)) === 1)
  const patches = []
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname === room + '/messages/' + msg.id)
      patches.push(request.method())
  })
  await focused(editor)
  await api('/api/auth/login', creds)
  // The socket may have already unmounted the editor at keydown. Never
  // locate a replacement editor and retry the user's key in a new login.
  await page.keyboard.press('Enter')
  await editor.waitFor({ state: 'hidden' })
  assert.deepEqual(patches, [])
  await reloadChannels(page)
  await begin()
  assert.deepEqual(patches, [])
  assert.equal((await api(room + '/messages'))[0].contentMd, msg.contentMd)
})

test('Buzz PB4 · a delayed promotion preserves inbox, room and same-room thread navigation', async (t) => {
  const app = await desktop(t)
  const { page, api, title } = app
  const path = (await create(app, '교정')) + '/messages'
  await create(app, '다른 방')
  const start = async (name) => {
    const note = await api(path, { contentMd: name })
    const source = page.locator('.aw-conversation article[data-message-id="' + note.id + '"]')
    await source.click({ button: 'right' })
    const receipt = await holdReceipt(page, path + '/' + note.id + '/promote', 'POST')
    await button(page, '이슈로 만들기').click()
    await receipt.ready()
    return { source, receipt }
  }
  await section(page)
  await channel(page, '교정').click()
  const one = await start('받은 편지함으로 이동')
  await title('받은 편지함').click()
  await page.locator('.aibo-work.bz').waitFor({ state: 'detached' })
  const inbox = page.locator('.d-global').getByText('받은 편지함', { exact: true })
  await inbox.waitFor()
  const url = page.url()
  const issue = await one.receipt.deliver()
  assert(await inbox.isVisible())
  assert.equal(page.url(), url)
  await section(page)
  await one.source.getByText(issue.issueKey).waitFor()
  const two = await start('다른 방으로 이동')
  await channel(page, '다른 방').click()
  await input(page).fill('이 방에서 작성')
  await two.receipt.deliver()
  await focused(input(page))
  assert.equal(await input(page).inputValue(), '이 방에서 작성')
  await channel(page, '교정').click()
  const three = await start('같은 방에서 스레드로 이동')
  await one.source.press('t')
  const reply = input(page, '스레드 답장')
  await reply.fill('확인 중인 답글')
  const linked = await three.receipt.deliver()
  await three.source.getByText(linked.issueKey).waitFor()
  await focused(reply)
  assert.equal(await reply.inputValue(), '확인 중인 답글')
  assert.equal(await page.locator('.aw-detail[aria-label="이슈 상세"]').count(), 0)
  await shot(page, 'navigation-preserved')
})

test('Buzz PB4 · narrowing a project clears the foreign thread before reload and keeps its reply draft private to that room', async (t) => {
  const app = await desktop(t)
  const { page, api, ws } = app
  await create(app, '교정')
  const other = await api(ws + '/projects', { name: '다른 기획', keyPrefix: 'DIFF' })
  const foreign = await create(app, '내지', { projectId: other.id })
  const source = await api(foreign + '/messages', { contentMd: '다른 프로젝트의 표지' })
  await section(page)
  await channel(page, '내지').click()
  await sent(page).press('t')
  const reply = input(page, '스레드 답장')
  await reply.waitFor()
  const thread = () => new URL(page.url()).searchParams.get('thread')
  // When the desktop supports thread URLs, enter through the original
  // deep link as well. The isolated host only opens threads in place.
  if (thread()) {
    assert.equal(thread(), source.id)
    await page.reload()
    await reply.waitFor()
    assert.equal(thread(), source.id)
  }
  await reply.fill('다른 프로젝트의 초안')
  const selected = page.locator('.bz-title').filter({ hasText: '교정' })
  await button(page, '모든 프로젝트').click()
  await selected.waitFor()
  assert.equal(thread(), null)
  assert.equal(await page.locator('.aw-thread').count(), 0)
  await reloadChannels(page)
  await selected.waitFor()
  assert.equal(thread(), null)
  assert.equal(await page.locator('.aw-thread').count(), 0)
  assert.equal(await input(page).inputValue(), '')
  await shot(page, 'scope-reopened')
  await channel(page, '내지').click()
  await sent(page).press('t')
  assert.equal(await reply.inputValue(), '다른 프로젝트의 초안')
})

test('Buzz PB5 · later input in the same channel wins over a promotion, while untouched keyboard activation opens the issue', async (t) => {
  const app = await desktop(t)
  const { page, api, field, button } = app
  const path = (await create(app, '교정')) + '/messages'
  const editor = await api(path, { contentMd: '이 문장을 수정합니다.' })
  const row = (id) => page.locator('.aw-conversation article[data-message-id="' + id + '"]')
  await section(page)
  const start = async (name) => {
    const note = await api(path, { contentMd: name })
    await row(note.id).press('Shift+F10')
    const receipt = await holdReceipt(page, path + '/' + note.id + '/promote', 'POST')
    await button('이슈로 만들기').press('Enter')
    await receipt.ready()
    return async () => {
      const issue = await receipt.deliver()
      await row(note.id).getByText(issue.issueKey, { exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get('issue'), null)
      assert(await page.locator('.aibo-work.bz').isVisible())
    }
  }
  const edit = await start('본문 검토')
  await row(editor.id).press('e')
  const correction = field('메시지 수정')
  await correction.fill('편집 도중')
  await edit()
  await focused(correction)
  assert.equal(await correction.inputValue(), '편집 도중')
  await correction.press('Escape')

  const folder = await start('대화 정리')
  await button('대화 폴더 만들기').click()
  const name = field('폴더 이름')
  await name.fill('모아 둔 기록')
  await folder()
  await focused(name)
  assert.equal(await name.inputValue(), '모아 둔 기록')
  await shot(page, 'promotion-folder')
  await name.press('Escape')

  const search = await start('이전 글 찾기')
  await page.keyboard.press('Control+f')
  await field('검색어').fill('본문 검토')
  await search()
  assert.equal(await field('검색어').inputValue(), '본문 검토')
  await focused(field('검색어'))
  await page.keyboard.press('Escape')

  const activity = await start('활동 보기')
  await button('활동').click()
  const sender = field('발신자')
  await sender.selectOption('humans')
  await activity()
  assert.equal(await sender.inputValue(), 'humans')
  await page.keyboard.press('Escape')

  const composer = await start('다음 글 작성')
  const text = field('메시지')
  await text.fill('저장하지 않은 다음 문장')
  await composer()
  assert.equal(await text.inputValue(), '저장하지 않은 다음 문장')
  await focused(text)

  const focus = await start('다른 곳에 초점')
  await field('대화 찾기').focus()
  await focus()
  await focused(field('대화 찾기'))

  const dismissed = await start('이미 끝낸 작업')
  await button('대화 검색').click()
  await field('검색어').press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await dismissed()

  // No newer intent. Real-time updates from Core must not block the redirect.
  const next = await api(path, { contentMd: '교열 완료' })
  await row(next.id).press('Shift+F10')
  const request = path + '/' + next.id + '/promote'
  const issue = await (await app.response(request, () => button('이슈로 만들기').press('Enter'))).json()
  await page.getByRole('complementary', { name: '이슈 상세' }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('issue'), issue.id)
  await section(page)
  assert.equal(await text.inputValue(), '저장하지 않은 다음 문장')
})

test('Buzz PB5 · narrowing before the first thread response clears the URL immediately and never focuses a foreign reply after reload', async (t) => {
  const app = await desktop(t)
  const { page, api, ws, button } = app
  await create(app, '교정')
  const other = await api(ws + '/projects', { name: '다른 기획', keyPrefix: 'DELAY' })
  const foreign = await create(app, '내지', { projectId: other.id })
  const m = await api(foreign + '/messages', { contentMd: '다른 프로젝트의 표지' })
  const url = new URL(page.url()).origin + '/?workspace=' + ws.split('/').at(-1) + '&thread=' + m.id
  const path = ws + '/messages/' + m.id
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  const delivered = Promise.withResolvers()
  await page.route(
    '**' + path,
    async (route) => {
      const response = await route.fetch()
      held.resolve(response.status())
      await release.promise
      await route.fulfill({ response })
      delivered.resolve()
    },
    { times: 1 }
  )
  await page.goto(url)
  await button('모든 프로젝트').waitFor()
  assert.equal(await held.promise, 200)
  assert.equal(new URL(page.url()).searchParams.get('thread'), m.id)
  await button('모든 프로젝트').click()
  const selected = page.locator('.bz-title').filter({ hasText: '교정' })
  await selected.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('thread'), null)
  await input(page).fill('현재 프로젝트 본문')
  release.resolve()
  await delivered.promise
  await focused(input(page))
  assert.equal(await page.locator('.aw-thread').count(), 0)
  await reloadChannels(page)
  await selected.waitFor()
  assert.equal(await page.locator('.aw-thread').count(), 0)
  assert.equal(new URL(page.url()).searchParams.get('thread'), null)
  assert.equal(await input(page).inputValue(), '현재 프로젝트 본문')
})

test('Buzz PB5 · removal clears linked and manual thread locations, and reinvitation cannot restore a rejected link', async (t) => {
  const app = await desktop(t)
  const { api, ws } = app
  const member = await user(t, app)
  const { page } = member
  await create(app, '일반')
  const other = await api(ws + '/projects', { name: '다른 기획', keyPrefix: 'INV' })
  const room = await create(app, '팀 대화', {
    projectId: other.id,
    kind: 'private',
    memberIds: [member.user.id]
  })
  const membership = room + '/members/' + member.user.id
  const m = await api(room + '/messages', { contentMd: '제한된 프로젝트의 교정 기록' })
  const url = new URL(app.page.url()).origin + '/?workspace=' + ws.split('/').at(-1) + '&thread=' + m.id
  const thread = () => new URL(page.url()).searchParams.get('thread')
  const first = page.locator('.bz-title').filter({ hasText: '일반' })
  const remove = async () => {
    await input(page, '스레드 답장').waitFor()
    assert.equal(thread(), m.id)
    await api(membership, undefined, 'DELETE')
    await first.waitFor()
    assert.equal(thread(), null)
    assert.equal(await page.locator('.aw-thread').count(), 0)
    assert.equal(await page.getByText(m.contentMd).count(), 0)
  }
  await page.goto(url)
  await remove()
  await page.goto(url)
  await page.locator('.bz [role=alert]').filter({ hasText: '연결된 메시지를 찾을 수 없어요.' }).waitFor()
  assert.equal(thread(), null)
  await button(page, '모든 프로젝트').click()
  await first.waitFor()
  assert.equal(await page.locator('.bz [role=alert]').count(), 0)
  await api(membership, {}, 'PUT')
  await reloadChannels(page)
  await first.waitFor()
  assert.equal(thread(), null)
  assert.equal(await page.locator('.aw-thread').count(), 0)
  await channel(page, '팀 대화').click()
  await sent(page).press('t')
  await remove()
})

test('Buzz PB5 · a transient lookup failure is retryable and a matching scope keeps the exact reply link', async (t) => {
  const app = await desktop(t)
  const { page, api, ws, button } = app
  await api(ws + '/projects', { name: '다른 일', keyPrefix: 'TWO' })
  const path = (await create(app, '교정')) + '/messages'
  const root = await api(path, { contentMd: '첫 초안' })
  const reply = await api(path, { contentMd: '교정안', parentMessageId: root.id })
  const target =
    new URL(page.url()).origin + '/?workspace=' + ws.split('/').at(-1) + '&thread=' + reply.id
  await page.route('**' + ws + '/messages/' + reply.id, (route) => route.abort(), { times: 1 })
  await page.goto(target)
  const alert = page
    .locator('.bz [role=alert]')
    .filter({ hasText: '연결된 메시지를 불러오지 못했어요.' })
  await alert.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('thread'), reply.id)
  await alert.getByRole('button', { name: '다시 시도' }).click()
  const selected = page.locator('.aw-thread article.aw-focus[data-message-id="' + reply.id + '"]')
  await selected.waitFor()
  await input(page, '스레드 답장').fill('이 답글에 이어 쓰기')
  await button('모든 프로젝트').click()
  await button('현재 프로젝트').waitFor()
  await selected.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('thread'), reply.id)
  assert.equal(await input(page, '스레드 답장').inputValue(), '이 답글에 이어 쓰기')
  await button('스레드 닫기').click()
  assert.equal(new URL(page.url()).searchParams.get('thread'), null)
})

test('Buzz · closing a thread never steals the next Shift+F10 or pointer focus on a later frame', async (t) => {
  const app = await desktop(t)
  const { page, api, button } = app
  const path = (await create(app, '검토')) + '/messages'
  await api(path, { contentMd: '교정 요청' })
  await section(page)
  const row = sent(page.locator('.aw-conversation'))
  const reply = input(page, '스레드 답장')
  const search = page.locator('.bz-search input')
  await row.press('t')
  await reply.fill('답글 초안')

  // Hold the next paint until focus has moved, like a fast input on a busy desktop.
  const now = Date.now()
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 1000)
  await page.keyboard.press('Escape')
  await row.focus()
  await page.keyboard.down('Shift')
  await page.clock.runFor(32)
  await page.keyboard.press('F10')
  await page.keyboard.up('Shift')
  await button('이슈로 만들기').waitFor()
  await page.keyboard.press('Escape')
  await focused(row)

  await row.press('ArrowRight')
  await reply.waitFor()
  assert.equal(await reply.inputValue(), '답글 초안')
  await button('스레드 닫기').click()
  await search.click()
  await page.clock.runFor(32)
  await focused(search)
  await page.keyboard.insertText('검토')
  assert.equal(await search.inputValue(), '검토')

  await row.press('t')
  await reply.waitFor()
  await page.keyboard.press('Escape')
  await focused(input(page))
  assert.equal((await api(path)).length, 1)
})

test('Buzz · document to issue and back keeps sharing, reactions and the active reply inside the channel', async (t) => {
  const app = await desktop(t)
  const { page, api, field, button } = app
  const path = (await create(app, '편집회의')) + '/messages'
  await page.setViewportSize({ width: 1440, height: 920 })
  await button('새 문서').click()
  await field('문서 제목').fill('기획 인터뷰')
  await field('문서 제목').press('Enter')
  await page.keyboard.insertText('인용 범위를 확인합니다.')
  await page.keyboard.press('Control+s')
  await page.locator('.dp-page:visible .dp-saved').filter({ hasText: '저장됨' }).first().waitFor()
  await button('캔버스 보기').click()
  await page.locator('affine-edgeless-note').first().waitFor()
  await button('페이지 보기').click()
  await page
    .locator('.dp-page:visible affine-paragraph')
    .getByText(/인용 범위/)
    .first()
    .waitFor()
  await section(page)
  const editor = page.locator('.aw-conversation .aw-composer textarea')
  await editor.fill('인용문 교정')
  await editor.press('Enter')
  const row = sent(page.locator('.aw-conversation'))
  await row.click({ button: 'right' })
  await button('이슈로 만들기').click()
  await page.getByRole('button', { name: /편집회의.*원문 보기/ }).click()
  const thread = page.locator('.aw-thread')
  const reply = input(page, '스레드 답장')
  const share = thread.getByRole('checkbox', { name: '채널에도 보내기' })
  const checkShare = async () => {
    const [width, gap, offset] = await share.evaluate((box) => {
      const label = box.closest('label')
      const range = new Range()
      range.selectNodeContents(label.lastChild)
      const text = range.getBoundingClientRect()
      const rect = box.getBoundingClientRect()
      return [rect.width, text.left - rect.right, rect.left - label.getBoundingClientRect().left]
    })
    assert(
      width >= 12 && width <= 20 && offset <= 8 && gap >= 2 && gap <= 10,
      'Checkbox geometry ' + [width, gap, offset]
    )
    await insideWork(page, thread)
  }
  await reply.waitFor()
  await checkShare()
  await shot(page, 'document-return-1440')
  await page.keyboard.press('Escape')
  await editor.fill('채널에 남겨 둔 초안')
  await row.hover()
  await row.getByRole('button', { name: '답글', exact: true }).click()
  await reply.fill('확인할 답글')
  await share.check()
  await page.setViewportSize({ width: 320, height: 650 })
  await checkShare()
  await shot(page, 'document-thread-320')
  assert(await editor.evaluate((node) => !!node.closest('[inert]')))
  await editor.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
  await page.keyboard.press('Control+l')
  await focused(reply)
  assert.equal(await editor.inputValue(), '채널에 남겨 둔 초안')
  await thread.locator('.bz-root').press('Shift+F10')
  await insideWork(page)
  const icons = page.locator('dialog .bz-emojis button')
  const tops = await icons.evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().top))
  assert.equal(tops.length, 6)
  assert.equal(new Set(tops).size, 1)
  await button('다른 반응').click()
  await focused(field('이모지 검색'))
  await insideWork(page)
  await shot(page, 'document-emoji-320')
  await field('이모지 검색').fill('축하')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await thread.getByText('🎉 1').waitFor()
  await button('이모지').click()
  await insideWork(page, thread.locator('.aw-suggest'))
  await page.getByRole('option', { name: '👍', exact: true }).click()
  assert.match(await reply.inputValue(), /👍/)
  assert(await share.isChecked())
  assert.equal((await api(path)).length, 1)
  await page.keyboard.press('Escape')
  await focused(editor)
  assert.equal(await editor.inputValue(), '채널에 남겨 둔 초안')
})

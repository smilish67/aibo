// Run after building @aibo/desktop. Each desktop() is an isolated, loopback-only
// production shell with its own Core, SQLite database, profile and project.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { desktop } from '../desktop/fixture.mjs'

const shot = async (page, name) => {
  if (process.env.BUZZ_SHOTS)
    await page.screenshot({ path: process.env.BUZZ_SHOTS + '/' + name + '.png', animations: 'disabled' })
}
const message = (page, text) =>
  page.locator('.aw-conversation article[data-delivery=sent]').filter({ hasText: text })
const room = (page, name) => page.locator('.bz-room').filter({ hasText: name })
const key = (page, name) => page.getByRole('button', { name, exact: true })
const focus = async (el) => assert(await el.evaluate((node) => node === document.activeElement))
async function setup(t) {
  const app = await desktop(t)
  const { page, ws, id, api, title } = app
  const team = await api(ws + '/channels', {
    name: '공부',
    topic: '함께 읽고 궁금한 점을 나누는 공간',
    projectId: id
  })
  const path = ws + '/channels/' + team.id
  await title('채널').click()
  const input = app.field('메시지')
  await input.waitFor()
  return { ...app, team, path, input }
}

test('Buzz · channel beginning, one message, keyboard navigation, broadcast, draft and quote', async (t) => {
  const { page, input, button, field, path, api, response } = await setup(t)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.getByText(/함께 이야기해요/).waitFor()
  assert.equal(await page.locator('.aw-message').count(), 0)
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.getByRole('button', { name: /산출물 만들기|새 세션|규칙 만들기/ }).count(), 0)
  await shot(page, 'empty-1920')
  await page.keyboard.press('Control+l')
  await focus(input)
  await input.fill('첫 번째 질문입니다.')
  const sent = await (await response(path + '/messages', () => input.press('Enter'))).json()
  const row = message(page, sent.contentMd)
  await row.waitFor()
  for (const width of [1920, 1366]) {
    await page.setViewportSize({ width, height: width === 1920 ? 1080 : 768 })
    const box = await row.boundingBox()
    const composer = await page.locator('.aw-composer').boundingBox()
    assert(composer.y - box.y - box.height < 60 && composer.y >= box.y + box.height)
    assert.equal(await page.locator('.aw-message').count(), 1)
    assert((await row.locator('p').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 15)
    await shot(page, 'single-' + width)
  }
  await page.setViewportSize({ width: 1920, height: 1080 })
  await input.fill('- 줄바꿈')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '- 줄바꿈\n- ')
  await page.keyboard.insertText('둘째 항목')
  await input.press('Control+Enter')
  await page.locator('article[data-grouped=true]').waitFor()
  await input.press('ArrowUp')
  await focus(page.locator('article').last())
  await page.keyboard.press('r')
  await button('🎉').click()
  await page.getByText('🎉 1').waitFor()
  await input.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await focus(row)
  await page.keyboard.press('t')
  const reply = field('스레드 답장')
  await reply.waitFor()
  await focus(reply)
  const pane = page.locator('.aw-conversation')
  const thread = page.locator('.aw-thread')
  assert.equal(await button('대화 위에 열기').getAttribute('aria-pressed'), 'true')
  assert(await pane.evaluate((node) => node.inert))
  const sheet = await thread.boundingBox()
  const channel = await pane.boundingBox()
  const assistant = await page.getByTestId('right-amadeus-panel').boundingBox()
  assert(sheet.y > channel.y && sheet.x + sheet.width <= assistant.x)
  assert(Math.abs(sheet.y + sheet.height - (channel.y + channel.height)) < 20)
  await reply.fill('채널과 함께 보는 답글')
  await page.getByLabel('채널에도 보내기').check()
  await reply.press('Enter')
  await message(page, '함께 보는 답글').waitFor()
  const child = page.locator('.aw-thread article').filter({ hasText: '함께 보는 답글' })
  await child.hover()
  await child.getByRole('button', { name: '답글', exact: true }).click()
  await reply.fill('지정한 답글 초안')
  await button('대화 위에 열기').click()
  await button('오른쪽에 열기').click()
  await focus(reply)
  assert.equal(await reply.inputValue(), '지정한 답글 초안')
  await button('답글 지정 취소').waitFor()
  assert.equal(await pane.evaluate((node) => node.inert), false)
  const side = await thread.boundingBox()
  const main = await pane.boundingBox()
  assert(main.x + main.width <= side.x + 1 && side.x + side.width <= assistant.x)
  await shot(page, 'split-1920')
  await button('스레드 닫기').click()
  await row.locator('[data-thread-draft]').click()
  assert.equal(await reply.inputValue(), '지정한 답글 초안')
  await button('답글 지정 취소').waitFor()
  assert.equal(await page.getByLabel('채널에도 보내기').count(), 0)
  await reply.press('Enter')
  await page.locator('.aw-thread article .bz-context').filter({ hasText: '함께 보는 답글' }).waitFor()
  const replies = await api(path + '/messages?parentMessageId=' + sent.id)
  assert.equal(replies[1].replyToId, replies[0].id)
  await shot(page, 'thread-1920')
  await button('대화 환경설정').click()
  const placement = page.getByLabel('새 스레드 위치')
  assert.equal(await placement.inputValue(), 'sheet')
  await placement.selectOption('right')
  await button('닫기').click()
  assert.equal(await button('대화 위에 열기').getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await reply.waitFor({ state: 'hidden' })
  await input.fill('공부용 초안')
  const other = await api(path.split('/channels/')[0] + '/channels', { name: '독서' })
  await room(page, other.name).click()
  assert.equal(await input.inputValue(), '')
  await input.fill('독서용 초안')
  await room(page, '공부').click()
  assert.equal(await input.inputValue(), '공부용 초안')
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await page.getByTitle('채널', { exact: true }).click()
  await row.press('t')
  await reply.waitFor()
  assert.equal(await button('오른쪽에 열기').getAttribute('aria-pressed'), 'true')
  assert.equal(await input.inputValue(), '공부용 초안')
})

test('Buzz · format, slash, drag/drop, per-file recovery, pin search, edit and Undo', async (t) => {
  const { page, input, path, button, field, api } = await setup(t)
  await input.fill('/search')
  await input.press('Enter')
  await field('검색어').waitFor()
  await page.keyboard.press('Escape')
  await input.fill('검토하기')
  await input.selectText()
  await input.press('Control+b')
  assert.equal(await input.inputValue(), '**검토하기**')
  await button('서식 미리 보기').click()
  await page.locator('.aw-composer .bz-markdown strong').waitFor()
  await input.press('End')
  await button('이모지').click()
  await page.getByRole('option', { name: '👍', exact: true }).click()
  assert.match(await input.inputValue(), /👍/)
  let attempts = 0
  await page.route('**/attachments', (route) => (++attempts === 1 ? route.abort() : route.continue()))
  await page.locator('.aw-conversation').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['notes'], '메모.txt', { type: 'text/plain' }))
    data.items.add(
      new File(
        [
          Uint8Array.from(
            atob(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1kAAAAASUVORK5CYII='
            ),
            (c) => c.charCodeAt(0)
          )
        ],
        '점.png',
        { type: 'image/png' }
      )
    )
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await page.locator('.bz-files [role=alert]').waitFor()
  assert(await button('보내기').isDisabled())
  await page.getByRole('button', { name: /다시 시도$/ }).click()
  await page
    .getByText(/준비됨/)
    .nth(1)
    .waitFor()
  assert.equal(attempts, 3)
  await button('보내기').click()
  const row = message(page, '검토하기')
  await row.locator('strong').filter({ hasText: '검토하기' }).waitFor()
  await row.locator('img').waitFor()
  assert.equal((await api(path + '/messages'))[0].attachments.length, 2)
  await row.click({ button: 'right' })
  await button('메시지 고정').click()
  await row.locator('[aria-label=고정됨]').waitFor()
  await button('고정 메시지').click()
  await field('결과에서 검색').fill('다른 내용')
  await page.getByText('일치하는 메시지가 없어요.').waitFor()
  await field('결과에서 검색').fill('검토')
  await row.click({ button: 'right' })
  await button('고정 해제').click()
  await field('결과에서 검색').fill('')
  await page.getByText('고정된 메시지가 없어요.').waitFor()
  await button('고정 메시지').click()
  await row.click({ button: 'right' })
  await button('메시지 수정').click()
  await field('메시지 수정').fill('수정한 내용')
  await button('저장').click()
  const revised = message(page, '수정한 내용')
  await revised.click({ button: 'right' })
  await button('메시지 삭제').click()
  await revised.waitFor({ state: 'detached' })
  await button('실행 취소').click()
  await revised.waitFor()
  await page.keyboard.press('Control+f')
  await field('검색어').fill('수정')
  await page.locator('.bz-event').filter({ hasText: '수정한 내용' }).click()
  await page.locator('.aw-thread .bz-root').filter({ hasText: '수정한 내용' }).waitFor()
})

test('Buzz · muted direct mention, catch-up, workspace filing, focus and activity', async (t) => {
  const { page, button, field, path, ws, id, api } = await setup(t)
  const origin = new URL(page.url()).origin
  const context = await page.context().browser().newContext()
  t.after(() => context.close())
  const peer = async (url, data) => {
    const res = await context.request.post(origin + url, { headers: { origin }, data })
    assert.equal(res.status(), 200)
    return res.json()
  }
  const { user } = await peer('/api/auth/register', {
    email: 'reader@example.invalid',
    name: '나래',
    password: randomUUID()
  })
  await api(ws + '/invites', { userId: user.id })
  const other = await api(ws + '/channels', { name: '질문', projectId: id, memberIds: [user.id] })
  const destination = ws + '/channels/' + other.id
  await room(page, '질문').click({ button: 'right' })
  await page.getByLabel('대화 알림').selectOption('none')
  await page.getByRole('dialog').getByRole('button', { name: '즐겨찾기' }).click()
  await button('닫기').click()
  await page
    .locator('.bz-group')
    .filter({ hasText: '즐겨찾기' })
    .locator('.bz-room')
    .filter({ hasText: '질문' })
    .waitFor()
  await peer(destination + '/messages', { contentMd: '일반 메시지' })
  await room(page, '질문').getByText('1').waitFor()
  assert.equal(await page.locator('.bz-toast').count(), 0)
  await peer(destination + '/messages', { contentMd: '@검수자 확인 요청' })
  await page.locator('.bz-toast').filter({ hasText: '멘션' }).waitFor()
  await room(page, '질문').click()
  await page.locator('[data-new-messages-boundary]').waitFor()
  await room(page, '공부').click()
  for (let i = 0; i < 32; i++) await api(path + '/messages', { contentMd: '기록 ' + i })
  await message(page, '기록 31').waitFor()
  const feed = page.locator('.aw-feed')
  await feed.evaluate((el) => {
    el.scrollTop = 10
  })
  await button('최신 메시지로').waitFor()
  await peer(path + '/messages', { contentMd: '늦은 글' })
  await button('새 메시지 1개').click()
  await page.locator('[data-jump-to-latest]').waitFor({ state: 'hidden' })
  await button('대화 환경설정').click()
  await button('집중 시작').click()
  await room(page, '질문').waitFor({ state: 'hidden' })
  await field('대화 찾기').fill('질문')
  await room(page, '질문').waitFor()
  await field('대화 찾기').fill('')
  await page.getByRole('button', { name: /집중 종료/ }).click()
  await page.locator('.bz-side-head').getByRole('button', { name: /활동/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '멘션' }).click()
  await page.locator('.bz-event').filter({ hasText: '확인 요청' }).waitFor()
  await page.getByLabel('미확인', { exact: true }).check()
  await page.getByText('조건에 맞는 결과가 없어요.').waitFor()
  await button('반응').click()
  assert.equal(await page.getByLabel('미확인', { exact: true }).isChecked(), false)
})

test('Buzz · compact shared surface, narrow widths, touch, long text and isolated drafts', async (t) => {
  const { page, api, ws, id, button, field, title } = await desktop(t)
  const room1 = await api(ws + '/channels', { name: '공부', projectId: id })
  const path = ws + '/channels/' + room1.id + '/messages'
  await api(path, { contentMd: '읽은 내용을 정리해 봤어요.' })
  const { build } = await import('vite')
  const { fileURLToPath } = await import('node:url')
  const result = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      rollupOptions: { input: fileURLToPath(new URL('./buzz-compact.mjs', import.meta.url)) }
    }
  })
  const script = result.output.find((x) => x.type === 'chunk' && x.isEntry)
  const css = result.output.find((x) => x.fileName.endsWith('.css'))
  const origin = new URL(page.url()).origin
  const mobile = await page.context().newPage()
  mobile.setDefaultTimeout(6500)
  const errors = []
  mobile.on('pageerror', (e) => errors.push(e.name))
  // A route.fulfill document has no loopback address provenance in
  // Chromium. Let Core serve its real HTML, replacing only this tab's entry
  // assets so the WebSocket uses the same actual local network origin.
  const entry = await page.locator('script[type=module][src]').first().getAttribute('src')
  // The app's own entry loads its styles together with the rest of the app, so this one brings them.
  const look = css.source + '\nbody{margin:0}#root{height:100dvh}'
  const dress = `document.head.append(Object.assign(document.createElement('style'), { textContent: ${JSON.stringify(look)} }))\n`
  await mobile.route(new URL(entry, origin).href, (r) =>
    r.fulfill({ contentType: 'text/javascript', body: dress + script.code })
  )
  const session = await mobile.context().newCDPSession(mobile)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await mobile.setViewportSize({ width: 390, height: 844 })
  await mobile.goto(origin)
  await mobile.waitForFunction(() => window.connection?.() === 'online')
  const row = message(mobile, '읽은 내용')
  await row.waitFor()
  await shot(mobile, 'single-390')
  await title('채널').click()
  const input = field('메시지')
  await input.fill('첫 창에서 작성')
  const small = mobile.getByLabel('메시지', { exact: true })
  await mobile.waitForFunction(
    () => document.querySelector('.aw-composer textarea')?.value === '첫 창에서 작성'
  )
  await small.fill('두 번째 창에서 변경')
  await button('내 초안 유지').waitFor()
  assert.equal(await button('보내기').isDisabled(), true)
  await button('저장본 불러오기').click()
  assert.equal(await input.inputValue(), '두 번째 창에서 변경')
  await mobile.reload()
  assert.equal(await small.inputValue(), '두 번째 창에서 변경')
  await small.fill('')
  const tap = async (locator) => {
    const box = await locator.boundingBox()
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
    })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await tap(row.getByRole('button', { name: '메시지 작업' }))
  await mobile.getByRole('dialog').waitFor()
  assert.equal(
    await mobile.getByRole('button', { name: /카드 꽂기|보드 편집|보드에 참조|Send to Canvas/ }).count(),
    0
  )
  await key(mobile.getByRole('dialog'), '답글').click()
  const reply = mobile.getByLabel('스레드 답장', { exact: true })
  await reply.fill('모바일 답글')
  await tap(key(mobile, '답장 보내기'))
  await mobile.locator('.aw-thread article[data-delivery=sent]').waitFor()
  await key(mobile, '스레드 닫기').click()
  await key(mobile, '대화 목록 열기').click()
  await room(mobile, '공부').click()
  await mobile.setViewportSize({ width: 320, height: 650 })
  await small.fill('한글'.repeat(180))
  await key(mobile, '보내기').click()
  await message(mobile, '한글').waitFor()
  assert(
    await mobile.evaluate(() =>
      [...document.querySelectorAll('.aibo-work,.aw-message,.aw-composer,.bz-header')].every(
        (el) => el.scrollWidth <= el.clientWidth + 1
      )
    )
  )
  await shot(mobile, 'long-320')

  // The host echoes internal changes as props, including a complete remount.
  // Passive resolution must keep the exact linked reply and never emit.
  const original = (await api(path))[0]
  const linked = (await api(path + '?parentMessageId=' + original.id))[0]
  const second = await api(ws + '/channels', { name: '작업', projectId: id })
  const url = () => new URL(mobile.url()).searchParams.get('thread')
  const events = () => mobile.evaluate(() => window.focusEvents)
  await mobile.setViewportSize({ width: 390, height: 520 })
  await mobile.goto(origin + '/?thread=' + linked.id)
  await mobile.locator('.aw-thread article.aw-focus').filter({ hasText: '모바일 답글' }).waitFor()
  assert.equal(url(), linked.id)
  assert.deepEqual(await events(), [])
  await mobile.evaluate(() => window.dispatchEvent(new Event('remount')))
  await mobile.locator('.aw-thread article.aw-focus').filter({ hasText: '모바일 답글' }).waitFor()
  assert.equal(url(), linked.id)
  assert.deepEqual(await events(), [])
  await shot(mobile, 'linked-reply-390')
  await mobile.keyboard.press('Escape')
  await mobile.locator('.aw-thread').waitFor({ state: 'hidden' })
  assert.equal(url(), null)
  await row.press('t')
  await reply.waitFor()
  assert.equal(url(), original.id)
  await mobile.locator('.aw-thread article').press('t')
  await mobile.waitForFunction(
    (id) => new URL(location.href).searchParams.get('thread') === id,
    linked.id
  )
  await key(mobile, '스레드 닫기').click()
  await row.getByRole('button', { name: '메시지 작업' }).click()
  const menu = mobile.locator('dialog[open]')
  await menu.waitFor()
  assert(
    await menu.evaluate((e) => {
      const box = e.getBoundingClientRect(),
        surface = e.closest('.aibo-work.bz').getBoundingClientRect()
      return (
        box.left >= surface.left &&
        box.right <= surface.right &&
        box.top >= surface.top &&
        box.bottom <= surface.bottom
      )
    })
  )
  await shot(mobile, 'menu-390')
  await mobile.keyboard.press('Escape')
  await key(mobile, '대화 목록 열기').click()
  await room(mobile, '작업').click()
  assert.deepEqual(await events(), [null, original.id, linked.id, null, null])
  assert.equal(url(), null)
  await mobile.reload()
  await mobile.locator('.bz-title').filter({ hasText: '작업' }).waitFor()
  assert.deepEqual(await events(), [])
  assert.equal(await mobile.locator('.aw-thread').count(), 0)
  await small.fill('이동 뒤 작성')
  await small.press('Enter')
  await message(mobile, '이동 뒤 작성').waitFor()
  assert.equal((await api(ws + '/channels/' + second.id + '/messages')).length, 1)
  assert.equal((await api(path + '?parentMessageId=' + original.id)).length, 1)
  const selectedPath = ws + '/channels/' + second.id + '/messages'
  const [note] = await api(selectedPath)
  const synced = mobile.waitForResponse((r) => new URL(r.url()).pathname === ws + '/messages/' + note.id)
  const issue = await api(selectedPath + '/' + note.id + '/promote', { projectId: id })
  await mobile.evaluate((issueId) => {
    window.expectedIssue = issueId
  }, issue.id)
  const chip = mobile.getByRole('button', { name: issue.issueKey + ' · 백로그 이슈 열기' })
  const syncedRow = await (await synced).json()
  assert.equal(syncedRow.linkedIssue?.issueKey, issue.issueKey)
  await chip.waitFor()
  for (const width of [320, 390]) {
    await mobile.setViewportSize({ width, height: 520 })
    await chip.scrollIntoViewIfNeeded()
    assert(
      await chip.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.closest('article').scrollWidth <= el.closest('article').clientWidth + 1 &&
          el.getBoundingClientRect().height >= 36
      )
    )
    await shot(mobile, 'issue-compact-' + width)
  }
  await tap(chip)
  await mobile.waitForFunction(() => !!window.openedIssue)
  assert.deepEqual(await mobile.evaluate(() => window.openedIssue), { id: issue.id, projectId: id })

  // This host keeps the conversation mounted when onOpen runs. Promoting a
  // thread's root must not insert the source message into its own replies.
  await small.fill('스레드 원문 이슈 전환')
  await small.press('Enter')
  const source = message(mobile, '스레드 원문 이슈 전환')
  await source.press('t')
  const thread = mobile.locator('.aw-thread')
  const root = thread.locator('.bz-root')
  await root.press('Shift+F10')
  const promoted = mobile.waitForResponse((r) => r.url().endsWith('/promote'))
  await mobile.evaluate(() => {
    window.openedIssue = undefined
    window.creatingIssue = true
  })
  await tap(key(mobile.getByRole('dialog'), '이슈로 만들기'))
  const created = await (await promoted).json()
  await mobile.waitForFunction(() => !!window.openedIssue)
  assert.deepEqual(await mobile.evaluate(() => window.openedIssue), { id: created.id, projectId: id })
  await root.getByText(created.issueKey).waitFor()
  assert.equal(await thread.locator('article').count(), 0)
  // The isolated desktop does not yet pass onFocusChange. Exercise the
  // same route contract with an exact reply deep link in another project.
  const other = await api(ws + '/projects', { name: '편집실', keyPrefix: 'EDIT' })
  const otherRoom = await api(ws + '/channels', { name: '편집 회의', projectId: other.id })
  const otherPath = ws + '/channels/' + otherRoom.id + '/messages'
  const otherRoot = await api(otherPath, { contentMd: '편집 일정' })
  const otherReply = await api(otherPath, { contentMd: '회의 시간', parentMessageId: otherRoot.id })
  await mobile.setViewportSize({ width: 1500, height: 900 })
  await mobile.goto(origin + '/?project=' + id + '&thread=' + otherReply.id)
  await thread.locator('article.aw-focus').filter({ hasText: otherReply.contentMd }).waitFor()
  await reply.fill('다른 프로젝트 전용 초안')
  assert.deepEqual(await events(), [])
  await key(mobile, '모든 프로젝트').click()
  await mobile.locator('.bz-title').waitFor()
  assert.equal(url(), null)
  assert.deepEqual(await events(), [null])
  assert.equal(await thread.count(), 0)
  await mobile.reload()
  await mobile.locator('.bz-title').waitFor()
  assert.equal(url(), null)
  assert.equal(await thread.count(), 0)
  assert.equal(await small.inputValue(), '')
  await room(mobile, '편집 회의').click()
  await message(mobile, '편집 일정').press('t')
  assert.equal(await reply.inputValue(), '다른 프로젝트 전용 초안')
  await key(mobile, '모든 프로젝트').click()
  await mobile.locator('.bz-title').waitFor()
  assert.equal(url(), null)
  assert.deepEqual(await events(), [null, otherRoot.id, null])
  await shot(mobile, 'project-filter-cleared')
  await session.detach()
  await mobile.close()
  assert.deepEqual(errors, [])
})

test('Buzz · new conversations, local sections, preferences, archive undo and Solo', async (t) => {
  const { page, button, field, api, ws, input } = await setup(t)
  await button('대화 폴더 만들기').click()
  await field('폴더 이름').fill('자료실')
  await page.getByRole('dialog').getByRole('button', { name: '만들기', exact: true }).click()
  await room(page, '공부').dragTo(page.locator('.bz-group').filter({ hasText: '자료실' }))
  const group = page.locator('.bz-group').filter({ hasText: '자료실' })
  await group.locator('.bz-room').waitFor()
  await button('자료실 새 대화').click()
  await field('대화 이름').fill('새 채널')
  await button('대화 만들기').click()
  await page.locator('.bz-title').filter({ hasText: '새 채널' }).waitFor()
  await group.locator('.bz-room').filter({ hasText: '새 채널' }).waitFor()
  await button('자료실 보기 설정').click()
  await field('폴더 이름').fill('검토 자료')
  await field('폴더 이름').press('Enter')
  await button('검토 자료 보기 설정').waitFor()
  await button('폴더 해제').click()
  await page.locator('.bz-room').filter({ hasText: '새 채널' }).waitFor()
  await button('실행 취소').click()
  const restored = page.locator('.bz-group').filter({ hasText: '검토 자료' })
  await restored.locator('.bz-room').filter({ hasText: '새 채널' }).waitFor()
  assert.equal(await restored.locator('.bz-room').count(), 2)
  await button('대화 환경설정').click()
  await page.getByLabel('조밀하게 표시').check()
  assert.equal(await page.getByLabel('메시지 너비').count(), 0)
  await page.getByLabel('서식 도구와 목록 자동 완성').uncheck()
  await page.getByLabel('⌘/Ctrl + Enter로만 전송').check()
  await button('닫기').click()
  assert.equal(await page.locator('.bz-tools').count(), 0)
  await input.fill('초안')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '초안\n')
  await input.press('Control+Enter')
  await message(page, '초안').waitFor()
  await page.locator('.bz-title').click()
  await button('대화 보관').click()
  await page.getByText('보관된 대화예요.').waitFor()
  await button('실행 취소').click()
  await input.waitFor()
  await button('새 대화').click()
  await page.getByRole('dialog').getByRole('combobox', { name: '유형' }).selectOption('solo')
  await field('대화 이름').fill('나와 아이보')
  await button('대화 만들기').click()
  await page.getByText('아이보에게 보내기').waitFor()
  assert.equal(await button('고정 메시지').count(), 0)
  await input.fill('남은 이슈')
  await input.press('Control+Enter')
  await page.locator('.aw-thread article.aw-focus').waitFor()
  const solo = (await api(ws + '/channels')).find((r) => r.isSolo)
  const [source] = await api(ws + '/channels/' + solo.id + '/messages')
  assert.equal(source.contentMd, '@아이보 남은 이슈')
  assert.equal(solo.memberCount, 1)
})

test('Buzz · outside mention consent, direct message, hidden unread and previous list', async (t) => {
  const { page, button, field, ws, id, api, input, response } = await setup(t)
  const origin = new URL(page.url()).origin
  const context = await page.context().browser().newContext()
  t.after(() => context.close())
  const peer = async (url, data) => {
    const res = await context.request.post(origin + url, { headers: { origin }, data })
    assert.equal(res.status(), 200)
    return res.json()
  }
  const { user } = await peer('/api/auth/register', {
    email: 'member@example.invalid',
    name: '나래',
    password: randomUUID()
  })
  await api(ws + '/invites', { userId: user.id })
  await button('새 대화').click()
  await page.getByRole('dialog').getByRole('combobox', { name: '유형' }).selectOption('private')
  await field('대화 이름').fill('비공개 회의')
  const channel = await (await response(ws + '/channels', () => button('대화 만들기').click())).json()
  const path = ws + '/channels/' + channel.id
  await page.locator('.bz-title').filter({ hasText: '비공개 회의' }).waitFor()
  await input.fill('@나래 초대 전')
  await page.getByText(/초대하면 이전 기록도 공개돼요/).waitFor()
  await response(path + '/messages', () => input.press('Enter'))
  assert.equal((await api(path + '/members')).length, 1)
  await input.fill('@나래 초대 후')
  await page.getByLabel('전송할 때 초대').check()
  await response(path + '/messages', () => input.press('Enter'))
  assert.equal((await api(path + '/members')).length, 2)
  await button('새 대화').click()
  await page.getByRole('dialog').getByRole('combobox', { name: '유형' }).selectOption('dm')
  await page.getByRole('radio', { name: '나래' }).check()
  const dm = await (await response(ws + '/channels', () => button('대화 만들기').click())).json()
  assert.equal(dm.kind, 'dm')
  await page.locator('.bz-title').filter({ hasText: '나래' }).waitFor()
  await input.fill('@아마데우스 남은 이슈')
  assert(await button('보내기').isDisabled())
  await page.getByLabel(/이 메시지를 아이보에게/).check()
  assert(await button('보내기').isEnabled())
  await input.fill('')
  await button('채널 보기 설정').click()
  await page.getByLabel('채널 정렬').selectOption('name')
  await button('채널 보기 설정').click()
  const grip = page.getByRole('separator', { name: '채널 높이' })
  await grip.press('ArrowUp')
  await peer(path + '/messages', { contentMd: '추가로 확인할 내용' })
  await button('미확인 대화 1개').click()
  await room(page, '비공개 회의').waitFor()
  await button('채널 보기 설정').click()
  await button('전체 목록').click()
  await room(page, '비공개 회의').click()
  await button('목록으로').waitFor()
  await page.keyboard.press('Escape')
  await button('목록으로').waitFor({ state: 'hidden' })
  await message(page, '추가로 확인할 내용').waitFor()
  await input.press('ArrowUp')
  await focus(message(page, '추가로 확인할 내용'))
  await page.keyboard.press('u')
  await page.locator('[data-new-messages-boundary]').getByText('읽음 처리').waitFor()
  assert.equal((await api(ws + '/channels?projectId=' + id)).length, 3)
})

test('Buzz · unread thread entry beyond both page sizes, unsubscribe and subscribe', async (t) => {
  const { page, button, path, ws, api } = await setup(t)
  const origin = new URL(page.url()).origin
  const context = await page.context().browser().newContext()
  t.after(() => context.close())
  const peer = async (url, data) => {
    const res = await context.request.post(origin + url, { headers: { origin }, data })
    assert.equal(res.status(), 200)
    return res.json()
  }
  const { user } = await peer('/api/auth/register', {
    email: 'thread-reader@example.invalid',
    name: '가람',
    password: randomUUID()
  })
  await api(ws + '/invites', { userId: user.id })
  const root = await api(path + '/messages', { contentMd: '원글' })
  const target = await api(path + '/messages', { contentMd: '질문', parentMessageId: root.id })
  await api(path + '/read', { messageId: target.id })
  for (let i = 1; i <= 61; i++) {
    await peer(path + '/messages', {
      contentMd: '답변 ' + i + '번',
      parentMessageId: root.id,
      replyToId: target.id
    })
  }
  const activity = async () => {
    await page.locator('.bz-side-head').getByRole('button', { name: /활동/ }).click()
    await key(page.getByRole('dialog'), '스레드').click()
  }
  await activity()
  const latest = page.locator('.bz-event').filter({ hasText: '답변 61번' })
  await latest.click()
  const first = page.locator('.aw-thread article.aw-focus').filter({ hasText: '답변 1번' })
  await first.waitFor()
  await page.locator('.aw-thread article').filter({ hasText: '답변 61번' }).waitFor()
  assert(
    await first.evaluate((el) => {
      const list = el.closest('.aw-feed').getBoundingClientRect()
      return (
        el.getBoundingClientRect().top >= list.top && el.getBoundingClientRect().bottom <= list.bottom
      )
    })
  )
  await page.locator('.aw-thread [data-new-messages-boundary]').waitFor()
  const gap = button('사이의 메시지 불러오기')
  if (await gap.isVisible()) await gap.click()
  await page.locator('.aw-thread article').filter({ hasText: '답변 2번' }).waitFor()
  await button('사이의 메시지 불러오기').waitFor({ state: 'hidden' })
  await first.click({ button: 'right' })
  await button('스레드 구독 해제').click()
  await activity()
  await page.getByText('조건에 맞는 결과가 없어요.').waitFor()
  await page.keyboard.press('Escape')
  await first.click({ button: 'right' })
  await button('스레드 구독').click()
  await activity()
  await latest.waitFor()
})

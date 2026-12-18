import assert from 'node:assert/strict'
import { test } from 'node:test'
import { desktop } from './fixture.mjs'

test('작은 창에서 보드 다음에 만든 이슈의 제목과 열기 동작을 알림이 가리지 않는다', async (t) => {
  const { page, note, title, button, field } = await desktop(t)
  await page.setViewportSize({ width: 600, height: 400 })
  await note('원고', '검토할 부분')
  await page.locator('.d-top .d-activity').filter({ hasText: '보드에 카드 추가' }).waitFor()
  await title('이슈').click()
  await button('새 이슈').click()
  const name = '인터뷰 원고 검토'
  await field('제목').fill(name)
  await button('이슈 생성').click()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const heading = detail.getByRole('heading', { name })
  const feedback = detail.locator('.pl-toast')
  const link = feedback.getByRole('link', { name: '열기', exact: true })
  await link.waitFor()
  await heading.waitFor()
  assert.equal(await page.locator('.d-toast').count(), 0)
  assert.doesNotMatch(await page.locator('.d-top').innerText(), /보드에 카드 추가/)
  for (const size of [
    { width: 600, height: 400 },
    { width: 390, height: 800 },
    { width: 1366, height: 768 }
  ]) {
    await page.setViewportSize(size)
    for (const target of [heading, link, feedback.getByRole('button', { name: '알림 닫기' })]) {
      const hit = await target.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      })
      assert.ok(hit, size.width + 'px · ' + (await target.innerText()))
    }
    if (process.env.PLANE_SHOTS)
      await page.screenshot({ path: process.env.PLANE_SHOTS + '/created-' + size.width + '.png' })
  }
  await feedback.getByRole('button', { name: '알림 닫기' }).click()
  await feedback.waitFor({ state: 'hidden' })
  await heading.click()
  assert.equal(await field('이슈 제목').inputValue(), name)
})

test('shared links switch to an authorized workspace, reveal issue and reply, and refuse foreign spaces', async (t) => {
  const { page, api } = await desktop(t)
  const origin = new URL(page.url()).origin
  const team = await api('/api/workspaces', { name: '공동 작업실', slug: 'shared-work' })
  const ws = '/api/workspaces/' + team.id
  const project = await api(ws + '/projects', { name: '출판', keyPrefix: 'PUB' })
  const issue = await api(ws + '/projects/' + project.id + '/issues', { title: '교정지 검수 요청' })
  const projectPath = ws + '/projects/' + project.id
  const pin = () =>
    api(projectPath + '/board', { cardType: 'live_ref', payload: { refType: 'issue', refId: issue.id } })
  const [first, second] = await Promise.all([pin(), pin()])
  assert.equal(first.id, second.id)
  assert.equal((await api(projectPath + '/board')).length, 1)
  const room = await api(ws + '/channels', { name: '편집회의', projectId: project.id })
  const messages = ws + '/channels/' + room.id + '/messages'
  const parent = await api(messages, { contentMd: '최종 교정지가 올라왔어요' })
  const reply = await api(messages, { contentMd: '목차를 확인했어요', parentMessageId: parent.id })
  const base = origin + '/?workspace=' + team.id
  await page.goto(base + '&issue=' + issue.id)
  const surface = page.locator('.d-global:visible')
  await surface.getByText('교정지 검수 요청', { exact: true }).first().waitFor()
  await page.reload()
  await surface.getByText('교정지 검수 요청', { exact: true }).first().waitFor()
  await page.goto(base + '&thread=' + reply.id)
  await surface.getByText('목차를 확인했어요', { exact: true }).first().waitFor()
  await page.reload()
  await surface.getByText('목차를 확인했어요', { exact: true }).first().waitFor()
  await page.getByTitle('이슈', { exact: true }).first().click()
  assert.equal(new URL(page.url()).searchParams.has('thread'), false)
  const paths = []
  page.on('request', (req) => paths.push(new URL(req.url()).pathname))
  await page.goto(origin + '/?workspace=unavailable&thread=' + reply.id)
  await page.getByText(/이 링크를 열 수 없습니다/).waitFor()
  assert(!paths.some((path) => path.includes('/unavailable/') || path.includes(reply.id)))
  assert.equal(await page.getByText('목차를 확인했어요').count(), 0)
})

test('상세와 스레드를 열고 닫으면 표시한 대상만 다시 열고 작업 중인 입력은 유지한다', async (t) => {
  const { page, api, ws, id, root, field, button } = await desktop(t)
  const origin = new URL(page.url()).origin
  const first = await api(root + '/issues', { title: '이전 교정지 확인' })
  const second = await api(root + '/issues', { title: '새 교정지 확인' })
  const room = await api(ws + '/channels', { name: '편집 회의', projectId: id })
  const path = ws + '/channels/' + room.id + '/messages'
  const a = await api(path, { contentMd: '첫 번째 원고' })
  const reply = await api(path, { contentMd: '표지 확인', parentMessageId: a.id })
  const b = await api(path, { contentMd: '두 번째 원고' })
  const address = (kind) => new URL(page.url()).searchParams.get(kind)
  const go = (kind, value) =>
    page.goto(
      origin + '/?workspace=' + ws.split('/').at(-1) + '&' + kind + '=' + value + '&view=wide#memo'
    )
  const check = () => {
    assert.equal(address('view'), 'wide')
    assert.equal(new URL(page.url()).hash, '#memo')
  }
  await go('issue', first.id)
  await page.locator('[aria-label="이슈 상세"] h3').first().waitFor()
  assert.equal(await page.locator('[aria-label="이슈 상세"] h3').first().innerText(), first.title)
  await button('상세 닫기').click()
  assert.equal(address('issue'), null)
  await page.locator('.aw-open').filter({ hasText: second.title }).click()
  await page.locator('[aria-label="이슈 상세"] h3').first().waitFor()
  assert.equal(address('issue'), second.id)
  check()
  await page.reload()
  await page.locator('[aria-label="이슈 상세"] h3').first().waitFor()
  assert.equal(await page.locator('[aria-label="이슈 상세"] h3').first().innerText(), second.title)
  await button('상세 닫기').click()
  assert.equal(address('issue'), null)
  await go('thread', reply.id)
  await page.locator('.aw-thread').getByText(reply.contentMd, { exact: true }).waitFor()
  assert.equal(address('thread'), reply.id)
  await button('스레드 닫기').click()
  assert.equal(address('thread'), null)
  await field('메시지').fill('답장을 확인하고 이어 쓰기')
  const row = page
    .locator('.aw-conversation article[data-delivery=sent]')
    .filter({ hasText: b.contentMd })
  await row.hover()
  await row.getByRole('button', { name: '답글', exact: true }).click()
  await field('스레드 답장').waitFor()
  assert.equal(address('thread'), b.id)
  check()
  assert.equal(await field('메시지').inputValue(), '답장을 확인하고 이어 쓰기')
  await page.reload()
  await page.locator('.aw-thread').getByText(b.contentMd, { exact: true }).waitFor()
  assert.equal(address('thread'), b.id)
  await button('스레드 닫기').click()
  assert.equal(address('thread'), null)
  assert.equal(address('workspace'), null)
  check()
})

test('실제 채널 원문 → 이슈 → 삭제 → 실행 취소와 휴지통 복원이 열린 채널·보드·검색에 함께 반영된다', async (t) => {
  const { page, api, ws, id, root, button, title, response } = await desktop(t)
  const channel = await api(ws + '/channels', { name: '원고 편집', projectId: id })
  const messages = ws + '/channels/' + channel.id + '/messages'
  const source = await api(messages, { contentMd: '사진 크레딧 확인' })
  const rowOf = (p) =>
    p.locator('.aw-conversation article[data-delivery=sent]').filter({ hasText: source.contentMd })
  const peer = await page.context().newPage()
  peer.on('pageerror', (e) => assert.fail(e.message))
  await peer.goto(page.url())
  await peer.getByTitle('채널', { exact: true }).click()
  const chip = rowOf(peer).locator('button.bz-issue')
  const gone = rowOf(peer).locator('[data-issue-status=trashed]')
  await rowOf(peer).waitFor()
  await title('채널').click()
  await rowOf(page).click({ button: 'right' })
  const promote = messages + '/' + source.id + '/promote'
  const issue = await (await response(promote, () => button('이슈로 만들기').click())).json()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const url = ws + '/issues/' + issue.id
  const show = async (name) => {
    if (process.env.BUZZ_SHOTS)
      await peer.screenshot({
        path: process.env.BUZZ_SHOTS + '/' + name + '.png',
        animations: 'disabled'
      })
  }
  await detail.getByRole('heading', { name: source.contentMd, exact: true }).waitFor()
  assert.equal(issue.descriptionMd, '')
  await detail.getByRole('button', { name: /원고 편집.*원문 보기/ }).waitFor()
  await chip.filter({ hasText: issue.issueKey }).getByText('백로그').waitFor()
  const state = (await api(root + '/states')).find((x) => x.stateGroup === 'started')
  await api(url, { stateId: state.id }, 'PATCH')
  await chip.getByText('진행 중').waitFor()
  await show('connected-channel')
  const ref = await api(root + '/board', {
    cardType: 'live_ref',
    payload: { refType: 'issue', refId: issue.id }
  })
  const card = async () => (await api(root + '/board')).find((row) => row.id === ref.id).payload
  const indexed = async () =>
    (await api(ws + '/search?q=' + encodeURIComponent('크레딧'))).some(
      (result) => result.id === issue.id
    )
  assert(await indexed())
  assert.match((await card()).title, /사진 크레딧/)
  await detail.getByRole('button', { name: issue.issueKey + ' 더 보기' }).click()
  await button('삭제').click()
  await button('실행 취소').waitFor()
  await gone.waitFor()
  assert.equal(new URL(page.url()).searchParams.has('issue'), false)
  assert.equal(await indexed(), false)
  assert.equal((await card()).title, '삭제된 이슈')
  assert.deepEqual(await api(ws + '/approvals'), [])
  await show('connected-deleted')
  await button('실행 취소').click()
  await chip.getByText('진행 중').waitFor()
  assert(await indexed())
  const row = page.locator('.aw-open').filter({ hasText: source.contentMd })
  await row.press('Delete')
  await gone.waitFor()
  await peer.reload()
  await peer.getByTitle('채널', { exact: true }).click()
  await gone.waitFor()
  await api(promote, {}, 'POST', 409)
  await button('휴지통').click()
  await page
    .getByRole('dialog', { name: '휴지통' })
    .getByRole('button', { name: '복원', exact: true })
    .click()
  await chip.getByText('진행 중').waitFor()
  await chip.click()
  await peer
    .getByRole('complementary', { name: '이슈 상세' })
    .getByRole('heading', { name: issue.title, exact: true })
    .waitFor()
  assert.equal(new URL(peer.url()).searchParams.get('issue'), issue.id)
  await show('connected-origin')
  await peer.getByRole('button', { name: /원고 편집.*원문 보기/ }).click()
  await peer.locator('.aw-thread').getByText(source.contentMd, { exact: true }).waitFor()
  assert.equal(new URL(peer.url()).searchParams.get('thread'), source.id)
  assert.match((await card()).title, /사진 크레딧/)
  assert.equal((await api(root + '/issues')).length, 1)
  assert.deepEqual(await api(root + '/trash'), [])
  assert.deepEqual(await api(ws + '/approvals'), [])
  await peer.close()
})

test('첫 댓글 저장 중 상세를 닫고 다시 쓴 초안은 앞선 응답이나 새로고침으로 사라지지 않는다', async (t) => {
  const { page, root, title, api, field, button, ws } = await desktop(t)
  const issue = await api(root + '/issues', { title: '편집 준비' })
  await title('이슈').click()
  const row = page.locator('.aw-open')
  await row.click()
  const input = field('댓글')
  const path = ws + '/issues/' + issue.id + '/comments'
  await input.fill('첫 댓글')
  const { promise: ready, resolve: written } = Promise.withResolvers()
  const { promise: delayed, resolve: release } = Promise.withResolvers()
  await page.route('**' + path, async (r) => {
    if (r.request().method() !== 'POST') return r.continue()
    const response = await r.fetch()
    written()
    await delayed
    await r.fulfill({ response })
  })
  const completed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === path && r.request().method() === 'POST'
  )
  try {
    await button('댓글 등록').click()
    await ready
    await button('상세 닫기').click()
    await row.click()
    await input.fill('다음 댓글 초안')
  } finally {
    release()
  }
  await completed
  await page.locator('.pl-comment button:enabled').waitFor()
  assert.equal((await api(path)).length, 1)
  assert.equal(await input.inputValue(), '다음 댓글 초안')
  await button('상세 닫기').click()
  await row.click()
  assert.equal(await input.inputValue(), '다음 댓글 초안')
  await page.reload()
  assert.equal(await input.inputValue(), '다음 댓글 초안')
})

test('필터와 행 메뉴는 높이가 짧은 화면에서도 항상 아마데우스 패널 앞에서 끝난다', async (t) => {
  const { page, root, title, api, button } = await desktop(t)
  for (let i = 1; i <= 6; i++) await api(root + '/issues', { title: '제목 편집 ' + i })
  await title('이슈').click()
  await button('필터').waitFor()
  for (const width of [1366, 701, 700, 641, 640, 560, 390]) {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 650 })
    for (const label of ['필터', '표시 설정', 'DOC-5 더 보기']) {
      await button(label).click()
      await page.locator('.pl-pop:popover-open').waitFor()
      await page.waitForFunction(() => {
        const bounds = document.querySelector('.d-global')?.getBoundingClientRect()
        const menu = document.querySelector('.pl-pop:popover-open')?.getBoundingClientRect()
        return (
          bounds &&
          menu &&
          menu.top >= bounds.top &&
          menu.left >= bounds.left &&
          menu.right <= bounds.right &&
          menu.bottom <= bounds.bottom
        )
      })
      const action = await button(label).boundingBox()
      const menu = await page.locator('.pl-pop:popover-open').boundingBox()
      assert.ok(
        menu.x >= action.x + action.width ||
          menu.x + menu.width <= action.x ||
          menu.y >= action.y + action.height ||
          menu.y + menu.height <= action.y,
        width + 'px ' + label + ' 버튼 위에 메뉴가 겹칩니다.'
      )
      // The native invoker must dismiss on a second click, including when
      // an auto popover has light-dismiss handling on pointerdown.
      await button(label).click()
      await page.locator('.pl-pop:popover-open').waitFor({ state: 'detached' })
      await page.waitForFunction(
        (name) =>
          Array.from(document.querySelectorAll('button')).some(
            (b) => b.getAttribute('aria-label') === name && b.getAttribute('aria-expanded') === 'false'
          ),
        label
      )
      await button(label).press('Enter')
      await page.locator('.pl-pop:popover-open').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.pl-pop:popover-open').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.d-global').count(), 1)
    }
    await page.keyboard.press('c')
    await page.getByLabel('제목', { exact: true }).fill('좁은 화면')
    assert.ok(
      await button('이슈 생성').evaluate((el) => {
        const b = el.getBoundingClientRect(),
          dialog = el.closest('dialog').getBoundingClientRect()
        return (
          b.bottom <= dialog.bottom &&
          b.top >= dialog.top &&
          el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
        )
      }),
      width + 'px에서 이슈 생성 버튼이 가려집니다.'
    )
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    if (width === 641) {
      const r = await button('DOC-5 더 보기').boundingBox()
      await page.mouse.dblclick(r.x + r.width / 2, r.y + r.height / 2, { delay: 80 })
      await page.locator('.pl-pop:popover-open').waitFor({ state: 'detached' })
      assert.deepEqual(await api(root + '/trash'), [])
      assert.equal(await button('DOC-5 더 보기').count(), 1)
    }
  }
})

test('원문 조회만 끊겨도 상세를 닫지 않고 재시도할 수 있다', async (t) => {
  const { page, title, api, button, ws, id } = await desktop(t)
  const channel = await api(ws + '/channels', { name: '기획', projectId: id })
  const path = ws + '/channels/' + channel.id + '/messages'
  const msg = await api(path, { contentMd: '일정 검토' })
  const item = await api(path + '/' + msg.id + '/promote', {})
  const endpoint = '**' + ws + '/issues/' + item.id + '/source'
  await page.route(endpoint, (r) => r.abort())
  await title('이슈').click()
  await page.locator('.aw-open').click()
  const pane = page.getByRole('complementary', { name: '이슈 상세' })
  await pane.getByText('연결된 대화를 확인하지 못했습니다.').waitFor()
  await page.unroute(endpoint)
  await button('다시 시도').click()
  await pane.getByRole('button', { name: /기획.*원문 보기/ }).click()
  await page.locator('.aw-thread').getByText(msg.contentMd, { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('thread'), msg.id)
})

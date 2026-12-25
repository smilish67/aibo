// npm run build -w @aibo/desktop && node --import tsx --test tests/acceptance/work/plane.test.mjs
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { request, chromium } from 'playwright'
import { expect } from 'playwright/test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { colleague, desktop } from '../desktop/fixture.mjs'
import { openProduct } from '../../e2e/fixture.ts'

const screenshot = async (page, name) => {
  if (process.env.PLANE_SHOTS)
    await page.screenshot({ path: process.env.PLANE_SHOTS + '/' + name + '.png' })
}
async function setup(t, { alone = false } = {}) {
  const host = await desktop(t)
  const { page, root, ws, api } = host
  if (!alone) await colleague(host)
  const open = async () => {
    await page.getByTitle('이슈', { exact: true }).click()
    await page.locator('.plane .pl-top').waitFor()
  }
  const button = (name) => page.locator('.plane').getByRole('button', { name, exact: true })
  const field = (name) =>
    page.locator('.plane').getByLabel(name, { exact: true }).filter({ visible: true })
  const press = (key) => page.keyboard.press(key)
  const patch = async (id, action) => host.response(ws + '/issues/' + id, action, 'PATCH')
  const create = async (title, fields = {}) => api(root + '/issues', { title, ...fields })
  const show = async (layout) => button(layout + ' 보기').click()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  const rows = page.locator('.aw-open')
  return { ...host, button, field, press, patch, create, show, open, detail, rows }
}
test('Plane · keyboard creation, draft recovery, autosave, peek focus, subscription, comments, files', async (t) => {
  const { page, open, button, press, field, detail, api, root, rows, patch, ws, response } =
    await setup(t)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await open()
  await page.getByText('표시할 이슈가 없어요.').waitFor()
  assert.equal(await page.locator('.plane dialog[open]').count(), 0)
  assert.equal(await page.getByRole('button', { name: /산출물 만들기|새 세션|규칙 만들기/ }).count(), 0)
  await screenshot(page, 'empty-1920')
  await press('n')
  await press('Escape')
  await press('i')
  assert.equal(await page.locator('.plane dialog[open]').count(), 0)
  await press('n')
  await press('i')
  const title = field('제목')
  await title.fill(' ')
  await button('이슈 생성').click()
  await page.getByText('제목을 입력하세요.').waitFor()
  await title.fill('a'.repeat(256))
  await page.getByText('제목은 255자까지 입력할 수 있어요.').waitFor()
  await title.fill('문장 단위 자막 검토')
  await press('Control+k')
  await field('통합 검색').waitFor()
  await press('Control+k')
  await title.waitFor()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith('.drafts')) {
        Storage.prototype.setItem = original
        throw new DOMException('storage full', 'QuotaExceededError')
      }
      return original.call(this, key, value)
    }
  })
  await press('Escape')
  await page
    .getByRole('dialog')
    .getByText(/초안을 저장할 수 없어요/)
    .waitFor()
  assert.equal(await title.inputValue(), '문장 단위 자막 검토')
  await press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await button('초안 열기').click()
  await button('문장 단위 자막 검토').click()
  assert.equal(await title.inputValue(), '문장 단위 자막 검토')
  await field('설명').fill('첫 장면 **강조** 부분을 확인합니다.')
  await screenshot(page, 'create-1920')
  const row = await (await response(root + '/issues', () => button('이슈 생성').click())).json()
  await detail.getByRole('heading', { name: row.title }).waitFor()
  // Keep clipboard operations inside the disposable page, away from the host clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copiedIssue = value
        }
      }
    })
  })
  const toast = page.locator('.pl-toast')
  await toast.getByTitle('식별번호 복사').click()
  assert.equal(await page.evaluate(() => window.copiedIssue), row.issueKey)
  await button('새 이슈 링크 복사').click()
  const link = new URL(await page.evaluate(() => window.copiedIssue))
  assert.equal(link.origin, new URL(page.url()).origin)
  assert.equal(link.searchParams.get('issue'), row.id)
  assert.equal(link.searchParams.get('workspace'), ws.split('/').at(-1))
  assert.equal(await toast.locator('a').getAttribute('href'), link.href)
  assert.equal(await toast.locator('a').getAttribute('target'), '_blank')
  await button('알림 닫기').click()
  await button('상세 닫기').click()
  await rows.waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(await page.locator('.pl-list .pl-group').count(), 1)
  await screenshot(page, 'single-1920')
  await rows.click()
  await screenshot(page, 'peek-1920')
  await press('Escape')
  await detail.waitFor({ state: 'detached' })
  assert(await rows.evaluate((el) => el === document.activeElement))
  await rows.click()
  await press('p')
  await button('긴급').click()
  await detail.locator('[data-priority="urgent"]').waitFor()
  await press('i')
  await detail.getByText('검수자', { exact: true }).waitFor()
  await press('s')
  await button('진행 중').click()
  await detail.getByRole('button', { name: 'DOC-1 완료 상태로 전환' }).waitFor()
  await press('a')
  await button('검수자').waitFor()
  await press('Escape')
  await button('구독').click()
  await button('구독 해제').click()
  await button('구독').waitFor()
  await detail.getByRole('heading').click()
  await patch(row.id, () => field('이슈 제목').fill('대화 자막 검토'))
  await field('이슈 제목').press('Escape')
  await detail.getByRole('heading', { name: '대화 자막 검토' }).waitFor()
  await detail.getByTitle('설명 편집').click()
  const body = field('이슈 설명')
  await body.evaluate((el) => el.setSelectionRange(0, 4))
  const edited = await (await patch(row.id, () => press('Control+i'))).json()
  assert.equal(edited.descriptionMd, '_첫 장면_ **강조** 부분을 확인합니다.')
  await body.press('Control+Enter')
  await detail.locator('em').getByText('첫 장면').waitFor()
  await button('변경 기록').click()
  assert.equal(await field('댓글').count(), 0)
  await button('댓글').click()
  await button('오래된 순').click()
  await field('댓글').fill('수정본 준비')
  await button('상세 닫기').click()
  await rows.click()
  assert.equal(await field('댓글').inputValue(), '수정본 준비')
  await field('댓글').focus()
  await press('Control+Enter')
  await detail.getByText('수정본 준비').waitFor()
  await button('전체').click()
  await button('연결 추가').click()
  await field('외부 링크').fill('https://example.invalid/reference')
  await button('추가').click()
  await detail.getByRole('link', { name: 'https://example.invalid/reference' }).waitFor()
  await field('파일 첨부').setInputFiles({
    name: '검토.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('확인')
  })
  const file = detail.getByRole('link', { name: '검토.txt' })
  await file.waitFor()
  const result = await page.request.get(new URL(await file.getAttribute('href'), page.url()).href)
  assert.equal(await result.text(), '확인')
  const [download] = await Promise.all([page.waitForEvent('download'), file.click()])
  assert.equal(download.suggestedFilename(), '검토.txt')
  assert.deepEqual(readFileSync(await download.path()), Buffer.from('확인'))
  await download.delete()
  for (const [name, mode] of [
    ['중앙 창', 'modal'],
    ['전체 화면', 'full-screen'],
    ['측면', 'side-peek']
  ]) {
    await button('미리보기 방식').click()
    await button(name).click()
    assert.equal(await detail.getAttribute('data-mode'), mode)
  }
  await button('상세 페이지 열기').click()
  assert.equal(await detail.getAttribute('data-mode'), 'page')
  await screenshot(page, 'detail-1920')
  await button('상세 닫기').click()
  await button('DOC-1 더 보기').click()
  await button('사본 만들기').click()
  assert.equal(await title.inputValue(), '사본 · 대화 자막 검토')
  await button('취소').click()
  assert.equal((await api(root + '/issues')).length, 1)
  const url = ws + '/issues/' + row.id
  await page.route('**' + url, (route) => route.abort(), { times: 1 })
  await rows.click()
  await button('다시 시도').click()
  await detail.getByText('강조').waitFor()
  await button('상세 닫기').click()
  await press('Escape')
  await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
})

test('Plane · group quick add, hierarchy persistence, views, two-axis board drag and sheet', async (t) => {
  const { page, api, open, button, field, press, show, patch, root, create, rows } = await setup(t)
  const states = await api(root + '/states')
  const { user } = await api('/api/auth/me')
  const label = await api(root + '/labels', { name: '접근성', color: '#7dcba9' })
  const row = await create('첫 화면 안내 문구 정리', {
    priority: 'urgent',
    assigneeIds: [user.id],
    labelIds: [label.id]
  })
  const child = await create('대체 텍스트 보완', {
    parentId: row.id,
    priority: 'high',
    stateId: states[1].id
  })
  await create('화면 낭독 순서 확인', {
    stateId: states[2].id,
    priority: 'medium',
    assigneeIds: [user.id],
    labelIds: [label.id]
  })
  await create('키보드로 검색 열기', { stateId: states[3].id, priority: 'low' })
  await create('화면 폭에 따른 줄바꿈 검토 '.repeat(13), { stateId: states[2].id })
  await page.setViewportSize({ width: 1366, height: 820 })
  await open()
  await button('DOC-1 하위 이슈').click()
  assert.equal(await rows.filter({ hasText: child.title }).count(), 2)
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await page.locator('.aw-open').filter({ hasText: child.title }).nth(1).waitFor()
  const quick = page.locator('[data-group=unstarted]').getByRole('button', { name: '빠른 추가' })
  await quick.click()
  await press('Enter')
  await page.getByText('제목을 입력하세요.').waitFor()
  await press('Escape')
  assert.equal(await field('빠른 제목').count(), 0)
  await quick.click()
  await field('빠른 제목').fill('명도 대비 조정')
  await press('Enter')
  await rows.filter({ hasText: '명도 대비 조정' }).waitFor()
  await press('Escape')
  await button('알림 닫기').click()
  await screenshot(page, 'list-1366')
  await button('모든 프로젝트').click()
  await field('상태 필터').selectOption('started')
  await button('필터').click()
  await field('우선순위 필터').selectOption('medium')
  await press('Escape')
  await button('조건 접기').click()
  await button('조건 펼치기').click()
  assert.equal(await rows.count(), 1)
  await button('우선순위 조건 삭제').click()
  assert.equal(await rows.count(), 2)
  await button('초기화').click()
  await show('칸반')
  await button('표시 설정').click()
  await field('보조 그룹').selectOption('priority')
  assert.equal(await field('그룹 기준').locator('option[value=priority]').count(), 0)
  await field('정렬 기준').selectOption('dueDate')
  await field('정렬 기준').selectOption('createdAt')
  assert.equal(await field('정렬 방향').inputValue(), 'desc')
  await field('정렬 기준').selectOption('sortOrder')
  assert.equal(await field('정렬 방향').count(), 0)
  await press('Escape')
  const card = page.locator('[data-group=backlog][data-lane=urgent] [data-issue="' + row.id + '"]')
  const destination = page.locator('[data-group=unstarted][data-lane=high]')
  const moved = await (await patch(row.id, () => card.dragTo(destination))).json()
  assert.equal(moved.priority, 'high')
  assert.equal(moved.stateId, states[1].id)
  await destination.getByText(row.title).waitFor()
  await button('표시 설정').click()
  await field('보조 그룹').selectOption('')
  await page.getByRole('switch', { name: '빈 그룹 표시' }).click()
  await button('생성일').click()
  await button('시작일').click()
  await press('Escape')
  await button('예정 그룹').click()
  await button('예정 그룹').click()
  await screenshot(page, 'kanban-1366')
  await button('저장된 보기').click()
  await button('새 보기로 저장').click()
  await field('보기 이름').fill('일정 보드')
  await button('보기 저장').click()
  await page.locator('.pl-toolbar').getByText('일정 보드').waitFor()
  await show('표')
  const cell = page.locator('.pl-sheet tbody tr').first().locator('td').first()
  await cell.focus()
  await press('ArrowRight')
  await press('ArrowDown')
  assert.equal(await page.locator('td:focus').evaluate((td) => td.cellIndex), 1)
  await press('ArrowLeft')
  await press('Enter')
  await page.locator('.pl-detail').waitFor()
  await press('Escape')
  await screenshot(page, 'sheet-1366')
  await button('저장된 보기').click()
  await page.locator('.pl-pop:popover-open').getByText('일정 보드').click()
  await page.locator('.aw-kanban').waitFor()
  assert.equal((await api(root + '/issues')).length, 6)
})

test('Plane · calendar validates drop; Gantt moves and resizes both ends', async (t) => {
  const { page, api, open, show, create, ws, patch, button } = await setup(t)
  const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()))
  const date = (d) =>
    new Date(Date.parse(today.slice(0, 8) + '12') + d * 86400000).toISOString().slice(0, 10)
  const row = await create('대화 기록 내보내기', { startDate: date(0), dueDate: date(2) })
  await open()
  await show('달력')
  const tile = (n) => page.locator('[data-day="' + date(n) + '"]')
  const card = page.locator('.pl-event')
  await card.dragTo(tile(-1))
  await page
    .getByRole('alert')
    .getByText(/시작일보다 빠를 수 없어요/)
    .waitFor()
  assert.equal((await api(ws + '/issues/' + row.id)).dueDate, date(2))
  await page.getByRole('alert').getByRole('button').click()
  await patch(row.id, () => card.dragTo(tile(4)))
  await tile(4).getByText(row.title).waitFor()
  await screenshot(page, 'calendar-1620')
  await show('간트')
  await button(row.issueKey + ' 일정으로 이동').click()
  async function shift(name, n) {
    const bar = button(row.issueKey + ' ' + name)
    const pos = await bar.boundingBox()
    const x = pos.x + pos.width / 2,
      y = pos.y + pos.height / 2
    const result = await patch(row.id, async () => {
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 38 * n, y, { steps: 6 })
      await page.mouse.up()
    })
    return result.json()
  }
  assert.equal((await shift('일정 이동', 2)).startDate, date(2))
  assert.equal((await shift('시작일 조정', -1)).startDate, date(1))
  assert.equal((await shift('마감일 조정', 2)).dueDate, date(8))
  await screenshot(page, 'gantt-1620')
})

test('Plane · project identifiers, feature switches and intake review', async (t) => {
  const { page, button, api, open, root, field, press, create } = await setup(t)
  await create('기존 일정')
  await api(root.split('/projects/')[0] + '/projects', { name: '다른 일정', keyPrefix: 'OTHER' })
  await open()
  await button('프로젝트 선택').click()
  await button('프로젝트 만들기').click()
  await field('프로젝트 이름').fill('Capture tasks')
  assert.equal(await field('식별자').inputValue(), 'CAPTURETAS')
  await field('식별자').fill('d.o-c')
  await field('프로젝트 이름').fill('이벤트 점검')
  assert.equal(await field('식별자').inputValue(), 'DOC')
  assert(await button('프로젝트 생성').isDisabled())
  await press('Escape')
  await button('프로젝트 설정').click()
  await button('일반 설정').click()
  await field('식별자').fill('o.t-her')
  assert.equal(await field('식별자').inputValue(), 'OTHER')
  assert(await button('변경사항 저장').isDisabled())
  await page.getByText('이미 사용 중인 식별자예요.').waitFor()
  await press('Escape')
  await button('프로젝트 접수').click()
  await button('기능 설정').click()
  await page.getByRole('switch', { name: '접수' }).click()
  await page.getByRole('switch', { name: '모듈' }).click()
  await button('설정 저장').click()
  for (const title of ['기존 일정과 동일', '검토 제외', '첫 일정']) {
    await button('새 접수').click()
    await field('제목').fill(title)
    await field('설명').fill('다음 일정 검토')
    await button('접수 등록').click()
    await page.locator('.pl-intake-screen h3').getByText(title).waitFor()
  }
  await press('ArrowUp')
  await page.locator('.pl-intake-screen h3').getByText('기존 일정과 동일').waitFor()
  await press('ArrowDown')
  await button('보류').click()
  await button('날짜 적용').click()
  await button('실행 취소').click()
  await page.locator('.pl-intake-screen h3').getByText('첫 일정').waitFor()
  await screenshot(page, 'intake-1620')
  await button('수락').click()
  assert.equal(await field('제목').inputValue(), '첫 일정')
  await button('수락 및 생성').click()
  await page.locator('.pl-intake-screen h3').getByText('검토 제외').waitFor()
  await button('거절').click()
  await button('거절 확인').click()
  await page.locator('.pl-intake-screen h3').getByText('기존 일정과 동일').waitFor()
  await button('중복 지정').click()
  await field('원본 검색').fill('기존')
  await page.locator('.aw-hit').getByText(/DOC-1/).click()
  await page.getByText('접수 건이 없어요.').waitFor()
  await button('종료').click()
  assert.equal(await page.locator('.pl-ticket').count(), 3)
  assert.equal((await api(root + '/issues')).length, 2)
  await button('접수 닫기').click()
  await button('모든 프로젝트').click()
  await button('표시 설정').click()
  await field('그룹 기준').waitFor()
  assert.equal(await field('그룹 기준').locator('option[value=module]').count(), 0)
})

test('Plane · multi-assignee drop, read-only grouping, instant trash and archive undo', async (t) => {
  const { page, open, button, field, api, create, show, ws, press, patch, root } = await setup(t)
  const users = [(await api('/api/auth/me')).user.id]
  const origin = new URL(page.url()).origin
  for (const name of ['기획자', '편집자']) {
    const session = await request.newContext({ baseURL: origin })
    try {
      const res = await session.post('/api/auth/register', {
        data: { email: randomUUID() + '@example.invalid', password: randomUUID(), name },
        headers: { origin }
      })
      assert.equal(res.status(), 200)
      const { user } = await res.json()
      await api(ws + '/invites', { userId: user.id })
      users.push(user.id)
    } finally {
      await session.dispose()
    }
  }
  const row = await create('두 명에게 배정한 기록', { assigneeIds: users.slice(0, 2) })
  await open()
  await show('칸반')
  const group = async (value) => {
    await button('표시 설정').click()
    await field('그룹 기준').selectOption(value)
    await press('Escape')
  }
  await group('assignee')
  const card = (id) => page.locator('[data-group="' + id + '"] [data-issue="' + row.id + '"]')
  await screenshot(page, 'assignment-1620')
  const result = await (
    await patch(row.id, () =>
      card(users[0])
        .locator('.aw-open')
        .dragTo(page.locator('[data-group="' + users[2] + '"]'))
    )
  ).json()
  assert.deepEqual(result.assigneeIds, users.slice(1))
  await card(users[2]).waitFor()
  assert.equal(await card(users[0]).count(), 0)
  await group('reporter')
  assert.equal(await card(users[0]).getAttribute('draggable'), 'false')
  await group('state')
  const originBox = await card('backlog').boundingBox()
  await page.mouse.move(originBox.x + 20, originBox.y + 20)
  await page.mouse.down()
  await page.mouse.move(originBox.x + 33, originBox.y + 35, { steps: 8 })
  const trash = page.locator('.pl-delete')
  await trash.waitFor()
  const target = await trash.boundingBox()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 })
  await page.mouse.up()
  await card('backlog').waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal((await api(root + '/trash')).length, 1)
  await button('실행 취소').click()
  await card('backlog').waitFor()
  assert.equal((await api(root + '/issues')).length, 1)
  await button('DOC-1 더 보기').click()
  await button('보관').click()
  await button('실행 취소').click()
  await card('backlog').waitFor()
  assert.equal((await api(ws + '/issues/' + row.id)).archivedAt, null)
})

test('Plane · continuous creation, boundary titles and sub-issue expansion cap', async (t) => {
  const { open, create, button, press, field, rows, page, api, root, response, detail } = await setup(t)
  let parent = await create('문서 목록')
  for (let level = 1; level <= 4; level++)
    parent = await create('하위 ' + level, { parentId: parent.id })
  await open()
  for (let i = 1; i <= 4; i++)
    await button('DOC-' + i + ' 하위 이슈')
      .last()
      .click()
  await detail.getByRole('heading', { name: '하위 3' }).waitFor()
  await button('상세 닫기').click()
  assert.equal(await rows.filter({ hasText: '하위 4' }).count(), 1)
  await press('c')
  await field('제목').fill('A'.repeat(255))
  await field('연속 작성').check()
  // Where the person was writing they can go on writing, also when it could not be saved.
  await page.route('**' + root + '/issues', (route) => route.abort(), { times: 1 })
  await field('제목').press('Control+Enter')
  await page.getByRole('dialog').getByRole('alert').waitFor()
  await expect(field('제목')).toBeFocused()
  await response(root + '/issues', () => button('이슈 생성').click())
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('name') === 'title' && document.activeElement.value === ''
  )
  await field('제목').fill('이어 쓰는 항목')
  await field('연속 작성').uncheck()
  await button('이슈 생성').click()
  await detail.getByRole('heading', { name: '이어 쓰는 항목' }).waitFor()
  assert.equal((await api(root + '/issues')).length, 7)
})

test('Plane · authenticated peer sees shared view lock, guest has no edits, revocation closes access', async (t) => {
  const { open, create, api, button, field, page, ws, root } = await setup(t)
  const row = await create('공유할 보기', { descriptionMd: '- [ ] 공유 전에 확인' })
  await api(
    root + '/issue-settings',
    { timezone: 'Asia/Seoul', views: 1, cycles: 1, modules: 1, intake: 1 },
    'PUT'
  )
  await api(root + '/issue-intake', { title: '공유 검토' })
  await open()
  await button('모든 프로젝트').click()
  await button('저장된 보기').click()
  await button('새 보기로 저장').click()
  await field('보기 이름').fill('잠긴 일정')
  await field('보기 잠금').check()
  await button('보기 저장').click()
  await page.locator('.pl-toolbar').getByText('잠긴 일정').waitFor()
  assert.equal(await button('표시 설정').count(), 0)
  const origin = new URL(page.url()).origin
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  for (const role of ['member', 'guest']) {
    const peer = await browser.newPage({
      viewport: { width: 1366, height: 820 },
      serviceWorkers: 'block',
      locale: 'ko-KR'
    })
    peer.setDefaultTimeout(8000)
    await peer.route(
      (u) => u.origin !== origin,
      (route) => route.abort()
    )
    await peer.routeWebSocket(
      (u) => u.origin !== origin.replace('http:', 'ws:'),
      (socket) => socket.close()
    )
    const registration = await peer.request.post(origin + '/api/auth/register', {
      headers: { origin },
      data: { email: randomUUID() + '@example.invalid', name: '문서 검토자', password: randomUUID() }
    })
    const { user } = await registration.json()
    await api(ws + '/invites', { userId: user.id, role })
    await peer.goto(origin)
    await peer.locator('.d-network.online').waitFor()
    if (role === 'guest')
      for (const place of ['오늘', '아르카디아']) {
        await peer.getByTitle(place, { exact: true }).click()
        await peer
          .locator('.d-global[aria-label="' + place + '"]')
          .getByText('워크스페이스 멤버만 확인할 수 있어요.')
          .waitFor()
      }
    await peer.getByTitle('이슈', { exact: true }).click()
    const action = (name) => peer.locator('.plane').getByRole('button', { name, exact: true })
    await action('모든 프로젝트').click()
    await action('저장된 보기').click()
    await peer.locator('.pl-pop:popover-open').getByText('잠긴 일정').click()
    await peer
      .locator('.pl-toolbar>button[aria-expanded=false]')
      .filter({ hasText: '잠긴 일정' })
      .waitFor()
    assert.equal(await action('표시 설정').count(), 0)
    await action('저장된 보기').click()
    await peer.locator('.pl-pop:popover-open').getByText('잠긴 일정').waitFor()
    assert.equal(await action('잠금 해제').count(), 0)
    assert.equal(await action('현재 보기 수정').count(), 0)
    await peer.keyboard.press('Escape')
    if (role === 'member') {
      await action('프로젝트 접수').click()
      for (const name of ['수락', '거절']) {
        await action(name).click()
        const denied = peer
          .getByRole('alert')
          .filter({ hasText: '관리자만 접수 건을 처리할 수 있어요.' })
        await denied.waitFor()
        await denied.getByRole('button').click()
      }
      assert.equal((await api(root + '/issue-intake'))[0].status, 'pending')
      await action('접수 닫기').click()
      await peer.locator('.aw-open').waitFor()
    }
    if (role === 'guest') {
      assert.equal(await action('새 이슈').count(), 0)
      assert.equal(await action('휴지통').count(), 0)
      await peer.locator('.aw-open').focus()
      await peer.keyboard.press('Delete')
      assert.equal((await api(root + '/trash')).length, 0)
      assert.equal(await peer.locator('.aw-issue').getAttribute('draggable'), 'false')
      assert(await peer.getByLabel(row.issueKey + ' 상태', { exact: true }).isDisabled())
      await peer.locator('.aw-open').click()
      await peer.locator('.pl-detail h3').waitFor()
      assert.equal(await peer.getByLabel('댓글', { exact: true }).count(), 0)
      assert(await peer.getByRole('checkbox', { name: '공유 전에 확인' }).isDisabled())
      assert.equal(await peer.locator('.pl-detail .pl-markdown, [title="설명 편집"]').count(), 0)
    }
    await api(ws + '/members/' + user.id, undefined, 'DELETE')
    await peer.locator('.aw-open').waitFor({ state: 'detached' })
    const result = await peer.request.get(origin + root + '/issues')
    assert.equal(result.status(), 403)
    await peer.close()
  }
})

test('Plane regression · cleared draft, quick expansion and palette handoff survive navigation', async (t) => {
  const { page, open, field, press, button, ws, api, id } = await setup(t)
  const room = await api(ws + '/channels', { name: '초안 검토', projectId: id })
  await api(ws + '/channels/' + room.id + '/messages', { contentMd: 'handoffmarker' })
  await open()
  const form = page.getByRole('dialog', { name: '새 이슈' })
  const drafts = button('초안 열기')
  for (const value of ['', 'x', '   ']) {
    await press('c')
    await field('제목').fill(value)
    if (value === 'x') await press('Backspace')
    await press('Escape')
    await form.waitFor({ state: 'detached', timeout: 1500 })
    assert.equal(await drafts.count(), 0)
  }
  await page.locator('.pl-add').first().click()
  await field('빠른 제목').fill('입력 이어쓰기')
  await button('작성 창으로 전환').click()
  assert.equal(await field('제목').inputValue(), '입력 이어쓰기')
  await press('Escape')
  await form.waitFor({ state: 'detached' })
  await drafts.click()
  await button('입력 이어쓰기').click()
  await field('설명').fill('보존할 본문')
  await press('Control+k')
  await field('통합 검색').fill('handoffmarker')
  await page.locator('.pl-commands .aw-hit').first().waitFor()
  await press('Enter')
  await page.locator('.aw-thread').waitFor()
  await open()
  await drafts.click()
  await button('입력 이어쓰기').click()
  assert.equal(await field('설명').inputValue(), '보존할 본문')
  await press('Escape')
  await drafts.click()
  await button('입력 이어쓰기 초안 삭제').click()
  await drafts.waitFor({ state: 'detached' })
  await button('실행 취소').click()
  await drafts.click()
  await button('입력 이어쓰기').click()
  assert.equal(await field('설명').inputValue(), '보존할 본문')
  await press('Escape')
  await press('c')
  await field('설명').fill('제목 없는 기록')
  await button('취소').click()
  await screenshot(page, 'draft-undo-1620')
  await button('실행 취소').click()
  await drafts.click()
  assert.equal(await button('제목 없음').count(), 0)
  await button('입력 이어쓰기').waitFor()
})

test('Plane · click, Delete and Undo preserve identity, files, history and persisted trash', async (t) => {
  const { page, ws, root, api, open, button, field, rows, press, detail, create } = await setup(t)
  const issue = await create('되살릴 기록')
  const url = ws + '/issues/' + issue.id
  await api(url + '/comments', { bodyMd: '원본 댓글' })
  await open()
  await rows.click()
  await field('파일 첨부').setInputFiles({
    name: '보존.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('남은 파일')
  })
  await detail.getByRole('link', { name: '보존.txt' }).waitFor()
  const before = await api(url)
  const activity = await api(url + '/activity')
  await detail.getByRole('button', { name: issue.issueKey + ' 더 보기' }).click()
  await button('삭제').click()
  await detail.waitFor({ state: 'detached' })
  await rows.waitFor({ state: 'detached' })
  await button('실행 취소').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.deepEqual(await api(ws + '/approvals'), [])
  const first = (await api(root + '/trash'))[0]
  assert.equal(first.targetId, issue.id)
  assert.equal(await page.locator('.d-toast').filter({ hasText: '이슈 휴지통으로 이동' }).count(), 0)
  await page.getByText('표시할 이슈가 없어요.').waitFor()
  assert(
    await button('실행 취소').evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    }),
    'Undo must be immediately clickable'
  )
  await screenshot(page, 'trash-undo-1620')
  await button('실행 취소').click()
  await rows.waitFor()
  assert.deepEqual(await api(url), before)
  await rows.focus()
  await press('Delete')
  await rows.waitFor({ state: 'detached' })
  await button('실행 취소').waitFor()
  const second = (await api(root + '/trash'))[0]
  assert.notEqual(second.id, first.id)
  await api(root + '/trash/' + first.id + '/restore', {}, 'POST', 404)
  await press('Control+z')
  await rows.waitFor()
  await rows.focus()
  await press('Delete')
  await button('실행 취소').waitFor()
  await rows.waitFor({ state: 'detached' })
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await button('휴지통').click()
  const trash = page.getByRole('dialog', { name: '휴지통' })
  await trash.getByText(issue.issueKey + ' · ' + issue.title).waitFor()
  await field('휴지통 검색').fill('다른 항목')
  await trash.getByText('일치하는 항목이 없어요.').waitFor()
  await field('휴지통 검색').fill(issue.issueKey)
  await screenshot(page, 'project-trash-1620')
  await trash.getByRole('button', { name: '복원' }).click()
  await trash.getByText('일치하는 항목이 없어요.').waitFor()
  await press('Escape')
  await rows.click()
  await detail.getByText('원본 댓글').waitFor()
  const link = detail.getByRole('link', { name: '보존.txt' })
  await link.waitFor()
  assert.equal(
    await (await page.request.get(new URL(await link.getAttribute('href'), page.url()).href)).text(),
    '남은 파일'
  )
  assert.deepEqual(await api(url), before)
  assert.deepEqual(await api(url + '/activity'), activity)
  assert.deepEqual(await api(root + '/trash'), [])
  assert.deepEqual(await api(ws + '/approvals'), [])
})

test('Plane · catalog deletion stays in context, Undo and conflict-safe restore', async (t) => {
  const { page, ws, root, api, open, button, field, press, create } = await setup(t)
  const label = await api(root + '/labels', { name: '원본 라벨', color: '#123abc' })
  const cycle = await api(root + '/cycles', { name: '첫 일정' })
  const mod = await api(root + '/modules', { name: '모듈 원본' })
  const issue = await create('분류 확인', { labelIds: [label.id], cycleId: cycle.id, moduleId: mod.id })
  const url = ws + '/issues/' + issue.id
  await open()
  await button('프로젝트 설정').click()
  await button('사이클, 모듈, 라벨 관리').click()
  const dialog = page.getByRole('dialog')
  const action = (name) => dialog.getByRole('button', { name, exact: true })
  for (const [kind, target, key] of [
    ['사이클', cycle, 'cycleId'],
    ['모듈', mod, 'moduleId'],
    ['라벨', label, 'labelIds']
  ]) {
    await action(kind).click()
    await field('관리 항목').selectOption(target.id)
    await action('삭제').click()
    await action('실행 취소').waitFor()
    assert.equal(await dialog.count(), 1)
    assert.deepEqual((await api(url))[key], key === 'labelIds' ? [] : null)
    assert.deepEqual(await api(ws + '/approvals'), [])
    await action('실행 취소').click()
    await dialog.getByText('복원했어요.').waitFor()
    assert.deepEqual((await api(url))[key], key === 'labelIds' ? [target.id] : target.id)
  }
  await field('관리 항목').selectOption(label.id)
  await action('삭제').click()
  await action('실행 취소').waitFor()
  const alternate = await api(root + '/labels', { name: label.name, color: '#ef914b' })
  await action('실행 취소').click()
  await dialog.getByText(/같은 이름의 항목이 있어요/).waitFor()
  assert.deepEqual(
    (await api(root + '/labels')).map((x) => x.id),
    [alternate.id]
  )
  await press('Escape')
  await api(root + '/labels/' + alternate.id, { name: '새 라벨' }, 'PATCH')
  await api(url, { labelIds: [alternate.id] }, 'PATCH')
  await button('휴지통').click()
  await action('복원').click()
  await dialog.getByText(/변경된 연결 1건/).waitFor()
  assert.deepEqual((await api(url)).labelIds, [alternate.id])
  assert.equal((await api(root + '/labels')).length, 2)
  assert.deepEqual(await api(root + '/trash'), [])
})

test('Plane regression · sheet restores keyboard focus to cell after Space and Enter', async (t) => {
  const { page, open, show, press, create, detail } = await setup(t)
  await create('첫째')
  await create('둘째')
  await open()
  await show('표')
  for (let i = 0; i < 22 && !(await page.locator('th:focus').count()); i++) await press('Tab')
  await page.locator('th:focus').waitFor()
  await press('ArrowDown')
  const cells = page.locator('.pl-sheet tbody tr td:first-child')
  for (const key of ['Space', 'Enter']) {
    await press(key)
    await detail.waitFor()
    await press('Escape')
    await detail.waitFor({ state: 'detached' })
    await page.locator('td:focus').waitFor({ timeout: 1500 })
    assert(await cells.first().evaluate((el) => document.activeElement === el))
    await press('ArrowDown')
    assert(await cells.last().evaluate((el) => document.activeElement === el))
    await press('ArrowUp')
  }
})

test('Plane regression · board reference blocks concurrent insertion and recovers after failure', async (t) => {
  const { page, open, create, rows, button, root, api } = await setup(t)
  await create('보드 참조')
  await open()
  await rows.click()
  const pin = button('보드에 참조 추가')
  let count = 0
  const wait = Promise.withResolvers()
  await page.route('**' + root + '/board', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    count++
    if (count === 1) {
      await wait.promise
      return route.fulfill({ status: 503, json: { code: 'unavailable' } })
    }
    await route.continue()
  })
  const started = page.waitForRequest((r) => r.url().endsWith(root + '/board') && r.method() === 'POST')
  await pin.click()
  await started
  try {
    assert(await pin.isDisabled())
    await pin.evaluate((el) => el.click())
  } finally {
    wait.resolve()
  }
  await page.locator('.plane [role=alert]').waitFor()
  await pin.click()
  await page.locator('[data-kind=live_ref]:visible').waitFor()
  assert.equal(count, 2)
  assert.equal((await api(root + '/board')).length, 1)
})

test('Plane regression · preserve a changed issue as an edit across scope and refresh', async (t) => {
  const { open, button, field, press, api, root, create, page, patch } = await setup(t)
  const row = await create('이전 제목')
  await open()
  await button(row.issueKey + ' 더 보기').click()
  await button('이슈 수정').click()
  await field('제목').fill('수정한 제목')
  await field('설명').fill('수정한 본문')
  await press('Escape')
  await button('초안 열기').waitFor()
  assert.equal((await api(root + '/issues'))[0].title, '이전 제목')
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await button('모든 프로젝트').click()
  await button('초안 열기').click()
  await button('수정한 제목 · 수정').click()
  assert.equal(await field('설명').inputValue(), '수정한 본문')
  await patch(row.id, () => button('변경사항 저장').click())
  await button('초안 열기').waitFor({ state: 'detached' })
  const rows = await api(root + '/issues')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, row.id)
  assert.equal(rows[0].title, '수정한 제목')
  assert.equal(rows[0].descriptionMd, '수정한 본문')
})

// Browser adapter for the focus callback. Uses the real bundled
// work-ui exports and the same authenticated Core without editing the shell.
async function bridge(page) {
  const built = await build({
    bundle: true,
    write: false,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
      import '@aibo/words/test/page'
      import {createRoot} from 'react-dom/client'
      import {IssuesView} from '@aibo/work-ui'
      import {request} from '@aibo/client'
      const client={request,subscribe:()=>()=>{},send:()=>{}}
      window.planeTest={
        mount:(props)=>{
          const host=document.createElement('main')
          host.className='test-focus'
          document.body.replaceChildren(host)
          Object.assign(host.style,{position:'fixed',inset:0})
          const root=createRoot(host)
          window.planeTest.unmount=()=>root.unmount()
          window.planeTest.changes=[]
          function focus(id){
            window.planeTest.changes.push(id??null)
            const url=new URL(location.href)
            if(id)url.searchParams.set('issue',id)
            else url.searchParams.delete('issue')
            history.replaceState(null,'',url)
          }
          root.render(<IssuesView client={client} {...props} onFocusChange={focus}/>)
        }
      }`
    }
  })
  await page.evaluate(built.outputFiles[0].text)
}
test('Plane QA2 · closed filter Escape, quick input focus exit, storage failures and keyboard navigation', async (t) => {
  const { open, button, field, page, press, create } = await setup(t)
  await create('상태 선택 검사')
  await open()
  await button('목록 보기').click()
  for (let i = 0; i < 22 && !(await page.locator('select[aria-label="상태 필터"]:focus').count()); i++)
    await press('Tab')
  await page.locator('select[aria-label="상태 필터"]:focus').waitFor()
  await press('Escape')
  await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
  await open()
  const quick = async (name) => {
    await page.locator('.pl-add').first().click()
    await field('빠른 제목').fill(name)
  }
  await quick('키보드 이동')
  await press('Shift+Tab')
  await press('Escape')
  await page.getByRole('tab', { name: '보드', exact: true }).waitFor()
  await open()
  await button('초안 열기').click()
  await button('키보드 이동').waitFor()
  await press('Escape')
  await quick('기기 저장 오류')
  await page.evaluate(() => {
    const save = Storage.prototype.setItem
    window.restoreStorage = () => {
      Storage.prototype.setItem = save
    }
    Storage.prototype.setItem = function (...args) {
      if (args[0].endsWith('.drafts')) throw new DOMException('quota', 'QuotaExceededError')
      return save.apply(this, args)
    }
  })
  await page.getByTitle('오늘', { exact: true }).click()
  await page.locator('.plane [role=alert]').waitFor()
  assert.equal(await field('빠른 제목').inputValue(), '기기 저장 오류')
  await page.evaluate(() => window.restoreStorage())
  await page.getByTitle('오늘', { exact: true }).click()
  await open()
  await button('초안 열기').click()
  await button('기기 저장 오류').waitFor()
  await press('Escape')
  await quick('창 전환')
  await page.evaluate(() =>
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError')
      }
    })
  )
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await button('초안 열기').click()
  await button('창 전환').waitFor()
  await press('Escape')
  // A keyboard-activated rail link dispatches click without pointerdown.
  await quick('클릭 없는 키보드 이동')
  await page.getByTitle('오늘', { exact: true }).focus()
  await press('Enter')
  await page.locator('.plane').waitFor({ state: 'detached' })
  await open()
  await button('초안 열기').click()
  await button('클릭 없는 키보드 이동').waitFor()
})

test('Plane QA2 · drain outstanding patches across close and preserve conflicts', async (t) => {
  const { open, page, button, field, create, api, ws, rows, detail } = await setup(t)
  const row = await create('원래 제목')
  const url = ws + '/issues/' + row.id
  await open()
  const gate = Promise.withResolvers()
  const seen = []
  await page.route('**' + url, async (route) => {
    if (route.request().method() === 'PATCH') {
      seen.push(route.request().postDataJSON().title)
      if (seen.length === 1) await gate.promise
    }
    await route.continue()
  })
  await rows.click()
  await page.getByTitle('제목 편집').click()
  const started = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().endsWith(url))
  await field('이슈 제목').fill('중간 제목')
  await started
  const complete = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.request().postDataJSON().title === '마지막 제목'
  )
  try {
    await field('이슈 제목').fill('마지막 제목')
    await button('상세 닫기').click()
    assert.deepEqual(seen, ['중간 제목'])
  } finally {
    gate.resolve()
  }
  assert.equal((await complete).status(), 200)
  assert.equal((await api(url)).title, '마지막 제목')
  assert.deepEqual(seen, ['중간 제목', '마지막 제목'])
  await rows.getByText('마지막 제목').click()
  await detail.getByTitle('설명 편집').click()
  await api(url, { descriptionMd: '동료의 기록' }, 'PATCH')
  const refused = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith(url))
  await field('이슈 설명').fill('내가 작성한 기록')
  await button('상세 닫기').click()
  assert.equal((await refused).status(), 409)
  assert.equal((await api(url)).descriptionMd, '동료의 기록')
  await rows.click()
  await detail.getByText('동료의 기록', { exact: true }).waitFor()
  await detail.getByText('내가 작성한 기록', { exact: true }).waitFor()
  await screenshot(page, 'edit-conflict-1620')
  await button('계속 편집').click()
  assert.equal(await field('이슈 설명').inputValue(), '내가 작성한 기록')
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith(url))
  await button('내 변경 적용').click()
  assert.equal((await saved).status(), 200)
  await detail.locator('.pl-recover').waitFor({ state: 'detached' })
  assert.equal((await api(url)).descriptionMd, '내가 작성한 기록')
})

test('Plane QA2 · initial and unmount stay silent, user focus changes update the URL', async (t) => {
  const { page, api, create, ws, detail, button, rows } = await setup(t)
  const first = await create('링크로 연 이슈')
  const second = await create('목록에서 연 이슈')
  await bridge(page)
  const props = {
    workspaceId: ws.split('/').at(-1),
    userId: (await api('/api/auth/me')).user.id,
    focusId: first.id
  }
  await page.evaluate((p) => window.planeTest.mount(p), props)
  await detail.getByRole('heading', { name: first.title }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.planeTest.changes), [])
  await button('상세 닫기').click()
  await rows.getByText(second.title).click()
  await detail.getByRole('heading', { name: second.title }).waitFor()
  await button('미리보기 방식').click()
  await button('중앙 창').click()
  await button('상세 페이지 열기').click()
  assert.equal(new URL(page.url()).searchParams.get('issue'), second.id)
  await page.evaluate(() => window.planeTest.unmount())
  assert.deepEqual(await page.evaluate(() => window.planeTest.changes), [null, second.id])
  const integrated = ['main', 'global'].some((file) =>
    readFileSync('apps/desktop/src/' + file + '.tsx', 'utf8').includes('onFocusChange')
  )
  if (integrated) {
    await page.goto(new URL('/?workspace=' + props.workspaceId + '&issue=' + first.id, page.url()).href)
    await detail.getByRole('heading', { name: first.title }).waitFor()
    await button('상세 닫기').click()
    assert.equal(new URL(page.url()).searchParams.has('issue'), false)
    await rows.getByText(second.title).click()
    await detail.getByRole('heading', { name: second.title }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('issue'), second.id)
  }
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  if (!integrated) {
    await bridge(page)
    await page.evaluate(
      (p) => window.planeTest.mount({ ...p, focusId: new URL(location.href).searchParams.get('issue') }),
      props
    )
  }
  await detail.getByRole('heading', { name: second.title }).waitFor()
})

test('Plane · failed DELETE keeps the issue visible and prevents concurrent retries', async (t) => {
  const { page, ws, api, open, rows, press, create, root, button } = await setup(t)
  const row = await create('통신 오류 복원')
  const url = ws + '/issues/' + row.id
  let attempts = 0
  const gate = Promise.withResolvers()
  await page.route('**' + url, async (route) => {
    if (route.request().method() === 'DELETE' && ++attempts === 1) {
      await gate.promise
      return route.fulfill({ status: 503, json: { code: 'unavailable' } })
    }
    await route.continue()
  })
  await open()
  await rows.focus()
  const started = page.waitForRequest((r) => r.method() === 'DELETE')
  try {
    await press('Delete')
    await started
    await press('Delete')
  } finally {
    gate.resolve()
  }
  await page.locator('.plane [role=alert]').waitFor()
  assert.equal(attempts, 1)
  await rows.waitFor()
  assert.deepEqual(await api(root + '/trash'), [])
  await rows.focus()
  await press('Delete')
  await button('실행 취소').waitFor()
  assert.equal(attempts, 2)
  assert.deepEqual(await api(ws + '/approvals'), [])
  const removed = (await api(root + '/trash'))[0]
  await api(root + '/trash/' + removed.id + '/restore', {})
  await button('실행 취소').click()
  await page.getByText('이미 이동했거나 접근할 수 없는 항목이에요.').waitFor()
  assert.equal((await api(url)).title, row.title)
})

test('Plane QA2 · forced unmount while normal draft storage and sessionStorage fail', async (t) => {
  const { page, api, ws, button, field, open } = await setup(t)
  await bridge(page)
  const props = { workspaceId: ws.split('/').at(-1), userId: (await api('/api/auth/me')).user.id }
  await page.evaluate((p) => window.planeTest.mount(p), props)
  await page.locator('.pl-add').first().click()
  await field('빠른 제목').fill('경로 교체 전에 작성')
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith('.drafts')) throw new DOMException('quota', 'QuotaExceededError')
      return original.call(this, key, value)
    }
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError')
      }
    })
    window.planeTest.unmount()
  })
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await button('초안 열기').click()
  await button('경로 교체 전에 작성').click()
  assert.equal(await field('제목').inputValue(), '경로 교체 전에 작성')
  await field('제목').fill('다시 이은 초안')
  await button('취소').click()
  await button('초안 열기').click()
  await button('다시 이은 초안').waitFor()
  assert.equal(await button('경로 교체 전에 작성').count(), 0)
})

test('Plane QA2 · a peer update between queued title patches survives reload and draft undo', async (t) => {
  const { page, api, ws, open, button, field, detail, create, rows } = await setup(t)
  const row = await create('작성 전 제목')
  const path = ws + '/issues/' + row.id
  await open()
  await rows.click()
  await detail.getByTitle('제목 편집').click()
  await page.evaluate(() =>
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError')
      }
    })
  )
  const gate = Promise.withResolvers()
  const ready = Promise.withResolvers()
  let count = 0
  await page.route('**' + path, async (route) => {
    const req = route.request()
    if (req.method() === 'PATCH' && ++count === 1) {
      const response = await route.fetch()
      ready.resolve(response.status())
      await gate.promise
      return route.fulfill({ response })
    }
    await route.continue()
  })
  const refused = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.status() === 409)
  try {
    await field('이슈 제목').fill('저장한 중간 제목')
    assert.equal(await Promise.race([ready.promise, page.waitForTimeout(5000)]), 200)
    await field('이슈 제목').fill('마지막 작성 내용')
    await button('상세 닫기').click()
    await api(path, { title: '나중에 저장된 다른 제목' }, 'PATCH')
  } finally {
    gate.resolve()
  }
  await refused
  assert.equal(count, 2)
  assert.equal((await api(path)).title, '나중에 저장된 다른 제목')
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await rows.click()
  await detail.getByRole('heading', { name: '나중에 저장된 다른 제목' }).waitFor()
  await detail.getByText('마지막 작성 내용', { exact: true }).waitFor()
  await button('내 변경 취소').click()
  await detail.locator('.pl-recover').waitFor({ state: 'detached' })
  await button('실행 취소').click()
  await detail.getByText('마지막 작성 내용', { exact: true }).waitFor()
  await button('계속 편집').click()
  assert.equal(await field('이슈 제목').inputValue(), '마지막 작성 내용')
  await page.keyboard.press('Escape')
  await button('내 변경 취소').click()
  assert.equal((await api(path)).title, '나중에 저장된 다른 제목')
})

test('Plane · project picker isolates trash and preserves a deleted archived issue', async (t) => {
  const { page, ws, root, api, open, button, field, press, id, create } = await setup(t)
  const other = await api(ws + '/projects', { name: '출간', keyPrefix: 'PUB' })
  const second = ws + '/projects/' + other.id
  const current = await create('기록실 한 건')
  const previous = await api(second + '/issues', { title: '출간 한 건' })
  const hidden = await api(ws + '/issues/' + previous.id, { archived: true }, 'PATCH')
  await api(ws + '/issues/' + previous.id, undefined, 'DELETE')
  await open()
  await button(current.issueKey + ' 더 보기').click()
  await button('삭제').click()
  await button('실행 취소').waitFor()
  await button('휴지통').click()
  const trash = page.getByRole('dialog', { name: '휴지통' })
  const select = field('휴지통 프로젝트')
  assert.equal(await select.inputValue(), id)
  await trash.getByText(/DOC-1 · 기록실 한 건/).waitFor()
  assert.equal(await trash.getByText(/출간 한 건/).count(), 0)
  await select.selectOption(other.id)
  await trash.getByText(/PUB-1 · 출간 한 건/).waitFor()
  assert.equal(await trash.getByText(/기록실 한 건/).count(), 0)
  const restore = trash.getByRole('button', { name: '복원', exact: true })
  await restore.focus()
  await press('Enter')
  await trash.getByText('휴지통이 비어 있어요.').waitFor()
  assert.equal((await api(root + '/trash')).length, 1)
  assert.equal((await api(second + '/issues'))[0].archivedAt, hidden.archivedAt)
  await select.selectOption(id)
  await restore.click()
  await trash.getByText('휴지통이 비어 있어요.').waitFor()
  await press('Escape')
  await page.locator('.aw-open').getByText(current.title).waitFor()
  assert.equal(await page.locator('.aw-open').count(), 1)
})

test('Plane Markdown · author, read back and check a task without activating links or embeds', async (t) => {
  const { page, open, button, press, field, root, response, patch, api, ws, detail, rows } =
    await setup(t)
  await page.setViewportSize({ width: 1366, height: 820 })
  await open()
  await press('c')
  await field('제목').fill('기록 정리')
  const body = field('설명')
  const select = async (el, start, end) =>
    el.evaluate((node, range) => node.setSelectionRange(...range, 'backward'), [start, end])
  const selected = (el) =>
    el.evaluate((node) => [
      node.value.slice(node.selectionStart, node.selectionEnd),
      node.selectionDirection,
      node === document.activeElement
    ])
  await body.fill('일정\n원고\n별도')
  await select(body, 0, 6)
  await button('번호 매기기 목록').click()
  assert.equal(await body.inputValue(), '1. 일정\n2. 원고\n별도')
  await button('번호 매기기 목록').click()
  assert.equal(await body.inputValue(), '일정\n원고\n별도')
  assert.deepEqual(await selected(body), ['일정\n원고\n', 'backward', true])
  await select(body, 0, 2)
  await button('굵게').click()
  assert.deepEqual(await selected(body), ['일정', 'backward', true])
  await press('Control+b')
  assert.equal(await body.inputValue(), '일정\n원고\n별도')
  await body.fill('9. 첫 번째')
  await body.press('Enter')
  assert.equal(await body.inputValue(), '9. 첫 번째\n10. ')
  await body.press('Enter')
  assert.equal(await body.inputValue(), '9. 첫 번째\n')
  await body.fill('- [x] 끝')
  await body.press('Enter')
  assert.equal(await body.inputValue(), '- [x] 끝\n- [ ] ')
  await body.press('Enter')
  assert.equal(await body.inputValue(), '- [x] 끝\n')
  const source = [
    '## 다음 일정',
    '',
    '첫 줄',
    '둘째 줄 **굵게 _강조_** ~~삭제~~ `a_b`',
    '',
    '3. 파일',
    '   - [ ] 한글 교정',
    '   - [x] 영문 교정',
    '4. 인쇄',
    '',
    '> **인용**과 [문서](https://example.invalid/doc?a=1&b=2)',
    '',
    '```js',
    '- **그대로**',
    '<script>내용</script>',
    '```',
    '',
    '| 순서 | 설명 |',
    '| ---: | --- |',
    '| 1 | *수정* |',
    '',
    '\\*그대로\\* \\[주소](https://example.invalid) file_name_v2 A &amp; B',
    '',
    '![외부 **사진**](https://example.invalid/pixel.png)',
    '',
    '[위험](javascript:alert(1)) [데이터](data:text/html,bad) [계정](https://u:p@example.invalid/)',
    '[상대](/api/auth/me) [빈 계정](https://@example.invalid/) <https://example.invalid>',
    '',
    '<img src="https://example.invalid/remote" onerror="throw Error()">'
  ].join('\n')
  await body.fill(source)
  const row = await (await response(root + '/issues', () => body.press('Control+Enter'))).json()
  assert.equal(row.descriptionMd, source)
  await button('알림 닫기').click()
  const read = detail.locator('.pl-main .pl-prose')
  async function checkRead(el) {
    await el.getByRole('heading', { level: 2, name: '다음 일정' }).waitFor()
    assert.equal(await el.locator('ol').getAttribute('start'), '3')
    assert.equal(await el.locator('ol > li > ul > li').count(), 2)
    assert.equal(await el.locator('blockquote strong').textContent(), '인용')
    assert.equal(await el.locator('pre code').textContent(), '- **그대로**\n<script>내용</script>')
    assert.equal(await el.getByRole('columnheader').count(), 2)
    assert.equal(await el.locator('td em').textContent(), '수정')
    assert.equal(await el.locator('strong em').textContent(), '강조')
    assert.equal(await el.locator('s').textContent(), '삭제')
    assert.equal(await el.locator('p code').textContent(), 'a_b')
    const text = await el.textContent()
    for (const part of [
      '첫 줄\n둘째 줄',
      '*그대로* [주소](https://example.invalid) file_name_v2 A &amp; B',
      '![외부 **사진**]',
      '[위험](javascript:alert(1))',
      '[데이터](data:text/html,bad)',
      '[계정](https://u:p@example.invalid/)',
      '<img src='
    ])
      assert(text.includes(part), part)
    assert.equal(
      await el.locator('img, script, video, audio, iframe, object, svg, style, embed').count(),
      0
    )
    assert.equal(await el.locator('a').count(), 1)
    const link = el.getByRole('link', { name: '문서' })
    assert.equal(await link.getAttribute('href'), 'https://example.invalid/doc?a=1&b=2')
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(await link.getAttribute('target'), '_blank')
    assert(await el.getByRole('checkbox', { name: '영문 교정' }).isChecked())
  }
  await checkRead(read)
  await screenshot(page, 'markdown-1366')
  const link = read.getByRole('link')
  // Intercept native navigation in the test document. Never open the actual address.
  await link.evaluate((a) => {
    a.addEventListener('click', (e) => {
      if (!e.defaultPrevented) a.dataset.actions = String(Number(a.dataset.actions ?? 0) + 1)
      e.preventDefault()
    })
  })
  await link.click()
  await link.press('Enter')
  assert.equal(await link.getAttribute('data-actions'), '2')
  assert.equal(await field('이슈 설명').count(), 0)
  const task = read.getByRole('checkbox', { name: '한글 교정' })
  assert.equal(await task.isChecked(), false)
  const checked = source.replace('[ ] 한글', '[x] 한글')
  const saved = await (await patch(row.id, () => task.press('Space'))).json()
  assert.equal(saved.descriptionMd, checked)
  assert.equal(await field('이슈 설명').count(), 0)
  await read.locator('input:checked:enabled').first().waitFor()
  await read.locator('h2').click()
  const edit = field('이슈 설명')
  assert.equal(await edit.inputValue(), checked)
  await select(edit, 0, 7)
  const update = await (
    await patch(row.id, () =>
      detail
        .getByRole('group', { name: '이슈 설명 서식' })
        .getByRole('button', { name: '소제목' })
        .click()
    )
  ).json()
  assert.equal(update.descriptionMd, checked.slice(3))
  await edit.press('Escape')
  await button('댓글').click()
  const comment = field('댓글')
  await comment.fill('할 일')
  await comment.press('Control+a')
  await button('할 일 목록').click()
  assert.equal(await comment.inputValue(), '- [ ] 할 일')
  await comment.dispatchEvent('compositionstart')
  await comment.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  await comment.dispatchEvent('keydown', { key: 'b', ctrlKey: true, isComposing: true })
  await comment.dispatchEvent('compositionend')
  assert.equal(await comment.inputValue(), '- [ ] 할 일')
  const path = ws + '/issues/' + row.id + '/comments'
  assert.equal((await api(path)).length, 0)
  await comment.fill('```\n- 원문')
  await comment.press('Enter')
  assert.equal(await comment.inputValue(), '```\n- 원문\n')
  await comment.fill(source)
  await button('변경 기록').click()
  assert.equal(await comment.count(), 0)
  await button('댓글').click()
  assert.equal(await comment.inputValue(), source)
  await response(path, () => comment.press('Control+Enter'))
  const posted = detail.locator('.pl-history article .pl-prose')
  await checkRead(posted)
  assert.equal(await posted.locator('input:enabled').count(), 0)
  assert.equal((await api(path))[0].bodyMd, source)
  const historyOrder = () =>
    detail
      .locator('.pl-history > form, .pl-history > article')
      .evaluateAll((items) => items.map((item) => item.tagName))
  assert.deepEqual(await historyOrder(), ['ARTICLE', 'FORM'])
  await button('오래된 순').click()
  assert.deepEqual(await historyOrder(), ['FORM', 'ARTICLE'])
  await button('상세 닫기').click()
  await api(ws + '/issues/' + row.id, { archived: true }, 'PATCH')
  await button('필터').click()
  await field('보관함 필터').selectOption('only')
  await press('Escape')
  await rows.click()
  await detail.getByText(/보관된 이슈/).waitFor()
  await detail.getByRole('button', { name: '복원', exact: true }).waitFor()
  assert(await task.isDisabled())
  assert(await task.isChecked())
  assert.equal(await detail.locator('.pl-markdown, [title="설명 편집"]').count(), 0)
})

test('Plane Markdown · an issue written, ticked and commented on the phone is the same on the desktop', async (t) => {
  const { page, mobilePage: phone } = await openProduct(t)
  const failures = []
  phone.on('pageerror', (e) => failures.push(e.name))
  const button = (name) => phone.getByRole('button', { name, exact: true })
  const field = (name) => phone.getByLabel(name, { exact: true })
  await button('이슈').tap()
  await button('이슈 만들기').tap()
  const title = '이동 중 메모'
  await phone.getByRole('dialog').getByLabel('이슈 제목').fill(title)
  await button('만들기').tap()
  await button('설명 쓰기').tap()
  const wide = '가'.repeat(75)
  await field('설명').fill(
    [
      '## 검토',
      '',
      '- [ ] 전송 확인',
      '- [x] 초안',
      '',
      '| 파일 | 설명 | 일정 | 작업 | 확인 | 담당자 |',
      '|---|---|---|---|---|---|',
      '| 1 | ' + wide + ' | 오늘 | 전달 | 진행 | 나 |',
      '',
      '~~~',
      '<audio> ' + wide,
      '~~~'
    ].join('\n')
  )
  await button('저장').tap()
  const detail = phone.locator('.page.issue')
  await detail.getByRole('heading', { name: '검토', exact: true }).waitFor()
  // Wide things scroll by themselves. The page never moves sideways.
  const fits = async () => {
    const wide = await detail.evaluate((el) =>
      [el, ...el.querySelectorAll('*')]
        .filter((node) => !node.closest('table, pre code'))
        .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
        .map((node) => node.className || node.tagName)
    )
    assert.deepEqual(wide, [])
  }
  await fits()
  for (const el of [detail.locator('pre'), detail.locator('.d-report-table')])
    assert(await el.evaluate((node) => node.scrollWidth > node.clientWidth))
  await screenshot(phone, 'markdown-mobile-390')
  const task = detail.getByRole('checkbox', { name: '전송 확인' })
  assert(!(await task.isChecked()))
  assert(await detail.getByRole('checkbox', { name: '초안' }).isChecked())
  // The box is ticked at once, however long the way to the PC is.
  let arrived
  await phone.route(/\/issues\/[^/]+$/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    await new Promise((resolve) => setTimeout(resolve, 600))
    arrived = route.request().postDataJSON()
    await route.fallback()
  })
  await task.tap()
  await detail.locator('.d-task input:checked').nth(1).waitFor({ timeout: 400 })
  assert.equal(arrived, undefined)
  await phone.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok())
  assert.match(arrived.descriptionMd, /- \[x\] 전송 확인\n- \[x\] 초안\n/)
  await button('댓글 쓰기').tap()
  await field('댓글').fill('**확인했습니다**')
  await button('남기기').tap()
  await detail.locator('.remarks strong').getByText('확인했습니다').waitFor()
  await phone.setViewportSize({ width: 320, height: 568 })
  await fits()
  await screenshot(phone, 'markdown-comment-320')
  await page.setViewportSize({ width: 1366, height: 820 })
  await page.getByTestId('nav-issues').click()
  await page.locator('.aw-open').filter({ hasText: title }).click()
  await page.locator('.pl-detail table').waitFor()
  assert(await page.locator('.pl-detail').getByRole('checkbox', { name: '전송 확인' }).isChecked())
  await page.locator('.pl-history article .pl-prose strong').getByText('확인했습니다').waitFor()
  assert.equal(await page.getByLabel('댓글', { exact: true }).inputValue(), '')
  assert.deepEqual(failures, [])
})

test('Plane keyboard · formatting and list continuation share native typing history', async (t) => {
  const { page, open, create, rows, press, field, button, detail, patch } = await setup(t)
  await page.setViewportSize({ width: 1366, height: 820 })
  const row = await create('입력 기록', { descriptionMd: '기존 설명' })
  await open()
  await rows.click()
  const comment = field('댓글')
  const type = (text) => page.keyboard.type(text)
  const verifyKey = async (key, value) => {
    await press(key)
    assert.equal(await comment.inputValue(), value, key)
    assert(await comment.evaluate((el) => document.activeElement === el))
  }
  await comment.focus()
  await type('proof')
  await press('Control+a')
  await button('할 일 목록').click()
  assert.equal(await comment.inputValue(), '- [ ] proof')
  await verifyKey('Control+z', 'proof')
  // Native typing can group a word or undo just the last keystroke.
  await press('Control+z')
  assert('proo'.startsWith(await comment.inputValue()))
  await verifyKey('Control+Shift+z', 'proof')
  await verifyKey('Control+y', '- [ ] proof')
  await press('End')
  await verifyKey('Enter', '- [ ] proof\n- [ ] ')
  await type('n')
  await verifyKey('Control+z', '- [ ] proof\n- [ ] ')
  await verifyKey('Control+z', '- [ ] proof')
  await verifyKey('Control+Shift+z', '- [ ] proof\n- [ ] ')
  await verifyKey('Enter', '- [ ] proof\n')
  await verifyKey('Control+z', '- [ ] proof\n- [ ] ')
  await verifyKey('Control+Shift+z', '- [ ] proof\n')
  await press('Control+a')
  await type('draft')
  await press('Control+a')
  await verifyKey('Control+b', '**draft**')
  await verifyKey('Control+z', 'draft')
  await verifyKey('Control+Shift+z', '**draft**')
  await press('Control+a')
  const ime = await page.context().newCDPSession(page)
  await ime.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
  await comment.dispatchEvent('keydown', { key: 'b', ctrlKey: true, isComposing: true })
  await comment.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  await ime.send('Input.insertText', { text: '한국어' })
  await ime.detach()
  assert.equal(await comment.inputValue(), '한국어')
  await press('Control+a')
  await verifyKey('Meta+i', '_한국어_')
  await verifyKey('Meta+z', '한국어')
  await verifyKey('Meta+Shift+z', '_한국어_')
  await button('변경 기록').click()
  await button('댓글').click()
  assert.equal(await comment.inputValue(), '_한국어_')
  await detail.getByTitle('설명 편집').click()
  const body = field('이슈 설명')
  await body.press('Control+a')
  await press('Control+b')
  await press('Control+z')
  assert.equal(await body.inputValue(), '기존 설명')
  const saved = await (await patch(row.id, () => press('Control+Shift+z'))).json()
  assert.equal(saved.descriptionMd, '**기존 설명**')
  const reverted = await (await patch(row.id, () => press('Control+z'))).json()
  assert.equal(reverted.descriptionMd, '기존 설명')
  await body.press('Escape')
  await detail.getByText('기존 설명', { exact: true }).waitFor()
})

test('Plane keyboard · two Spaces on one task, delayed writes, focus movement and conflicts', async (t) => {
  const { page, create, open, rows, detail, press, ws, api } = await setup(t)
  await page.setViewportSize({ width: 1366, height: 820 })
  const original = '- [ ] 원고 확인\n- [ ] 전달'
  const row = await create('초점 유지', { descriptionMd: original })
  const url = ws + '/issues/' + row.id
  await open()
  await rows.click()
  const first = detail.getByRole('checkbox', { name: '원고 확인' })
  const second = detail.getByRole('checkbox', { name: '전달' })
  const focused = (el) => el.evaluate((node) => document.activeElement === node)
  await first.waitFor()
  await detail.getByTitle('설명 편집').focus()
  await press('Tab')
  assert(await focused(first))
  let writes = 0
  const firstSave = Promise.withResolvers()
  const thirdSave = Promise.withResolvers()
  await page.route('**' + url, async (route) => {
    if (route.request().method() === 'PATCH') {
      writes++
      if (writes === 1) await firstSave.promise
      if (writes === 3) await thirdSave.promise
      if (writes === 4) await api(url, { descriptionMd: original + '\n\n동료 변경' }, 'PATCH')
    }
    await route.continue()
  })
  const response = () =>
    page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().endsWith(url))
  const pending = detail.locator('.pl-task input[aria-disabled=true]').first()
  const checked = detail.locator('.pl-task input:checked:not([aria-disabled=true])')
  const initial = response()
  try {
    await press('Space')
    await pending.waitFor()
    assert(await focused(first))
    await press('Space')
    assert.equal(await first.isChecked(), false)
    await screenshot(page, 'task-pending-1366')
  } finally {
    firstSave.resolve()
  }
  assert.equal((await initial).status(), 200)
  await checked.waitFor()
  assert(await focused(first))
  assert.equal(writes, 1)
  const undo = response()
  await press('Space')
  assert.equal((await undo).status(), 200)
  await pending.waitFor({ state: 'detached' })
  await detail.locator('.pl-task input:checked').waitFor({ state: 'detached' })
  assert.equal((await api(url)).descriptionMd, original)
  assert(await focused(first))
  assert.equal(writes, 2)
  const later = response()
  try {
    await press('Space')
    await pending.waitFor()
    await press('Tab')
    assert(await focused(second))
  } finally {
    thirdSave.resolve()
  }
  assert.equal((await later).status(), 200)
  await checked.waitFor()
  assert(await focused(second))
  assert.equal(writes, 3)
  const refused = response()
  await press('Space')
  assert.equal((await refused).status(), 409)
  await detail.getByText('다른 변경이 먼저 저장됐어요.').waitFor()
  assert(await first.isDisabled())
  assert(await second.isDisabled())
  assert.equal((await api(url)).descriptionMd, original + '\n\n동료 변경')
  assert.equal(writes, 4)
})

test('Plane · whoever works alone sees no planning for a team, but keeps what is there', async (t) => {
  const { page, api, open, button, field, root, create, rows, detail, press } = await setup(t, {
    alone: true
  })
  await create('첫 화면 문구')
  await open()
  const layouts = page.locator('.pl-layouts button')
  await expect(layouts).toHaveCount(2)
  await expect(button('프로젝트 접수')).toHaveCount(0)
  await button('표시 설정').click()
  assert.deepEqual(
    await field('그룹 기준')
      .locator('option')
      .evaluateAll((all) => all.map((one) => one.value)),
    ['', 'state', 'priority', 'label']
  )
  await press('Escape')
  await rows.click()
  await expect(detail.locator('.pl-detail-grid')).toBeVisible()
  for (const word of ['담당자', '사이클', '모듈'])
    await expect(detail.getByLabel(new RegExp(word))).toHaveCount(0)
  await button('상세 닫기').click()
  // Somebody asked Aibo for one, so it is there to be seen.
  await api(root + '/cycles', { name: '첫 출시' })
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await open()
  await rows.click()
  await expect(detail.getByLabel('DOC-1 사이클')).toBeVisible()
})

test('Plane · what Aibo has done has a place of its own and is closed by hand', async (t) => {
  const { page, api, open, button, field, show, root, ws, create, title } = await setup(t, {
    alone: true
  })
  const states = await api(root + '/states')
  const named = (name) => states.find((state) => state.name === name).id
  await create('쓰는 중', { stateId: named('진행 중') })
  const row = await create('결제 문구 고치기', { stateId: named('확인해 주세요') })
  await open()
  await show('칸반')
  const column = page.locator('[data-group=check]')
  await expect(column.locator('.aw-open')).toHaveText([/결제 문구 고치기/])
  await expect(page.locator('[data-group=started] .aw-open')).toHaveText([/쓰는 중/])
  await field('상태 필터').selectOption('check')
  await expect(page.locator('.aw-open')).toHaveCount(1)
  // It waits with everything else that waits, and one press is enough.
  await expect(page.getByTestId('nav-apps').locator('em')).toHaveText('1')
  await title('오늘').click()
  const today = page.locator('.d-global:visible')
  await expect(today).toContainText('결제 문구 고치기')
  await today.getByRole('button', { name: '완료', exact: true }).click()
  await expect(today).toContainText('기다리는 일이 없어요')
  await expect.poll(async () => (await api(ws + '/issues/' + row.id)).stateId).toBe(named('완료'))
  await page.getByRole('button', { name: '실행 취소', exact: true }).click()
  await expect(today).toContainText('결제 문구 고치기')
  await today.getByRole('button', { name: /결제 문구 고치기/ }).click()
  await expect(page.locator('.pl-detail')).toBeVisible()
  await button('DOC-2 완료 상태로 전환').first().click()
  await expect(page.getByTestId('nav-apps').locator('em')).toHaveCount(0)
})

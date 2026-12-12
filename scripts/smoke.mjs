/** Drive the real packaged renderer in a private, invisible user profile. */
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright-core'

const require = createRequire(import.meta.url)
const output = process.env.AIBO_PROOFS
if (output) await mkdir(output, { recursive: true })
const executablePath = process.env.AIBO_EXECUTABLE || require('electron')
const root = await mkdtemp(path.join(tmpdir(), 'aibo-desktop-check-'))
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  AIBO_TEST: '1',
  AIBO_PAINT: output ? '1' : '0',
  AIBO_PROFILE: path.join(root, 'profile')
}
const issues = []
const args = process.env.AIBO_EXECUTABLE ? [] : ['.']
args.push('--disable-renderer-backgrounding', '--disable-background-timer-throttling')
if (process.platform === 'linux' || output) args.push('--disable-gpu')
if (process.platform === 'linux' && process.getuid() === 0) args.push('--no-sandbox')
let instance, page
async function start() {
  instance = await electron.launch({ executablePath, args, env, timeout: 24000 })
  page = await instance.firstWindow({ timeout: 20000 })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => issues.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 320))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push('Unexpected network request')
  })
  await size(1376, 876)
  await page.locator('.desktop').waitFor()
  assert.equal(
    await instance.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.isVisible())
    ),
    false
  )
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  await page.evaluate(() => document.fonts.ready)
}
async function size(w, h) {
  await instance.evaluate(
    ({ BrowserWindow }, [width, height]) =>
      BrowserWindow.getAllWindows()
        .find((win) => !win.isTransparent?.() && win.getTitle() === '아이보')
        ?.setSize(width, height),
    [w, h]
  )
}
const shot = async (name, target = page) => {
  if (!output) return
  const toast = target.getByRole('button', { name: '안내 닫기' })
  if (await toast.isVisible()) await toast.click({ timeout: 1000 }).catch(() => {})
  await target.waitForTimeout(480)
  const win = await instance.browserWindow(target)
  const data = await win.evaluate(
    (window) =>
      new Promise((resolve, reject) => {
        const web = window.webContents
        const timeout = setTimeout(() => reject(Error('Paint did not arrive')), 5500)
        const render = (_, rect, frame) => {
          const result = frame.toPNG()
          if (result.length < 750) {
            setTimeout(() => web.invalidate(), 80)
            return
          }
          web.off('paint', render)
          clearTimeout(timeout)
          resolve(result.toString('base64'))
        }
        web.on('paint', render)
        web.invalidate()
      })
  )
  await win.dispose()
  assert.ok(data.length > 500, 'Expected a rendered window for ' + name)
  await writeFile(path.join(output, name + '.png'), Buffer.from(data, 'base64'))
  console.log('Captured ' + name)
}
async function dropOnCharacter(target, files) {
  const bound = await target.locator('.stage .touch-character').first().boundingBox()
  assert.ok(bound, 'Character should be visible')
  const cdp = await target.context().newCDPSession(target)
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x: bound.x + bound.width * 0.5,
        y: bound.y + bound.height * 0.5,
        data: { items: [], files, dragOperationsMask: 1 }
      })
  } finally {
    await cdp.detach().catch(() => {})
  }
}
const button = (s) => page.getByRole('button', { name: s, exact: true }).first()
const nav = async (s, sel) => {
  await page.locator('.sidebar button[title="' + s + '"]').click()
  await page.locator(sel).first().waitFor()
}
const invoke = (op, args) =>
  page.evaluate(([command, data]) => window.aibo.invoke(command, data), [op, args])
const state = () => invoke('app:state')
const dialog = () => page.getByRole('dialog').last()
const byDialog = async (name) => dialog().getByRole('button', { name, exact: true }).click()
const send = async (message) => {
  const composer = page.getByRole('textbox', { name: '메시지' })
  await composer.fill(message)
  await composer.press('Enter')
  await page.locator('.turn.mine').last().getByText(message, { exact: true }).waitFor()
  await page.waitForFunction(
    () => !document.querySelector('.turn.stream') && document.querySelector('.turn.theirs.ready')
  )
}
async function stop() {
  if (!instance) return
  const proc = instance.process()
  const exit = new Promise((resolve) => proc.once('exit', resolve))
  try {
    await page.evaluate(() => window.aibo.invoke('window:quit')).catch(() => {})
    await Promise.race([
      exit,
      new Promise((_, reject) => setTimeout(() => reject(Error('App did not exit')), 5500).unref())
    ])
  } finally {
    await instance.close().catch(() => {})
    instance = undefined
  }
  assert.ok(proc.exitCode === 0, 'Clean exit')
}
try {
  await start()
  await page.locator('.greeting').waitFor()
  await shot('01-home')
  const original = await state()
  assert.equal(original.profiles.length, 3)
  await page.locator('.nav-people button').nth(1).click()
  await page.waitForFunction(
    () => document.querySelector('.character-select strong')?.textContent === '루루'
  )
  await page.locator('.nav-people button').first().click()
  await page.waitForFunction(
    () => document.querySelector('.character-select strong')?.textContent === '모리'
  )
  await send('안녕 모리!')
  await send('/기억 회의 전에는 따뜻한 차를 준비해요')
  await page.locator('.proposal button.primary').last().click()
  await page.getByText('확인함', { exact: false }).first().waitFor()
  await send('/일정 내일 오후 3시 연구 노트 검토')
  await button('일정 검토').click()
  assert.equal(await dialog().locator('input[data-focus]').inputValue(), '연구 노트 검토')
  await shot('02-event')
  await byDialog('일정 추가')
  await page.waitForFunction(() => !document.querySelector('dialog'))
  const saved = await state()
  assert.equal(saved.schedule.length, 1)
  assert.equal(saved.schedule[0].time, '15:00')
  assert.match(saved.profiles[0].memory, /따뜻한 차/)
  await shot('03-chat')
  await nav('일정', '.calendar-shell')
  await page
    .locator('.cal-cell')
    .filter({ hasText: '연구 노트 검토' })
    .first()
    .locator('.date-number')
    .click()
  await shot('04-calendar')
  await button('주').click()
  await page.locator('.weekly').waitFor()
  await button('목록').click()
  await page.locator('.calendar-list').waitFor()
  await button('대화').click()
  const file = path.join(root, '관찰 노트.md'),
    table = path.join(root, '자료.csv')
  await writeFile(file, '연못에 오리 5마리가 있어요.')
  await writeFile(table, '이름,수량\n연필,3\n책,1')
  await dropOnCharacter(page, [file, table])
  await page.locator('.composer .attachment').nth(1).waitFor()
  const composer = page.getByRole('textbox', { name: '메시지' })
  await composer.fill('첨부한 자료를 같이 볼까요?')
  await nav('보관함', '.view[data-view=files] > *')
  await button('대화').click()
  await page.locator('.composer .attachment').nth(1).waitFor()
  assert.equal(await composer.inputValue(), '첨부한 자료를 같이 볼까요?')
  assert.equal(await readFile(file, 'utf8'), '연못에 오리 5마리가 있어요.')
  await shot('04-drop')
  await send('자료를 요약해 줘')
  await page
    .locator('.turn.theirs')
    .last()
    .getByText(/오리 5마리/)
    .first()
    .waitFor()
  await send('/정리')
  await button('정리 제안 보기').click()
  await button('2개 미리보기').click()
  await button('2개 정리하기').click()
  await button('정리 되돌리기').click()
  await page.locator('button').filter({ hasText: '정리 되돌리기' }).waitFor({ state: 'hidden' })
  await button('완료').click()
  await nav('캐릭터 제작소', '.studio')
  await shot('05-studio')
  await button('새 캐릭터').click()
  const name = page.locator('.studio input[maxlength="32"]')
  await name.fill('단추')
  await button('모습').click()
  await button('토끼').click()
  await page.getByRole('switch', { name: '안경' }).click()
  await button('목소리').click()
  await shot('06-voice')
  await page.locator('.studio-top').getByRole('button', { name: '캐릭터 만들기' }).click()
  await page.waitForFunction(
    () =>
      document.querySelector('.studio-roster [aria-pressed=true]')?.textContent?.trim() === '단추'
  )
  let current = await state()
  assert.equal(current.profiles.length, 4)
  assert.equal(current.profiles.at(-1).outfit.animal, 'rabbit')
  assert.equal(current.profiles.at(-1).outfit.glasses, true)
  await button('대화하기').click()
  await page.locator('.greeting').waitFor()
  await nav('협업 작업실', '.team-outer')
  await button('새 작업').click()
  await dialog()
    .locator('textarea')
    .first()
    .fill('연구실 공간 정리, 실험 일지 분류, 책장 목록 만들기')
  await byDialog('단계별 검토')
  await shot('07-invite')
  await byDialog('작업 시작')
  await page.locator('.job-review').waitFor()
  await button('직접 수정하기').click()
  await page.locator('.job-review textarea').first().fill('분류할 책을 먼저 주제별로 나눕니다.')
  await button('승인하고 넘기기').click()
  await button('승인하고 저장').click()
  await page.locator('.job-banner').getByText('결과를 보관했어요.').waitFor()
  await shot('08-team')
  const job = (await state()).jobs[0]
  assert.equal(job.state, 'done')
  assert.equal(job.steps[0].body, '분류할 책을 먼저 주제별로 나눕니다.')
  await nav('보관함', '.view[data-view=files] > *')
  await page.getByText(job.artifact.name, { exact: false }).first().waitFor()
  await shot('09-files')
  await nav('브라우저와 PC', '.view[data-view=browser] > *')
  await shot('10-browser')
  await nav('프로젝트', '.view[data-view=project] > *')
  await shot('11-project')
  await nav('설정', '.preferences')
  await button('대화').click()
  await send('/할일 12일 후 독서 모임 발표 자료 마무리')
  await page
    .locator('.turn.theirs')
    .last()
    .getByRole('button', { name: '할 일 추가', exact: true })
    .click()
  await page.locator('.turn.theirs').last().getByText('할 일에서 보기').waitFor()
  await send('/서재 독서 모임 발표 방향')
  await page
    .locator('.turn.theirs')
    .last()
    .getByRole('button', { name: '서재에 저장', exact: true })
    .click()
  await page.locator('.turn.theirs').last().getByText('지식 서재에서 보기').waitFor()
  const owner = (await state()).active
  for (const title of [
    '자료 출처 확인',
    '낭독 순서 짜기',
    '토요일 산책 코스 고르기',
    '모임 안내문 공유'
  ]) {
    await invoke('tasks:createBrief', { title, assignee: owner, approved: true })
  }
  await invoke('knowledge:createBrief', {
    title: '작은 모임 진행 방식',
    body: '첫 시간은 각자 고른 한 문장을 읽으며 시작한다. 낭독은 5분, 서로의 감상은 10분씩.',
    approved: true
  })
  await invoke('knowledge:createBrief', {
    title: '발표 자료 편집 원칙',
    body: '한 장에 하나의 주제를 남긴다. 사진과 직접 인용에는 출처를 적는다.',
    approved: true
  })
  await send('발표 자료를 찾아줘')
  await page.locator('.turn.theirs').last().locator('.source-link').nth(1).waitFor()
  await shot('20-answers')
  await page.keyboard.press('Control+k')
  await page
    .getByLabel('작업실 검색', { exact: true })
    .filter({ visible: true })
    .last()
    .fill('발표')
  await page.locator('.find-row').filter({ hasText: '지식 서재' }).first().waitFor()
  await shot('21-find')
  const collect = page.locator('.collect-tray')
  await page
    .locator('.find-row')
    .filter({ hasText: '발표 자료 편집 원칙' })
    .locator('.collect-button')
    .click()
  await page
    .locator('.find-row')
    .filter({ hasText: '할 일' })
    .filter({ hasText: '발표 자료 마무리' })
    .locator('.collect-button')
    .first()
    .click()
  await collect.getByText('고른 자료 2개').waitFor()
  await page
    .getByLabel('작업실 검색', { exact: true })
    .filter({ visible: true })
    .last()
    .fill('낭독 순서')
  await page
    .locator('.find-row')
    .filter({ hasText: '낭독 순서 짜기' })
    .locator('.collect-button')
    .first()
    .click()
  await collect.getByText('고른 자료 3개').waitFor()
  await shot('31-collect')
  await collect.getByRole('button', { name: '자료 미리보기' }).click()
  const reviewBody = page.locator('.collect-body')
  await reviewBody.waitFor()
  const reviewed = await reviewBody.textContent()
  assert.ok(reviewed.includes('발표 자료 편집 원칙') && reviewed.includes('낭독 순서 짜기'))
  await shot('32-evidence')
  await byDialog('대화에 첨부')
  await page.locator('.composer .attachment').first().waitFor()
  await send('첨부한 세 가지 자료를 비교해 줘')
  const originals = page.locator('.turn.mine .local-sources').last()
  await originals.locator('summary').click()
  await originals.locator('.source-link').nth(2).waitFor()
  assert.equal(await originals.locator('.source-link').count(), 3)
  await shot('33-references')
  await page.keyboard.press('Control+k')
  await dialog().waitFor()
  await page.keyboard.press('Escape')
  await nav('할 일', '[data-ticket]')
  await shot('22-tickets')
  await page.keyboard.press('Control+j')
  const panel = page.locator('.assistant-pane')
  await panel.waitFor()
  await send('/할일 낭독할 문장 고르기')
  await panel
    .locator('.turn.theirs')
    .last()
    .getByRole('button', { name: '할 일 추가', exact: true })
    .click()
  await page.locator('[data-ticket]').filter({ hasText: '낭독할 문장 고르기' }).first().waitFor()
  await shot('22-side')
  await size(995, 740)
  await page.waitForFunction(() => window.innerWidth < 1100)
  const bounds = await panel.boundingBox()
  assert.ok(
    bounds &&
      bounds.x >= 0 &&
      bounds.y >= 0 &&
      bounds.width > 300 &&
      bounds.height > 450 &&
      bounds.x + bounds.width <= 1100
  )
  await shot('22-narrow')
  await page.keyboard.press('Control+j')
  await panel.waitFor({ state: 'detached' })
  await size(1376, 876)
  await page.waitForFunction(() => window.innerWidth > 1200)
  await nav('지식 서재', '.ks-index button')
  await page.locator('.ks-index button').first().click()
  await shot('23-library')
  await page.keyboard.press('Control+j')
  await panel.waitFor()
  const input = panel.getByRole('textbox', { name: '메시지' })
  await input.fill('작업실에서 남긴 생각')
  await panel.getByRole('button', { name: '노트 작성' }).click()
  await page.waitForFunction(
    () => document.querySelector('.assistant-pane textarea')?.value === '/서재 작업실에서 남긴 생각'
  )
  await input.press('Enter')
  await panel
    .locator('.turn.theirs')
    .last()
    .getByRole('button', { name: '서재에 저장', exact: true })
    .click()
  await page
    .locator('.ks-index button')
    .filter({ hasText: '작업실에서 남긴 생각' })
    .first()
    .waitFor()
  await input.fill('다른 원고')
  await panel.getByRole('button', { name: '도구와 첨부' }).click()
  await panel.getByRole('button', { name: '서재에 쓰기' }).click()
  assert.equal(await input.inputValue(), '/서재 다른 원고')
  await input.fill('')
  await page.keyboard.press('Control+j')
  await panel.waitFor({ state: 'detached' })
  await nav('오늘', '.today-flow')
  await page.locator('.today-parts .daily-entry').first().waitFor()
  await shot('24-today')
  await nav('일정', '.calendar-shell')
  await button('시간표').click()
  await button('다음 기간').click()
  const chips = page.locator('.tt-chip')
  await chips.nth(3).waitFor()
  await chips.nth(0).getByRole('checkbox').check()
  await chips.nth(1).getByRole('checkbox').check()
  await button('2개 시간 추천').click()
  await dialog().locator('.tt-review').waitFor()
  await shot('25-review')
  await byDialog('2개 시간표에 넣기')
  await page.locator('.tt-block').nth(1).waitFor()
  await chips.first().locator('button').first().click()
  await page
    .locator('.tt-day')
    .nth(3)
    .locator('button.tt-hour')
    .nth(13)
    .click({ position: { x: 18, y: 7 } })
  await dialog().getByText('티켓과 연결된 작업 시간이에요.', { exact: false }).waitFor()
  await byDialog('일정 추가')
  await page.locator('.tt-block').nth(2).waitFor()
  assert.equal((await state()).schedule.filter((e) => e.taskId).length, 3)
  await shot('26-timetable')
  const destination = page.locator('.tt-day').nth(4).locator('.tt-hour').nth(12)
  await chips.first().dragTo(destination, { targetPosition: { x: 18, y: 8 } })
  await dialog().getByText('티켓과 연결된 작업 시간이에요.', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'hidden' })
  assert.equal((await state()).schedule.filter((e) => e.taskId).length, 3)
  await nav('활동 기록', '.av-list .av-copy')
  await shot('27-activity')
  await nav('설정', '.preferences')
  await nav('외부 도구', '.view[data-view=connectors] .empty')
  await button('비서 설정 열기').click()
  const permissions = () =>
    page.locator('.scope-grid input').evaluateAll((inputs) => inputs.map((el) => el.checked))
  const beforePreset = await permissions()
  await page.locator('.assistant-presets button').filter({ hasText: '자료 조사' }).click()
  assert.equal(await page.getByLabel('답변 방식').inputValue(), 'grounded')
  assert.deepEqual(await permissions(), beforePreset)
  await page
    .locator('.scope-grid label')
    .filter({ hasText: '외부 도구' })
    .getByRole('checkbox')
    .check()
  await page.getByRole('switch', { name: '모델의 도구 제안' }).click()
  await button('비서 설정 저장').click()
  await page.waitForFunction(async () => {
    const s = await window.aibo.invoke('app:state')
    return s.profiles.find((p) => p.id === s.active).support?.modelActions
  })
  await shot('28-guide')
  await nav('외부 도구', '.cx-root .cx-start')
  await shot('30-connectors')
  await button('서버 추가').click()
  await dialog().waitFor()
  await page.keyboard.press('Escape')
  await nav('설정', '.preferences')
  await button('작업실 설정').click()
  await button('숲').click()
  await page.getByRole('switch', { name: '할 일 마감 요약' }).click()
  await page.getByLabel('마감 요약 시각').fill('09:45')
  await page.getByRole('switch', { name: '조용한 시간' }).click()
  await page.getByLabel('조용한 시간 시작').fill('20:15')
  await button('작업실 설정 저장').click()
  await page.waitForFunction(() => document.documentElement.dataset.accent === 'green')
  await shot('29-workspace')
  await button('할 일과 Plane').click()
  await page.locator('.tk-settings').waitFor()
  await page.locator('.sk-settings').waitFor()
  await button('서재와 Makara').click()
  await page
    .locator('.pref-section')
    .getByText(/Makara/)
    .first()
    .waitFor()
  await page.locator('.preferences>nav').getByText('활동 기록').click()
  await page
    .locator('.pref-section')
    .getByText(/Planetarium/)
    .first()
    .waitFor()
  await button('작업실 설정').click()
  await button('살구').click()
  await button('작업실 설정 저장').click()
  await page.waitForFunction(() => document.documentElement.dataset.accent === 'orange')
  await button('모델 연결').click()
  await page.locator('.aibo-providers').waitFor()
  await shot('12-models')
  await button('음성 입력').click()
  await page.locator('.ah-settings').waitFor()
  await shot('13-input')
  await button('일반').click()
  await button('어둡게').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await button('대화').click()
  await page.locator('.chat-view').waitFor()
  await shot('14-dark')
  await size(780, 660)
  await shot('15-narrow')
  await size(1376, 876)
  await button('캐릭터만 띄우기').click()
  const mini =
    instance.windows().find((w) => w !== page) ||
    (await instance.waitForEvent('window', { timeout: 5000 }))
  assert.ok(mini)
  await mini.locator('.companion').waitFor()
  const limited = await mini.evaluate(() => window.aibo.invoke('app:state'))
  assert.equal(limited.profiles.length, 1)
  assert.equal(limited.profiles[0].memory, '')
  assert.equal(limited.chats.length, 1)
  assert.equal(limited.chats[0].draft, '')
  for (const key of ['history', 'jobs', 'alerts', 'schedule', 'providers'])
    assert.deepEqual(limited[key], [])
  await shot('16-mini', mini)
  await dropOnCharacter(mini, [file])
  await page.waitForFunction(async () => !(await window.aibo.invoke('app:state')).companion)
  await page.locator('.composer .attachment').first().waitFor()
  await composer.fill('이어서 할 일')
  await stop()
  await start()
  await page.locator('.composer .attachment').first().waitFor()
  assert.equal(await page.getByRole('textbox', { name: '메시지' }).inputValue(), '이어서 할 일')
  current = await state()
  assert.equal(current.profiles.length, 4)
  assert.equal(current.schedule.length, 4)
  assert.equal((await invoke('tasks:listBrief', {})).length, 6)
  assert.equal(current.jobs[0].state, 'done')
  assert.equal(current.settings.theme, 'dark')
  const interrupts = current.settings.workspace.interruptions
  assert.equal(interrupts.calm, true)
  assert.equal(interrupts.from, '20:15')
  assert.equal(interrupts.deadlines, true)
  assert.equal(interrupts.at, '09:45')
  assert.ok(
    current.profiles.some((p) => p.support?.response === 'grounded' && p.support.modelActions)
  )
  await stop()
  assert.deepEqual(issues, [])
  console.log(
    'Desktop smoke passed · character, chat, memory, calendar, review, files, settings, mini, restart and clean exit'
  )
} catch (e) {
  console.error('Desktop smoke:', e, issues)
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-950))
    await shot('failure').catch(() => {})
  }
  process.exitCode = 1
} finally {
  if (instance) await instance.close().catch(() => {})
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}

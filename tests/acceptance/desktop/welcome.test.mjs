import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { ZipFile } from 'yazl'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { checkShell, desktop } from './fixture.mjs'

async function checkCompactShell(page) {
  // At 600px the companion is below the board. The wide shell uses a side panel.
  const board = await page.locator('.d-desk:visible .d-panes').boundingBox()
  const companion = await page.getByTestId('right-amadeus-panel').boundingBox()
  const between = companion.y - board.y - board.height
  assert(between >= 0 && between <= 10)
  assert(Math.abs(companion.y + companion.height - 400) <= 1)
  await page.setViewportSize({ width: 1280, height: 800 })
  await checkShell(page)
}

// Register metadata through Core's real upload and activation routes. Only marker
// bytes enter the temporary character mount. No model or renderer is installed.
async function activate({ page, api, ws }) {
  const handle = 'welcome'
  const state = { expression: 'rest', motion: 'Idle' }
  const manifest = {
    handle,
    displayName: '여울',
    live2d: {
      modelJsonPath: '/data/characters/welcome/model3.json',
      idleMotion: 'Idle',
      lipSyncParam: 'Mouth'
    },
    voice: { provider: 'local-tts', voiceId: 'absent', speed: 1, pitch: 0 },
    personaPrompt: '',
    emotionMap: { neutral: state, happy: state, alert: state, thinking: state }
  }
  const zip = new ZipFile()
  const FileReferences = { Moc: 'body.moc3', Textures: ['face.png'] }
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json')
  zip.addBuffer(Buffer.from(JSON.stringify({ Version: 3, FileReferences })), 'model3.json')
  zip.addBuffer(Buffer.from('MOC3 marker'), 'body.moc3')
  zip.addBuffer(Buffer.from('marker'), 'face.png')
  zip.end()
  const { origin } = new URL(page.url())
  const res = await page.request.post(origin + ws + '/characters', {
    headers: { origin },
    multipart: {
      file: { name: 'welcome.zip', mimeType: 'application/zip', buffer: await buffer(zip.outputStream) }
    }
  })
  assert.equal(res.status(), 200)
  await api(ws + '/characters/' + handle + '/activate', {})
}

test('빈 보드에서 동료와 메모 검토를 시작하고 세션에서 같은 결과를 연다', async (t) => {
  const companion = assistant(
    {},
    async (_actor, { purpose, references }) => {
      assert.equal(purpose, 'report')
      assert.equal(references.length, 1)
      assert.ok(references[0].includes('표지 시안') && references[0].includes('다음 주에 검토'))
      return '# 표지 시안 검토\n\n다음 주 검토 전에 표지 후보를 준비하세요.'
    },
    async (_actor, turn) => {
      assert.equal(turn.selected, 1)
      const progress = await turn.execute({ name: 'speak', args: { text: '선택한 메모를 검토할게요.' } })
      assert.equal(progress.status, 'playing')
      return { name: 'work', args: { action: 'start', source: 'selection' } }
    }
  )
  const env = await desktop(t, undefined, { companion })
  const { page, active, api, root, field, button, dialog, response } = env
  const welcome = active.locator('.b-empty')
  const chat = field('아이보에게 질문')
  let sent = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/instructions')) sent++
  })
  await expect(welcome).toContainText('말을 걸면')
  await activate(env)
  await expect(page.getByTestId('right-amadeus-panel')).toHaveAttribute('aria-label', '여울')
  await page.setViewportSize({ width: 600, height: 400 })
  await expect(button('메모')).toBeInViewport({ ratio: 1 })
  await expect
    .poll(() =>
      welcome.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)
    )
    .toBe(true)
  assert.deepEqual(await api(root + '/board'), [])
  await chat.fill('이 자료 검토를 맡아 줘')
  await button('메모').press('Enter')
  const memo = field('메모 내용')
  await expect(memo).toBeFocused()
  await memo.fill('표지 시안\n다음 주에 검토')
  await memo.press('Escape')
  await button('메모').click()
  await expect(button('추가')).toBeInViewport({ ratio: 1 })
  await page.route('**' + root + '/board', (r) => r.fulfill({ status: 503 }), { times: 1 })
  await button('추가').click()
  await expect(page.locator('.d-toast')).toContainText('서비스 연결')
  await expect(memo).toHaveValue('표지 시안\n다음 주에 검토')
  const card = await (await response(root + '/board', () => memo.press('Control+Enter'))).json()
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  await expect(tile(card.id)).toBeVisible()
  await expect(welcome).toHaveCount(0)
  assert.equal((await api(root + '/board')).length, 1)
  await tile(card.id).press('Space')
  await expect(button('표지 시안 참조 해제')).toBeVisible()
  await expect(chat).toHaveValue('이 자료 검토를 맡아 줘')
  assert.equal(sent, 0)
  const reply = await (await response(root + '/instructions', () => chat.press('Enter'))).json()
  const report = reply.links.find((link) => link.kind === 'report')
  assert.equal(sent, 1)
  await tile(reply.anchorId).locator('[data-action=open]').click()
  await expect(dialog).toContainText('진행 중')
  await expect(dialog).toContainText('산출물')
  await dialog.getByRole('button', { name: /최근 결과 열기/ }).press('Enter')
  const opened = active.locator('article[data-report="' + report.id + '"]')
  await expect(opened).toContainText('표지 시안')
  await expect(opened).toContainText('표지 후보를 준비하세요.')
  await checkCompactShell(page)
})

test('보드의 목록 보기와 문서의 캔버스로 전환하고 같은 문서를 이어 쓴다', async (t) => {
  const { page, tab, active, api, root, field, button } = await desktop(t)
  await page.setViewportSize({ width: 600, height: 400 })
  await button('목록 보기').click()
  await button('카드 보기').press('Enter')
  await button('새 문서').click()
  const title = field('문서 제목')
  await expect(title).toBeEditable({ timeout: 15000 })
  await title.fill('교정 기록')
  await title.press('Control+s')
  await expect(active.locator('.dp-saved')).toHaveText('저장됨')
  await button('캔버스 보기').click()
  await expect(button('캔버스 보기')).toHaveAttribute('aria-pressed', 'true')
  await tab('보드').press('Enter')
  await expect(button('이어서 쓰기')).toBeInViewport()
  await expect(active.locator('article[data-card-id]')).toHaveCount(1)
  await button('이어서 쓰기').click()
  await expect(button('캔버스 보기')).toHaveAttribute('aria-pressed', 'true')
  await button('페이지 보기').press('Enter')
  await expect(title).toHaveValue('교정 기록')
  await button('보드로 돌아가기').click()
  assert.equal((await api(root + '/documents')).length, 1)
  await checkCompactShell(page)
})

test('서버 소유자에게만 초대를 표시하고 PC에서도 받은 편지함과 계정을 유지한다', async (t) => {
  const { page, button, dialog } = await desktop(t, undefined, { empty: true })
  await button('멤버 초대').click()
  await expect(dialog.getByLabel('사용자 ID')).toBeVisible()
  await page.keyboard.press('Escape')
  // Exercise the packaged HTML marker with the same signed-in Core fixture.
  await page.route(new URL('/', page.url()).href, async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: (await response.text()).replace(
        '<html lang="ko">',
        '<html lang="ko" data-aibo-edition="local">'
      )
    })
  })
  await page.reload()
  await expect(button('아이보 설정')).toBeVisible()
  await expect(button('멤버 초대')).toHaveCount(0)
  // One person, one PC: there is no account to manage.
  await expect(button('내 계정')).toHaveCount(0)
  await page.setViewportSize({ width: 600, height: 400 })
  // Core makes the first project together with the PC's account. Someone who
  // later removed them all is offered one button, and none appears by itself.
  await expect(page.locator('.d-welcome button')).toHaveCount(1)
  await expect(page.locator('.d-desk:visible')).toHaveCount(0)
  await page.getByTestId('nav-inbox').click()
  await expect(page.getByRole('region', { name: '받은 편지함' })).toBeVisible()
  const inbox = page.getByRole('region', { name: '받은 편지함' })
  await expect(inbox).toContainText('기다리는 일이 없어요')
  await expect(inbox).not.toContainText('별도 서버')
  await expect(page.locator('a[href="/api/google/start"]')).toHaveCount(0)
})

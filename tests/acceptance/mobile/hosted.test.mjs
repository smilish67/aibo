import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { evidence, quoteOf } from '../../../apps/core/src/arcadia/journal.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { installApps } from '../../../apps/core/src/apps/index.ts'
import { installArcadia } from '../../../apps/core/src/arcadia/index.ts'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { installCharacters } from '../../../apps/core/src/characters/index.ts'
import { installDesk } from '../../../apps/core/src/desk/index.ts'
import { installDesktop } from '../../../apps/core/src/desktop/index.ts'
import { installShell } from '../../../apps/core/src/shell.ts'
import { installWork } from '../../../apps/core/src/work/index.ts'
import { live } from '../../../apps/core/test/live.ts'

test('The phone app of a server with accounts', { timeout: 60000 }, async (t) => {
  const { origin, ctx } = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installShell,
    installApps,
    installArcadia,
    installAssistant
  ])
  const errors = []
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const context = await browser.newContext({
    viewport: { width: 402, height: 874 },
    hasTouch: true,
    isMobile: true,
    locale: 'ko-KR',
    serviceWorkers: 'block'
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => errors.push(String(error)))
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const places = page.getByRole('navigation', { name: '주 메뉴' })
  const enter = async () => {
    await page.getByLabel('이메일').fill('jiwoo@example.invalid')
    await page.getByLabel('비밀번호').fill('a-long-test-password')
  }

  // Nothing of the person's own PC is asked here: an account is the way in.
  await page.goto(origin + '/mobile/')
  await expect(page.getByRole('link', { name: '소스 코드와 라이선스' })).toHaveAttribute(
    'href',
    '/source.html'
  )
  await button('처음이신가요? 계정 만들기').tap()
  await page.getByLabel('이름').fill('지우')
  await enter()
  await button('계정 만들기').tap()
  await expect(places).toBeVisible()
  await expect(page.getByText('캐릭터를 고를 수 있어요')).toBeVisible()

  // The first project is made where one looks for it.
  await button('프로젝트').tap()
  await page.getByRole('textbox', { name: '프로젝트 이름' }).fill('첫 앱')
  await button('만들기').tap()
  await expect(button('첫 앱, 메뉴 열기')).toBeVisible()
  await button('작업').tap()
  await expect(page.getByText('내 PC의 아이보에 연결한 폰에서 볼 수 있어요')).toBeVisible()
  await button('첫 앱, 메뉴 열기').tap()
  // Everybody who works on a server has a memory of their own, on the phone too.
  const read = async (path) => (await page.request.get(origin + path)).json()
  const { user } = await read('/api/auth/me')
  const [{ id: workspaceId }] = await read('/api/workspaces')
  const memory = memoryOf(ctx, { workspaceId, user })
  const note = { title: '표로 비교', kind: 'preference', body: '비교는 표로 한다.', everywhere: true }
  const seen = [evidence({ day: '2026-12-20', time: '09:05' }, quoteOf('표로 보여 줘'))]
  await memory.save(note, undefined, { seen, skill: 'views' })
  await memory.saveDream({
    date: '2026-12-21',
    digest: '하나를 물어봐요.',
    changes: [],
    question: { text: '늘 이렇게 할까요?', note, seen, status: 'pending' }
  })
  await button('기억').tap()
  const kept = page.locator('.kept')
  await kept.locator('summary').tap()
  await expect(kept.locator('.chips span')).toHaveText(['뷰'])
  await expect(kept.getByRole('list', { name: '본 것' })).toContainText('표로 보여 줘')
  await page.reload()
  await button(/^오늘/).tap()
  const question = page.getByRole('group', { name: '늘 이렇게 할까요?' })
  await question.getByRole('button', { name: '왜요?' }).tap()
  await expect(question.getByRole('list', { name: '본 것' })).toContainText('표로 보여 줘')
  await question.getByRole('button', { name: '아니요' }).tap()
  await expect(question).toHaveCount(0)
  await expect
    .poll(async () => read('/api/workspaces/' + workspaceId + '/arcadia/vault/question'))
    .toEqual({})
  await button('아이보').tap()
  await button('첫 앱, 메뉴 열기').tap()
  await button('설정').tap()
  await expect(page.getByRole('switch', { name: '알림' })).toHaveCount(0)
  await button(/로그아웃/).tap()
  await expect(places).toHaveCount(0)
  await enter()
  await button('로그인').tap()
  await expect(button('첫 앱, 메뉴 열기')).toBeVisible()

  // Words that are not sent stay with whoever typed them, also over a load of the window.
  const speak = page.locator('.dock textarea')
  await speak.fill('지우만 보는 말')
  await page.reload()
  await expect(speak).toHaveValue('지우만 보는 말')
  const leave = async () => {
    await button('첫 앱, 메뉴 열기').tap()
    await button('설정').tap()
    await button(/로그아웃/).tap()
    await expect(places).toHaveCount(0)
  }
  await leave()
  await button('처음이신가요? 계정 만들기').tap()
  await page.getByLabel('이름').fill('하늘')
  await page.getByLabel('이메일').fill('haneul@example.invalid')
  await page.getByLabel('비밀번호').fill('a-long-test-password')
  await button('계정 만들기').tap()
  await expect(places).toBeVisible()
  await expect(speak).toHaveValue('')
  assert.deepEqual(errors, [])
})

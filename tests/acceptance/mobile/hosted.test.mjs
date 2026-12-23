import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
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
  const { origin } = await live(t, [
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
  await expect(button('기억')).toHaveCount(0)
  await button('설정').tap()
  await expect(page.getByRole('switch', { name: '알림' })).toHaveCount(0)
  await button(/로그아웃/).tap()
  await expect(places).toHaveCount(0)
  await enter()
  await button('로그인').tap()
  await expect(button('첫 앱, 메뉴 열기')).toBeVisible()
  assert.deepEqual(errors, [])
})

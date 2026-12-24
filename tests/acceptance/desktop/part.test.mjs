import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

const shots = process.env.AIBO_PICTURES
const picture = (page, name) => shots && page.screenshot({ path: join(shots, name + '.png') })

test('A part of the window that fails leaves the others as they are, and opens again', async (t) => {
  const { page, button, field, tab } = await desktop(t)
  const nav = (name) => page.getByTestId('nav-' + name)
  const broken = page.getByRole('alert').filter({ hasText: '여기에서 문제가 생겼어요.' })
  const nonsense = (route) => route.fulfill({ json: { memories: 5, dreams: 5 } })
  await field('아이보에게 질문').fill('쓰던 말')

  await page.route('**/arcadia/vault', nonsense)
  await nav('arcadia').click()
  await expect(page.locator('.d-global').locator(broken)).toBeVisible()
  // Everything around it goes on, with what was being written.
  await expect(field('아이보에게 질문')).toHaveValue('쓰던 말')
  await nav('issues').click()
  await expect(broken).toHaveCount(0)
  await expect(button('새 이슈')).toBeVisible()

  await nav('arcadia').click()
  await expect(broken).toBeVisible()
  await page.unroute('**/arcadia/vault', nonsense)
  await page.evaluate(() => (window.same = true))
  await button('다시 열기').click()
  await expect(broken).toHaveCount(0)
  await expect(page.locator('.d-global')).toContainText('함께 일하면 여기에 쌓여요')
  assert.equal(await page.evaluate(() => window.same), true, 'The window was not loaded anew')

  // When opening it again doesn't help, the person decides whether the window is loaded anew.
  await page.keyboard.press('Escape')
  await page.route('**/arcadia/vault', nonsense)
  await nav('arcadia').click()
  await broken.waitFor()
  await button('다시 열기').click()
  const still = page.getByRole('alert').filter({ hasText: '아직 문제가 있어요.' })
  await expect(still).toBeVisible()
  await expect(button('다시 열기')).toHaveCount(0)
  await picture(page, 'pc-still')
  await page.waitForTimeout(3500)
  assert.equal(await page.evaluate(() => window.same), true, 'Nothing loaded by itself')
  await Promise.all([page.waitForEvent('load'), button('앱 다시 불러오기').click()])
  await expect(tab('보드')).toBeVisible()
  assert.equal(await page.evaluate(() => window.same), undefined)
  await expect(field('아이보에게 질문')).toHaveValue('쓰던 말')
})

test('What is typed to Aibo and not sent stays when the window is loaded anew', async (t) => {
  const { page, field, tab } = await desktop(t)
  const input = field('아이보에게 질문')
  const again = async () => {
    await page.reload()
    await expect(tab('보드')).toBeVisible()
  }
  await input.fill('아직 안 보낸 말')
  await again()
  await expect(input).toHaveValue('아직 안 보낸 말')
  await input.fill('')
  await again()
  await expect(input).toHaveValue('')
  await input.fill('보낸 말')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await again()
  await expect(input).toHaveValue('')
})

test('Aibo’s own place can fail while the work goes on', async (t) => {
  const { page, button, active } = await desktop(t)
  const turn = { id: 'x', restricted: false, prompt: '어', text: '네.', trail: 5 }
  const nonsense = (route) => route.fulfill({ json: [turn] })
  await page.route('**/conversation', nonsense)
  await page.reload()
  const history = button('지난 대화')
  await history.click()
  const broken = page.getByRole('alert').filter({ hasText: '여기에서 문제가 생겼어요.' })
  await expect(broken).toBeVisible()
  await expect(active.locator('editor-host')).toBeVisible()
  await page.unroute('**/conversation', nonsense)
  await button('다시 열기').click()
  await expect(broken).toHaveCount(0)
  await expect(history).toBeVisible()
})

test('The way in says when Aibo cannot be reached, and goes on by itself once it can', async (t) => {
  const { page, button, tab } = await desktop(t)
  const away = page.getByRole('status').filter({ hasText: '연결하지 못했어요.' })
  for (const asked of ['**/api/auth/me', '**/api/workspaces', '**/api/workspaces/*/projects']) {
    const busy = (route) => route.fulfill({ status: 503, json: { error: 'starting' } })
    await page.route(asked, busy)
    await page.reload()
    await expect(away).toBeVisible()
    await expect(button('다시 연결')).toBeVisible()
    // Leaving the account makes sense only once it is known whose it is.
    await expect(button('로그아웃')).toHaveCount(asked.endsWith('/workspaces') ? 1 : 0)
    await page.unroute(asked, busy)
    await expect(tab('보드')).toBeVisible()
    await expect(away).toHaveCount(0)
  }
})

test('An old attempt that fails late does not take the app away', async (t) => {
  const { page, field, tab } = await desktop(t)
  let asked = 0
  let fail
  const late = new Promise((now) => (fail = now))
  await page.route('**/api/workspaces', async (route) => {
    const one = ++asked
    if (one > 2) return route.continue()
    if (one === 2) await late
    return route.abort()
  })
  await page.reload()
  await expect(tab('보드')).toBeVisible({ timeout: 15000 })
  await field('아이보에게 질문').fill('한참 적던 긴 글')
  await page.evaluate(() => (window.same = document.querySelector('.st-bar textarea')))
  fail()
  await page.waitForTimeout(1000)
  assert.equal(await page.evaluate(() => window.same.isConnected), true)
  await expect(page.getByText('연결하지 못했어요.')).toHaveCount(0)
})

test('A PC that answers slowly still gets the app there', async (t) => {
  const { page, tab } = await desktop(t)
  const slow = async (route) => {
    await new Promise((next) => setTimeout(next, 5000))
    await route.continue().catch(() => {})
  }
  // The first attempt fails, and every later one takes longer than the wait until the next.
  for (const asked of ['**/api/workspaces', '**/api/workspaces/*/projects']) {
    await page.route(asked, slow)
    await page.route(asked, (route) => route.abort(), { times: 1 })
    await page.reload()
    await expect(tab('보드')).toBeVisible({ timeout: 20000 })
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  }
})

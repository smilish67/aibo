import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { desktop } from './fixture.mjs'

const words = '평일 아침 9시마다 그날 할 일 정리해 줘'
const set = (args) => ({ calls: [{ name: 'schedule_task', args }] })
const morning = { name: '아침 정리', task: '오늘 할 일을 한 문장으로 알린다.', cron: '0 9 * * 1-5' }

test('[T1][T5] what is set by talking is seen, done now, told and taken away in one place', async (t) => {
  const aibo = [set(morning), { text: '평일 아침마다 정리해 둘게요.' }]
  const { page, button, field, ws, api } = await desktop(t, undefined, { aibo })
  const stage = page.locator('.d-global')
  const subtitle = page.locator('.st-subtitle')
  await page.getByTestId('nav-apps').click()
  await expect(stage).toContainText('때맞춰 할 일을 말해 주세요')
  await button(words).click()
  const input = field('아이보에게 질문')
  await expect(input).toHaveValue(words)
  await input.press('Enter')
  const row = stage.getByRole('button', { name: /^아침 정리/ })
  await expect(row).toContainText('평일 오전 9:00')
  await expect(subtitle).toContainText('평일 아침마다 정리해 둘게요.')

  // Its answer leads there.
  await page.keyboard.press('Escape')
  await expect(stage).toHaveCount(0)
  await page.locator('[data-result=section]').click()

  const on = stage.getByRole('switch', { name: '아침 정리' })
  const kept = async () => (await api(ws + '/scheduled'))[0]
  await on.uncheck()
  await expect.poll(async () => (await kept()).on).toBe(false)
  await on.check()
  await expect.poll(async () => (await kept()).on).toBe(true)

  // Nobody asks for it now, and Aibo speaks up about it all the same.
  aibo.push({ text: '오늘 마감은 두 개예요.' }, { text: '오늘은 마감이 두 개 있어요!' })
  await row.click()
  await expect(stage).toContainText(morning.task)
  await button('지금 하기').click()
  await expect(subtitle).toContainText('오늘은 마감이 두 개 있어요!')
  await expect(stage).toContainText('오늘 마감은 두 개예요.')
  assert.equal((await kept()).news, false)
  // With nothing to tell it stays silent, and one can see that it was at it.
  aibo.push({ text: 'NOTHING' })
  await button('지금 하기').click()
  await expect(stage).toContainText('알릴 것이 없었어요.')

  // Changing goes by talking as well.
  await button('바꾸기').click()
  await expect(input).toBeFocused()
  await page.keyboard.type('10시로')
  await expect(input).toHaveValue('“아침 정리” 바꿔 줘: 10시로')

  // What was typed stays, and the suggestion follows it.
  await input.fill('그리고 내일은 ')
  await button('바꾸기').click()
  await page.keyboard.type('쉬어')
  await expect(input).toHaveValue('그리고 내일은 “아침 정리” 바꿔 줘: 쉬어')

  await button('삭제').click()
  await expect(stage).toContainText('때맞춰 할 일을 말해 주세요')
  await button('실행 취소').click()
  await expect(row).toContainText('평일 오전 9:00')
})

test('what is done at its time is told also while no project is open', async (t) => {
  const aibo = [
    set({ name: '첫 프로젝트', task: '첫 프로젝트를 만들어 보세요.', cron: '0 9 * * *', remind: true }),
    { text: '매일 아침에 알려 드릴게요.' }
  ]
  const { page, field, ws, api } = await desktop(t, undefined, { empty: true, aibo })
  const input = field('아이보에게 질문')
  const subtitle = page.locator('.st-subtitle')
  await input.fill('매일 아침 9시에 첫 프로젝트 만들라고 알려 줘')
  await input.press('Enter')
  await expect(subtitle).toContainText('매일 아침에 알려 드릴게요.')
  const [{ id }] = await api(ws + '/scheduled')
  aibo.push({ text: '이제 첫 프로젝트를 만들 시간이에요.' })
  await api(ws + '/scheduled/' + id + '/run', {}, 'POST', 202)
  await expect(subtitle).toContainText('이제 첫 프로젝트를 만들 시간이에요.')
})

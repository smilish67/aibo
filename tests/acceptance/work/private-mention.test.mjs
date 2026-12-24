import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'
import { desktop } from '../desktop/fixture.mjs'

test('[R2] calling Aibo in a private channel asks first, and the message waits for the answer', async (t) => {
  const { asked } = await standIn(t, { stream: false, answer: () => ({ text: '정리했어요.' }) })
  const { page, api, ws, field, button, title, response } = await desktop(t)
  const room = await api(ws + '/channels', { name: '연봉 이야기', kind: 'private' })
  const path = ws + '/channels/' + room.id + '/messages'
  await api(path, { contentMd: '7% 올려 주기로 했어요' })
  await title('채널').click()
  await page.locator('.bz-room').filter({ hasText: room.name }).click()
  const input = field('메시지')
  const question = page.getByRole('group', { name: /필요한 만큼 .+에 보낼까요/ })
  const sent = async () => (await api(path)).length
  const replies = page.locator('.aw-thread article').filter({ hasText: '정리했어요.' })
  async function call(text, answer) {
    await input.fill(text)
    await input.press('Enter')
    await expect(question).toContainText('연봉 이야기')
    return (await response(path, () => button(answer).click())).json()
  }

  // Sent faster than the app can look up whether it has to ask.
  await page.route(
    '**/assistant/read-access',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400))
      await route.continue()
    },
    { times: 1 }
  )
  await input.fill('@아이보 정리해 줘')
  await input.press('Enter')
  await expect(question).toBeFocused()
  // Pressed twice in a hurry, it is still a question.
  await page.keyboard.press('Enter')
  await expect(question).toBeVisible()
  assert.equal(await sent(), 1)
  await page.keyboard.press('Escape')
  await expect(question).toHaveCount(0)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('@아이보 정리해 줘')
  await input.press('Enter')
  await expect(question).toBeVisible()
  // It was asked about these words. Others are asked about anew.
  await input.fill('@아이보 짧게')
  await expect(question).toHaveCount(0)
  assert.equal(await sent(), 1)

  await call('@아이보 정리해 줘', '이번 요청만 허용')
  await expect(replies).toHaveCount(1)
  assert.equal(asked.length, 1)
  await button('스레드 닫기').click()

  const { id } = await call('@아이보 이건 우리끼리', '아이보 없이 보내기')
  await expect(input).toHaveValue('')
  assert.equal((await api(path + '?parentMessageId=' + id)).length, 0)
  assert.equal(asked.length, 1)

  await call('@아이보 다시 정리해 줘', '계속 허용')
  await expect(replies).toHaveCount(1)
  await button('스레드 닫기').click()
  await input.fill('@아이보 한 번 더')
  await response(path, () => input.press('Enter'))
  await expect(replies).toHaveCount(1)
  assert.equal(asked.length, 3)
  const { controls } = await api(ws + '/assistant/read-access')
  assert.equal(controls.channel, 'allow')
})

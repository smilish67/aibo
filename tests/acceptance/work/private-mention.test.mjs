import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'
import { desktop } from '../desktop/fixture.mjs'

test('[R2] nothing is asked before a message that calls Aibo leaves a private channel', async (t) => {
  await standIn(t, { stream: false, answer: () => ({ text: '정리했어요.' }) })
  const { page, api, ws, field, title, response } = await desktop(t)
  const room = await api(ws + '/channels', { name: '연봉 이야기', kind: 'private' })
  const path = ws + '/channels/' + room.id + '/messages'
  await title('채널').click()
  await page.locator('.bz-room').filter({ hasText: room.name }).click()
  const input = field('메시지')

  await input.fill('@')
  await expect(page.getByRole('option', { name: '@아이보' })).toContainText('시키는 일을 여기서 해요')

  await input.fill('@아이보 정리해 줘')
  const sent = await response(path, () => input.press('Enter'))
  assert.equal(sent.request().postDataJSON().contentMd, '@아이보 정리해 줘')
  assert.equal(sent.request().postDataJSON().reading, undefined)
  await expect(input).toHaveValue('')
  await expect(page.locator('.aw-conversation article').filter({ hasText: '정리해 줘' })).toHaveCount(1)
  // The question comes to whoever called, once the message is there (A1).
  await expect(page.getByRole('group', { name: /필요한 만큼 .+에 보낼까요/ })).toHaveCount(1)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('The open issue is the one handed over or asked about, and its links lead back to it', async (t) => {
  const aibo = []
  const env = await desktop(t, undefined, { aibo })
  const { page, api, root, ws, button, field, response } = env
  const row = await api(root + '/issues', { title: '첫 장면 음량 확인' })
  await api(root + '/issues', { title: '배포 문서 점검' })
  await api(ws + '/issues/' + row.id + '/comments', { bodyMd: '첫 장면에서 소리가 작아요.' })
  await page.goto(new URL('/?workspace=' + ws.split('/').at(-1) + '&issue=' + row.id, page.url()).href)
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  const instructions = root + '/instructions'
  const told = []
  const look = ({ messages }) => {
    told.push(messages.findLast((message) => message.role === 'user').content)
    return { calls: [{ name: 'open', args: { thing: row.issueKey } }] }
  }
  const said = { text: row.issueKey + ' 이슈를 살펴봤어요.' }

  const ids = []
  page.on('request', (request) => {
    if (request.url().endsWith('/instructions')) ids.push(request.postDataJSON().id)
  })
  await page.route(
    '**' + instructions,
    (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }),
    { times: 1 }
  )
  await button('아이보에게 위임').click()
  const retry = button('다시 보내기')
  await expect(retry).toBeVisible()
  aibo.push(look, said)
  await response(instructions, () => retry.press('Enter'))
  await expect(retry).toHaveCount(0)
  assert.equal(new Set(ids).size, 1)
  assert.equal(ids.length, 2)
  const lookingAt = '"looking_at":' + JSON.stringify({ issue: row.issueKey + ' ' + row.title })
  assert(told[0].includes(lookingAt))
  assert(told[0].includes('handed this over'))

  const chat = field('아이보에게 질문')
  aibo.push(look, said)
  await chat.fill('이 이슈를 다시 살펴봐 줘')
  const asked = await response(instructions, () => chat.press('Enter'))
  assert.deepEqual(asked.request().postDataJSON().subject, { kind: 'issue', id: row.id })
  assert(told[1].includes(lookingAt))
  assert(!told[1].includes('handed this over'))

  const link = page.locator('[data-result=issue]').last()
  async function backTo() {
    await page.keyboard.press('Escape')
    await expect(detail).toBeHidden()
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  }
  await backTo()
  // A reload comes back to the same issue and the same conversation.
  await page.reload()
  await expect(link).toBeAttached()
  await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  assert.equal((await api(ws + '/issues/' + row.id)).stateId, row.stateId)
})

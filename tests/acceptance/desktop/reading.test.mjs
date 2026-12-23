import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { transcript, desktop } from './fixture.mjs'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'

transcript.open = true

test('A file handed over waits for the owner, shares one selected excerpt and only one, then respects a refusal', async (t) => {
  const body = '운영 회의는 청록 회의실에서 열려요.'
  const elsewhere = '언급하지 않은 다른 파일'
  // The issue Aibo shows once it has read what was handed over.
  let show
  const { asked } = await standIn(t, {
    answer: ({ messages }) => {
      const last = messages.at(-1)
      if (show && last.role === 'user') return { calls: [{ name: 'open', args: { thing: show } }] }
      show = undefined
      const request = messages.findLast((message) => message.role === 'user').content
      return { text: request.includes(body) ? '청록 회의실로 오시면 돼요.' : '알겠어요.' }
    }
  })
  const { page, field, api, root, ws, button } = await desktop(t)
  const panel = page.getByTestId('right-amadeus-panel')
  const input = field('아이보에게 질문')
  const path = ws + '/assistant/read-access'
  await api(root + '/board', { cardType: 'material', payload: { title: '다른 자료', text: elsewhere } })
  async function attach(name) {
    await panel.drop({
      files: {
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from(name + ': ' + body + '\npassword=dont_forward\n인증번호 １２３ ４５６')
      }
    })
    await expect(button(name + ' 참조 해제')).toBeVisible()
    await input.fill('여기에는 어느 방으로 오라고 되어 있지?')
    await input.press('Enter')
    await expect(button('이번 요청만 허용')).toBeVisible()
    await expect(panel).toContainText('stand-in')
  }
  const sent = (name) => JSON.stringify(asked.map((r) => r.messages)).includes(name + ': ' + body)
  const issue = await api(root + '/issues', { title: '운영 회의' })
  await attach('우편물.txt')
  assert.equal(asked.length, 0)
  // Walking to the question with the keyboard is not going on to something else:
  // the answer still shows what it found.
  show = issue.issueKey
  const consent = button('이번 요청만 허용')
  await expect(input).toBeFocused()
  for (let i = 0; i < 16 && !(await consent.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Shift+Tab')
  await expect(consent).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', issue.id)
  await expect(panel).toContainText('청록 회의실로 오시면 돼요.')
  assert.ok(sent('우편물.txt'))
  assert.equal((await api(path)).controls.file, 'ask')
  // Change the source in another window while the first-use sheet is open.
  await attach('폐기본.txt')
  const removed = (await api(root + '/board')).find(
    (c) => c.personal && c.payload.title === '폐기본.txt'
  )
  assert.ok(removed)
  await api(root + '/board/trash', { items: [{ id: removed.id, revision: removed.revision }] })
  await button('이번 요청만 허용').click()
  await expect.poll(() => asked.length).toBe(3)
  await expect(panel).toContainText('알겠어요.')
  assert.ok(!sent('폐기본.txt'))
  await attach('초대장.txt')
  await button('계속 차단').click()
  await expect.poll(() => asked.length).toBe(4)
  assert.equal((await api(path)).controls.file, 'deny')
  assert.ok(!sent('초대장.txt'))
  const all = JSON.stringify(asked.map((r) => r.messages))
  assert.ok(!all.includes(elsewhere) && !all.includes('dont_forward') && !all.includes('４５６'))
  assert.ok(!JSON.stringify(await api(root + '/conversation')).includes(body))
  assert.equal((await api(root + '/board')).filter((c) => c.personal).length, 2)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { desktop } from './fixture.mjs'

test('keep pending input per terminal session through switch, close and Undo without sending it', async (t) => {
  const { page, api, root, field, button, freeTab, response, tab } = await desktop(t)
  const sessions = ['A', 'B'].map((title) => ({ id: randomUUID(), title: '단말 ' + title }))
  let sent = 0
  await page.route('**/terminal/sessions**', (r) => {
    if (r.request().method() !== 'GET') sent++
    return r.fulfill({
      json: r.request().url().endsWith('sessions') ? sessions : { text: '', cursor: '0' }
    })
  })
  await freeTab('터미널')
  async function choose(i) {
    const target = sessions[i]
    await response(root + '/tabs', () => field('터미널 세션').selectOption(target.id), 'PUT')
    await tab(target.title).waitFor()
  }
  const input = field('명령 입력')
  await choose(0)
  await input.fill('pending A')
  await choose(1)
  assert.equal(await input.inputValue(), '')
  await input.fill('pending B')
  await response(root + '/tabs', () => page.keyboard.press('Control+w'), 'PUT')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await response(root + '/tabs', () => button('실행 취소').click(), 'PUT')
  assert.equal(await input.inputValue(), 'pending B')
  await choose(0)
  assert.equal(await input.inputValue(), 'pending A')
  await input.clear()
  await choose(1)
  assert.equal(await input.inputValue(), 'pending B')
  await choose(0)
  assert.equal(await input.inputValue(), '')
  assert.equal(sent, 0)
  assert.deepEqual(await api(root + '/board'), [])
})

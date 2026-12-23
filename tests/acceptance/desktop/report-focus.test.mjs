import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

test('Work session · a delayed board spotlight preserves Enter on the focused report link', async (t) => {
  const actions = [
    { name: 'work', args: { action: 'start', source: 'selection' } },
    { name: 'work', args: { action: 'status', source: 'latest' } }
  ]
  const companion = assistant(
    {},
    async () => '# 교정\n\n시안 전달',
    async () => actions.shift()
  )
  const { page, active, field, note, api, root, response, tab } = await desktop(t, undefined, {
    companion
  })
  const composer = field('아이보에게 질문')
  async function ask(text) {
    await composer.fill(text)
    return (await response(root + '/instructions', () => composer.press('Enter'))).json()
  }
  const card = (id) => active.locator('article[data-card-id="' + id + '"]')
  const source = await note('원고', '표지 검토')
  await card(source.id).press('Space')
  const start = await ask('교정을 시작해 줘')
  const reports = page.locator('.d-message [data-result=report]')
  const article = active.locator('article[data-report="' + start.links[0].id + '"]:visible')
  await response(root + '/tabs', () => reports.click(), 'PUT')
  await expect(article).toBeVisible()
  await page.reload()
  await expect(article).toBeVisible()
  await expect(reports).toHaveCount(1)
  await page.setViewportSize({ width: 820, height: 600 })
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  await expect(card(start.anchorId)).toBeVisible()

  // Acquire focus as soon as the reply renders, before the board's next layout.
  await page.getByRole('log').evaluate((log) => {
    const watch = new MutationObserver(() => {
      const links = log.querySelectorAll('[data-result=report]')
      if (links.length !== 2) return
      watch.disconnect()
      links[1].focus()
    })
    watch.observe(log, { childList: true, subtree: true })
  })
  const status = await ask('진행 상황을 알려 줘')
  assert.equal(status.links[0].id, start.links[0].id)
  await expect(card(start.anchorId)).toHaveAttribute('data-spotlight', '')
  await expect(reports.last()).toBeFocused()
  await response(root + '/tabs', () => page.keyboard.press('Enter'), 'PUT')
  await expect(article).toBeVisible()
  const { tabs, activeTabId } = await api(root + '/tabs')
  const opened = tabs.filter((row) => row.resourceId === start.links[0].id)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].id, activeTabId)
  assert.equal(opened[0].anchorId, start.anchorId)

  // Explicit navigation should still transfer keyboard focus to the card.
  await page.getByRole('button', { name: '세션 보기', exact: true }).last().press('Enter')
  await expect(card(start.anchorId)).toBeFocused()
})

test('An automatic file reveal preserves a focused result link, Enter still navigates to the card', async (t) => {
  const go = Promise.withResolvers()
  const ready = Promise.withResolvers()
  let opening = false
  const companion = assistant(
    {},
    async () => assert.fail('A link does not need the file contents'),
    async (_, turn) => {
      if (!opening) {
        opening = true
        return { name: 'files', args: { action: 'list' } }
      }
      ready.resolve()
      await go.promise
      await turn.execute({ name: 'files', args: { action: 'open', index: 1 } })
      return { name: 'reply', text: '찾았어요.' }
    }
  )
  const { page, active, field, root, response } = await desktop(t, undefined, { companion })
  const file = { name: '배경.txt', mimeType: 'text/plain', buffer: Buffer.from('시안') }
  await response(root + '/files', () => active.locator('.d-board').drop({ files: file }))
  const card = active.getByRole('article', { name: file.name })
  await expect(card).toBeVisible()
  const input = field('아이보에게 질문')
  async function ask(text) {
    await input.fill(text)
    return (await response(root + '/instructions', () => input.press('Enter'))).json()
  }
  await ask('자료 목록')
  const first = page.locator('.d-message [data-result=board]').first()
  await expect(first).toBeVisible()
  const pending = ask('첫 번째 자료로 안내해 줘')
  try {
    await Promise.race([ready.promise, pending.then(() => assert.fail('Missing file call'))])
    await first.focus()
    await expect(first).toBeFocused()
  } finally {
    go.resolve()
  }
  await pending
  await expect(card).toHaveAttribute('data-spotlight', '')
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card).toBeFocused()
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

/** A report card as an earlier version left it on the canvas. */
async function reportCard({ api, ctx, ws, id }, title, text) {
  const me = await api('/api/auth/me')
  const actor = { ...me, workspaceId: ws.split('/').at(-1), role: 'owner' }
  const payload = { title, text, summary: text.slice(0, 360), artifactType: 'document' }
  const card = await insertCard(ctx.db, actor, id, { cardType: 'artifact', payload })
  await announceCard(ctx, actor, card)
  return card
}

const open = (thing) => ({ calls: [{ name: 'open', args: { thing } }] })

test('An automatic reveal preserves a focused result link, Enter still opens what the link names', async (t) => {
  const aibo = []
  const env = await desktop(t, undefined, { aibo })
  const { page, active, field, note, api, root, response, tab } = env
  const report = await reportCard(env, '교정 결과', '# 교정\n\n시안 전달')
  const source = await note('원고', '표지 검토')
  const card = active.locator('article[data-card-id="' + source.id + '"]')
  const input = field('아이보에게 질문')
  async function ask(text) {
    await input.fill(text)
    return (await response(root + '/instructions', () => input.press('Enter'))).json()
  }
  aibo.push(open('교정 결과'), { text: '교정 결과를 열었어요.' })
  await ask('교정 결과를 열어 줘')
  const article = active.locator('article[data-report="' + report.id + '"]:visible')
  await expect(article).toBeVisible()
  await page.reload()
  await expect(article).toBeVisible()
  await page.setViewportSize({ width: 820, height: 600 })
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')

  const ready = Promise.withResolvers()
  const go = Promise.withResolvers()
  aibo.push(
    async () => {
      ready.resolve()
      await go.promise
      return open('원고')
    },
    { text: '원고를 보여 드려요.' }
  )
  const link = page.locator('.d-message [data-result=report]').first()
  await expect(link).toBeVisible()
  const pending = ask('원고를 보여 줘')
  try {
    await Promise.race([ready.promise, pending.then(() => assert.fail('Answered too soon'))])
    await link.focus()
  } finally {
    go.resolve()
  }
  await pending
  await expect(card).toHaveAttribute('data-spotlight', '')
  await expect(link).toBeFocused()
  await response(root + '/tabs', () => page.keyboard.press('Enter'), 'PUT')
  await expect(article).toBeVisible()
  const { tabs, activeTabId } = await api(root + '/tabs')
  const opened = tabs.filter((row) => row.resourceId === report.id)
  assert.deepEqual(
    opened.map((row) => row.id),
    [activeTabId]
  )

  // Explicit navigation still moves keyboard focus to the card.
  await page.locator('.d-message [data-result=board]').last().press('Enter')
  await expect(card).toBeFocused()
})

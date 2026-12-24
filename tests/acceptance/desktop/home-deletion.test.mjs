import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { desktop } from './fixture.mjs'

test('Home · pointer and keyboard remove immediately, undo, reload, recover from a refused delete', async (t) => {
  const { page, active, api, root, response, button, note } = await desktop(t)
  await page.setViewportSize({ width: 1180, height: 720 })
  const a = await note('업무 메모', '허용된 프로젝트 자료')
  const card = (id) => active.locator('article[data-card-id="' + id + '"]')
  const item = card(a.id)
  await item.hover()
  const path = root + '/board/trash'
  let resume
  const wait = new Promise((resolve) => {
    resume = resolve
  })
  await page.route(
    '**/board/trash',
    async (route) => {
      await wait
      await route.continue()
    },
    { times: 1 }
  )
  const sent = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'POST')
  try {
    await item.getByRole('button', { name: '홈에서 삭제' }).click()
    await expect(item).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    assert.equal((await api(root + '/board')).length, 1)
  } finally {
    resume()
  }
  assert.equal((await sent).status(), 200)
  await response(path, () => button('실행 취소').click())
  await expect(item).toBeVisible()
  await item.focus()
  await response(path, () => page.keyboard.press('Delete'))
  await expect(item).toHaveCount(0)
  await page.reload()
  await active.locator('editor-host').waitFor({ state: 'attached' })
  await expect(item).toHaveCount(0)
  const trashed = await api(path)
  assert.equal(trashed.length, 1)
  assert.equal(trashed[0].id, a.id)
  await button('문서함').click()
  await button('휴지통').click()
  await response(path, () => button('업무 메모 홈에 복원').click())
  await button('문서함 닫기').click()
  await expect(item).toBeVisible()
  assert.deepEqual(await api(path), [])
  const b = await note('삭제 충돌', '다른 화면에서 변경됨')
  await page.route('**/board/trash', (r) => r.fulfill({ status: 409, json: { error: 'stale_card' } }), {
    times: 1
  })
  const refused = page.waitForResponse((r) => r.status() === 409 && r.url().endsWith(path))
  await card(b.id).focus()
  await page.keyboard.press('Backspace')
  await refused
  await expect(card(b.id)).toBeVisible()
  assert.ok((await api(root + '/board')).some((c) => c.id === b.id))
})
test('Home · mixed selection shares document recovery and never eats a key inside a text field', async (t) => {
  const { page, active, field, api, root, response, button, note } = await desktop(t)
  const a = await note('중간 결과', '버전 하나')
  const doc = await api(root + '/documents', { title: '회의록', initialText: '첫 회의' })
  const card = (id) => active.locator('article[data-card-id="' + id + '"]')
  await expect(card(doc.id)).toBeVisible()
  await card(a.id).press('Space')
  await card(doc.id).press('Shift+Space')
  await expect(active.locator('[data-selected][data-card-id]')).toHaveCount(2)
  await button('메모').click()
  await field('메모 내용').fill('자료')
  await field('메모 내용').press('Backspace')
  await expect(field('메모 내용')).toHaveValue('자')
  await field('메모 내용').press('Escape')
  await expect(card(a.id)).toBeVisible()
  const path = root + '/board/trash'
  await response(path, () => card(doc.id).press('Delete'))
  await expect(active.locator('[data-card-id]')).toHaveCount(0)
  await expect(page.getByText(/참조된 보드 오브젝트/)).toHaveCount(0)
  await response(path, () => button('실행 취소').click())
  await expect(card(doc.id)).toBeVisible()
  await expect(card(a.id)).toBeVisible()
  assert.equal((await api(root + '/documents/' + doc.id)).plainText, '첫 회의')
})

test('the tab of something in the trash says so, brings it back, or closes', async (t) => {
  const { active, api, ctx, ws, id: p, root, response, tab } = await desktop(t)
  const actor = { ...(await api('/api/auth/me')), workspaceId: ws.split('/').at(-1), role: 'owner' }
  const payload = { title: '점검 기록', text: '# 점검 기록\n\n이상 없음', artifactType: 'document' }
  const made = await insertCard(ctx.db, actor, p, { cardType: 'artifact', payload })
  await announceCard(ctx, actor, made)
  const { id } = made
  await active.getByRole('article', { name: '점검 기록' }).getByRole('button', { name: /미리보기/ }).click() // prettier-ignore
  const surface = active.getByRole('tabpanel', { name: '점검 기록' })
  await expect(surface).toContainText('이상 없음')
  const path = root + '/board/trash'
  // Somebody else puts it there, while it is open here.
  async function discard() {
    const { revision } = (await api(root + '/board')).find((card) => card.id === id)
    await api(path, { items: [{ id, revision }] })
    await expect(surface).toContainText('휴지통에 있어요.')
  }
  await discard()
  await response(path, () => surface.getByRole('button', { name: '복원' }).click())
  await expect(surface).toContainText('이상 없음')
  await discard()
  await surface.getByRole('button', { name: '탭 닫기' }).click()
  await expect(tab('점검 기록')).toHaveCount(0)
})

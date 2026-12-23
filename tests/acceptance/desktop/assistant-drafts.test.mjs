import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { installAssistant } from '../../../apps/core/src/assistant/index.ts'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { membership } from '../../../apps/core/src/security/identity.ts'
import { checkShell, desktop } from './fixture.mjs'

// Only the assistant's initial report is seeded. The desktop uses its normal
// session, card viewer, conflict handling and project document editor.
async function fixture(t) {
  let ctx
  const host = await desktop(t, undefined, {
    companion: async (c) => {
      ctx = c
      await installAssistant(c)
    }
  })
  const { api, root, id, ws, active, response } = host
  const actor = await membership(ctx.db, await api('/api/auth/me'), ws.split('/').at(-1), true, id)
  const issue = await api(root + '/issues', { title: '발표 근거' })
  const sources = [{ kind: 'issue', title: '발표 근거', id: issue.id }]
  async function open(title, draft = true, personal = true) {
    const card = await insertCard(ctx.db, actor, id, {
      cardType: 'artifact',
      personal,
      payload: {
        artifactType: 'document',
        title,
        text: '# 첫 장\n\n시작',
        draft,
        basis: 'project',
        sources: personal ? sources : []
      }
    })
    await announceCard(ctx, actor, card)
    const preview = active
      .getByRole('article', { name: title, exact: true })
      .getByRole('button', { name: /미리보기/ })
    await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
    await active.locator('article[data-report="' + card.id + '"]').waitFor()
    return { card, path: root + '/drafts/' + card.id }
  }
  return { ...host, open, sources }
}

test('T3.2 · edit a private draft, cancel sharing, confirm scope, reopen the independent native document', async (t) => {
  const { page, api, root, open, sources, button, field, response } = await fixture(t)
  const { card, path } = await open('회의 초안')
  await checkShell(page)
  assert.equal((await api(root + '/board')).length, 1)
  await page.setViewportSize({ width: 600, height: 400 })
  await button('초안 편집').press('Enter')
  const body = field('초안 본문')
  await expect(body).toBeFocused()
  await field('초안 제목').fill('회의 발표')
  const text = '# 첫 장\n\n결정한 내용\n\n## 다음 장\n\n남은 일정'
  await body.fill(text)
  await response(path, () => body.press('Control+s'), 'PUT')
  const article = page.locator('article[data-report="' + card.id + '"]')
  await expect(article).toContainText('결정한 내용')
  await expect(article.getByTitle('원본 이슈 보기')).toContainText('발표 근거')
  await button('초안 공유').click()
  const scope = page.getByRole('region', { name: '공유 범위 확인' })
  await expect(scope).toContainText('기록실')
  await expect(scope).toContainText('게스트')
  await expect(scope).not.toContainText('발표 근거')
  await expect(scope).toContainText('결정한 내용')
  await page.keyboard.press('Escape')
  await expect(article).toBeVisible()
  assert.deepEqual(await api(root + '/documents'), [])
  await page.reload()
  await expect(article).toContainText('결정한 내용')
  await button('초안 공유').press('Enter')
  const confirm = button('새 문서로 공유')
  await expect(confirm).toBeInViewport()
  await expect(scope.getByRole('button', { name: '취소' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm).toBeFocused()
  const result = await response(path + '/share', () => page.keyboard.press('Enter'))
  const { id } = await result.json()
  const link = page.getByRole('link', { name: '공유 문서 열기' })
  await expect(link).toBeVisible()
  await expect(button('초안 공유')).toHaveCount(0)
  await expect(article.getByTitle('원본 이슈 보기')).toBeVisible()
  const saved = (await api(root + '/board')).find((c) => c.id === card.id)
  assert.equal(saved.personal, true)
  assert.deepEqual(saved.payload.sources, sources)
  assert.equal(saved.payload.text, text)
  assert.equal((await api(root + '/documents')).length, 1)
  // The signs became real headings.
  assert.equal(
    (await api(root + '/documents/' + id)).plainText,
    '첫 장\n결정한 내용\n다음 장\n남은 일정'
  )
  await page.setViewportSize({ width: 1280, height: 800 })
  await link.click()
  await expect(field('문서 제목')).toHaveValue('회의 발표', { timeout: 15000 })
  await expect(page.locator('.dp-page:visible editor-host')).toContainText('결정한 내용')
})

test('stale revision keeps both texts available, ordinary reports stay read-only', async (t) => {
  const { page, api, root, open, button, field, response, tab } = await fixture(t)
  const { card, path } = await open('발표 초안')
  await button('초안 편집').click()
  const body = field('초안 본문')
  await body.fill('내가 작성 중인 초안')
  await api(
    path,
    { revision: card.revision, title: '발표 초안', text: '다른 창에서 저장한 내용' },
    'PUT'
  )
  await expect(page.getByRole('alert').filter({ hasText: '내 편집' })).toBeVisible()
  await expect(body).toHaveValue('내가 작성 중인 초안')
  await expect(button('초안 저장')).toBeDisabled()
  await page.getByText('최신본과 비교', { exact: true }).click()
  await expect(page.locator('.d-draft-note pre')).toHaveText('다른 창에서 저장한 내용')
  await button('최신본을 기준으로 내 편집 계속').click()
  await expect(body).toHaveValue('내가 작성 중인 초안')
  await body.fill('두 원고를 검토한 결과')
  await response(path, () => button('초안 저장').click(), 'PUT')
  await expect(page.locator('article[data-report="' + card.id + '"]')).toContainText(
    '두 원고를 검토한 결과'
  )
  const [saved] = await api(root + '/board')
  assert.equal(saved.payload.previousText, '다른 창에서 저장한 내용')
  for (const [name, draft, personal] of [
    ['일반 보고서', false, true],
    ['공동 보고서', true, false]
  ]) {
    await tab('보드').click()
    await open(name, draft, personal)
    await expect(button('초안 편집')).toHaveCount(0)
    await expect(button('초안 공유')).toHaveCount(0)
  }
})

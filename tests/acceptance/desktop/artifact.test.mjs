import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { checkDefinition } from '../../../apps/core/src/apps/checks.ts'
import { announceCard, insertCard } from '../../../apps/core/src/desk/board.ts'
import { membership } from '../../../apps/core/src/security/identity.ts'
import { checkShell, desktop } from './fixture.mjs'

/** A card as an earlier version of Aibo left it on the home of the project. */
async function left({ ctx, api, ws, id }, payload, personal = false) {
  const actor = await membership(ctx.db, await api('/api/auth/me'), ws.split('/').at(-1), true, id)
  const card = await insertCard(ctx.db, actor, id, {
    cardType: 'artifact',
    payload: { summary: payload.text?.slice(0, 360), ...payload },
    personal
  })
  await announceCard(ctx, actor, card)
  return card
}

test('Saved documents and subtitles reopen as text in file tabs without promotion', async (t) => {
  const examples = [
    ['document', '회의록', '  첫 줄\n<script>문자 그대로</script>\n마지막 줄\n'],
    ['subtitle', '장면.srt', '1\n00:00:01,000 --> 00:00:02,000\n안녕하세요.\n']
  ]
  const env = await desktop(t)
  const { page, active, tab, api, response, root } = env
  for (const [artifactType, title, text] of examples) await left(env, { artifactType, title, text })
  await page.reload()
  await page.getByTitle('기록실', { exact: true }).click()
  for (const [artifactType, title, text] of examples) {
    const card = active.getByRole('article', { name: title })
    const preview = card.getByRole('button', { name: /미리보기/ })
    await preview.waitFor()
    assert.equal(await card.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
    await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
    const space = await api(root + '/tabs')
    const current = space.tabs.find((v) => v.id === space.activeTabId)
    assert.equal(current.kind, 'file')
    const saved = (await api(root + '/board')).find((c) => c.payload.title === title)
    assert.equal(current.resourceId, saved.id)
    assert.equal(saved.payload.artifactType, artifactType)
    const shown = active.locator('.d-view:visible')
    if (artifactType === 'subtitle') assert.equal(await shown.locator('pre').textContent(), text)
    else {
      await expect(shown).toContainText('<script>문자 그대로</script>')
      assert.equal(await shown.locator('script').count(), 0)
    }
    await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  }
  await checkShell(page)
})

test('A private draft an earlier version left opens to read and to copy, and stays private', async (t) => {
  const env = await desktop(t)
  const { page, active, button, root, api, response } = env
  const text = '# 첫 장\n\n시작'
  const issue = await api(root + '/issues', { title: '발표 근거' })
  const sources = [{ kind: 'issue', title: issue.title, id: issue.id }]
  const card = await left(
    env,
    { artifactType: 'document', title: '회의 초안', text, draft: true, basis: 'project', sources },
    true
  )
  const preview = active
    .getByRole('article', { name: '회의 초안' })
    .getByRole('button', { name: /미리보기/ })
  await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
  const article = page.locator('article[data-report="' + card.id + '"]')
  await expect(article).toContainText('시작')
  const evidence = article.locator('.d-evidence')
  await expect(evidence).toContainText('나만 보기')
  await expect(evidence).toContainText('발표 근거')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: /복사/ }).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
  await expect(button('초안 편집')).toHaveCount(0)
  await expect(button('초안 공유')).toHaveCount(0)
  assert.deepEqual(await api(root + '/documents'), [])
})

test('A scheduled tool previews its manifest and becomes an app. A changed one only previews', async (t) => {
  const env = await desktop(t)
  const { page, active, button, dialog, root, ws, frame, api, response, tab } = env
  await page.setViewportSize({ width: 600, height: 400 })
  const path = ws + '/apps/catalog'
  assert.equal((await fetch(new URL(path, page.url()))).status, 401)
  assert.deepEqual(await api(path), [])
  const { manifest } = checkDefinition('progress', '작업 점검', '0 9 * * 1-5')
  await page.route(
    (url) => url.pathname === path,
    (route) => route.fulfill({ status: 503, json: {} })
  )
  const card = await left(env, { artifactType: 'tool', title: '작업 점검', manifest })
  await button('다시 시도').waitFor()
  const article = active.getByRole('article', { name: '작업 점검' })
  await article.getByRole('button', { name: /미리보기/ }).waitFor()
  // Until the catalogue answers, nothing can be made an app.
  assert.equal(await article.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
  await page.unrouteAll({ behavior: 'wait' })
  await button('다시 시도').click()
  await article.getByRole('button', { name: '전역 앱 승격' }).waitFor()
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(await api(ws + '/apps'), [])
  await response(root + '/tabs', () => article.getByRole('button', { name: /미리보기/ }).click(), 'PUT')
  assert.deepEqual(JSON.parse(await active.locator('.d-view:visible pre').textContent()), manifest)
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  const [changed] = await Promise.all([frame('app:changed'), button('전역 앱 승격').press('Enter')])
  const [app] = await api(ws + '/apps')
  assert.equal(app.id, changed.appId)
  assert.deepEqual(app.manifest, manifest)

  // Valid schema, unregistered implementation. It must stay previewable only.
  const altered = { ...manifest, entrypoint: './other.ts' }
  await api(
    root + '/board',
    { cardType: 'artifact', payload: { title: '복사본', manifest: altered } },
    'POST',
    400
  )
  await page.route('**' + root + '/board', async (route) => {
    const res = await route.fetch()
    const json = await res.json()
    await route.fulfill({
      response: res,
      json: [
        ...json,
        { ...card, id: 'legacy', x: 20, y: 350, payload: { title: '복사본', manifest: altered } }
      ]
    })
  })
  await page.reload()
  const copy = active.getByRole('article', { name: '복사본' })
  await copy.getByRole('button', { name: /미리보기/ }).waitFor()
  assert.equal(await copy.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
})

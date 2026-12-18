import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkShell, desktop } from './fixture.mjs'

const create = '보드에 산출물 만들기'

test('T3.2 · saved documents and subtitles reopen as text in file tabs without promotion', async (t) => {
  const { page, button, field, active, tab, api, response, root } = await desktop(t)
  const examples = [
    ['document', '회의록', '  첫 줄\n<script>문자 그대로</script>\n마지막 줄\n'],
    ['subtitle', '장면.srt', '1\n00:00:01,000 --> 00:00:02,000\n안녕하세요.\n']
  ]
  for (const [kind, title, text] of examples) {
    await button('산출물').press('Enter')
    await page.getByRole('combobox', { name: '산출물 종류' }).selectOption(kind)
    await field('제목').fill(title)
    await field('내용').fill(text)
    const saved = await response(root + '/board', () => button(create).press('Enter'))
    assert.equal((await saved.json()).cardType, 'artifact')
    await active.getByRole('article', { name: title }).waitFor()
  }
  await page.reload()
  await page.getByTitle('기록실', { exact: true }).click()
  const cards = await api(root + '/board')
  assert.equal(cards.length, examples.length)
  for (const [kind, title, text] of examples) {
    const saved = cards.find((c) => c.payload.title === title)
    assert.equal(saved.payload.artifactType, kind)
    assert.equal(saved.payload.text, text)
    assert.ok(!('manifest' in saved.payload))
    const card = active.getByRole('article', { name: title })
    const preview = card.getByRole('button', { name: /미리보기/ })
    await preview.waitFor()
    assert.equal(await card.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
    await response(root + '/tabs', () => preview.press('Enter'), 'PUT')
    const space = await api(root + '/tabs')
    const current = space.tabs.find((v) => v.id === space.activeTabId)
    assert.equal(current.kind, 'file')
    assert.equal(current.resourceId, saved.id)
    assert.equal(await active.locator('.d-view:visible pre').textContent(), text)
    await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  }
  await checkShell(page)
})

test('T5.1 · session catalog, trusted default, manifest preview and real promotion', async (t) => {
  const { page, active, button, dialog, root, ws, frame, api, response, tab } = await desktop(t)
  const path = ws + '/apps/catalog'
  assert.equal((await fetch(new URL(path, page.url()))).status, 401)
  const catalog = await response(path, () => button('산출물').click(), 'GET')
  const tools = await catalog.json()
  assert.equal(tools.length, 1)
  const [watchdog] = tools
  assert.equal(watchdog.id, 'api-cost-watchdog')
  await dialog.getByRole('combobox', { name: '등록된 도구' }).waitFor()
  assert.equal(await dialog.getByRole('combobox', { name: '등록된 도구' }).inputValue(), watchdog.id)
  await dialog.getByText(/5분마다/).waitFor()
  await dialog
    .getByText(watchdog.mcpTools.map((tool) => tool.description).join(' · '), { exact: true })
    .waitFor()
  await dialog.getByText('매니페스트 보기').press('Enter')
  assert.deepEqual(JSON.parse(await dialog.locator('details[open] pre').textContent()), watchdog)
  const saved = await response(root + '/board', () => button(create).click())
  const card = await saved.json()
  assert.deepEqual(card.payload.manifest, watchdog)
  assert.deepEqual(await api(ws + '/apps'), [])
  const article = active.getByRole('article', { name: watchdog.name })
  await response(root + '/tabs', () => article.getByRole('button', { name: /미리보기/ }).click(), 'PUT')
  assert.deepEqual(JSON.parse(await active.locator('.d-view:visible pre').textContent()), watchdog)
  await response(root + '/tabs', () => tab('보드').click(), 'PUT')
  const [changed] = await Promise.all([frame('app:changed'), button('전역 앱 승격').press('Enter')])
  const [app] = await api(ws + '/apps')
  assert.equal(app.id, changed.appId)
  assert.deepEqual(app.manifest, watchdog)

  // Valid schema, unregistered implementation. It must stay previewable only.
  const altered = { ...watchdog, entrypoint: './other.ts' }
  await api(root + '/board', { cardType: 'artifact', payload: { title: '복사본', manifest: altered } })
  const copy = active.getByRole('article', { name: '복사본' })
  await copy.getByRole('button', { name: /미리보기/ }).waitFor()
  assert.equal(await copy.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
})

test('catalog retry and selection of a second tool from a simulated catalog', async (t) => {
  const { page, ws, root, button, dialog, response, api } = await desktop(t)
  const path = ws + '/apps/catalog'
  const [watchdog] = await api(path)
  const probe = {
    ...watchdog,
    id: 'probe',
    name: '진행률 점검',
    schedule: '*/3 * * * *',
    entrypoint: './probe.mjs',
    mcpTools: [{ name: 'inspect', description: '남은 항목 확인' }],
    mobileSheet: { widgets: [] }
  }
  await page.route('**' + path, (route) => route.fulfill({ json: [watchdog, probe] }))
  await page.route('**' + path, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await button('산출물').click()
  await button('다시 시도').click()
  await dialog.getByRole('combobox', { name: '등록된 도구' }).selectOption({ label: probe.name })
  await dialog.getByText(/3분마다/).waitFor()
  await dialog.getByText('남은 항목 확인', { exact: true }).waitFor()
  const saved = await response(root + '/board', () => button(create).click())
  assert.deepEqual((await saved.json()).payload.manifest, probe)
  assert.deepEqual(await api(ws + '/apps'), [])
})

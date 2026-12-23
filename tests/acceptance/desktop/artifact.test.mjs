import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { checkShell, desktop } from './fixture.mjs'

/** @param {import('../../../apps/core/src/assistant/toolkit.ts').Arguments<'artifact'>[]} script */
function companion(script) {
  return assistant(
    {},
    async () => null,
    async () => {
      const args = script.shift()
      assert.ok(args, 'Unexpected assistant turn')
      return { name: 'artifact', args }
    }
  )
}

async function ask(page, root, response, text) {
  const input = page.getByLabel('아이보에게 질문', { exact: true })
  await input.fill(text)
  const result = await response(root + '/instructions', () => input.press('Enter'))
  assert.match((await result.json()).text, /보드에 저장/)
}

test('T3.2 · saved documents and subtitles reopen as text in file tabs without promotion', async (t) => {
  const examples = [
    ['document', '회의록', '  첫 줄\n<script>문자 그대로</script>\n마지막 줄\n'],
    ['subtitle', '장면.srt', '1\n00:00:01,000 --> 00:00:02,000\n안녕하세요.\n']
  ]
  const { page, active, tab, api, response, root } = await desktop(t, undefined, {
    companion: companion(examples.map(([kind, title, body]) => ({ kind, title, body })))
  })
  for (const [kind, title, text] of examples) {
    await ask(
      page,
      root,
      response,
      '“' +
        title +
        '” ' +
        (kind === 'document' ? '문서' : '자막') +
        '를 만들어 줘\n```\n' +
        text +
        '\n```'
    )
    const saved = (await api(root + '/board')).find((c) => c.payload.title === title)
    assert.equal(saved.cardType, 'artifact')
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

test('T5.1 · agent-created tool, empty start, saved manifest preview and real promotion', async (t) => {
  const { page, active, button, dialog, root, ws, frame, api, response, tab } = await desktop(
    t,
    undefined,
    {
      companion: companion([
        { kind: 'tool', title: '오늘 사용량', metric: 'spend', cron: '*/5 * * * *' }
      ])
    }
  )
  const path = ws + '/apps/catalog'
  assert.equal((await fetch(new URL(path, page.url()))).status, 401)
  assert.deepEqual(await api(path), [])
  await ask(page, root, response, '5분마다 API 지출을 확인하는 “오늘 사용량” 도구를 만들어 줘')
  const tools = await api(path)
  assert.equal(tools.length, 1)
  const [watchdog] = tools
  assert.equal(watchdog.id, 'api-cost-watchdog')
  assert.equal(watchdog.name, '오늘 사용량')
  assert.equal(watchdog.schedule, '*/5 * * * *')
  assert.equal(await dialog.count(), 0)
  const [card] = await api(root + '/board')
  assert.equal(card.payload.summary, watchdog.mcpTools.map((t) => t.description).join(' · '))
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

test('the agent can build a different scheduled tool, a transient policy lookup failure blocks promotion until retry', async (t) => {
  const { page, ws, root, button, active, response, api } = await desktop(t, undefined, {
    companion: companion([{ kind: 'tool', title: '작업 점검', metric: 'progress', cron: '0 9 * * 1-5' }])
  })
  await page.setViewportSize({ width: 600, height: 400 })
  const path = ws + '/apps/catalog'
  await page.route(
    (url) => url.pathname === path,
    (route) => route.fulfill({ status: 503, json: {} })
  )
  await ask(
    page,
    root,
    response,
    '평일 오전 9시마다 이슈 완료율을 확인하는 “작업 점검” 도구를 만들어 줘'
  )
  await button('다시 시도').waitFor()
  const article = active.getByRole('article', { name: '작업 점검' })
  await article.getByRole('button', { name: /미리보기/ }).waitFor()
  assert.equal(await article.getByRole('button', { name: '전역 앱 승격' }).count(), 0)
  await page.unrouteAll({ behavior: 'wait' })
  await button('다시 시도').click()
  await article.getByRole('button', { name: '전역 앱 승격' }).waitFor()
  const [probe] = await api(path)
  assert.equal(probe.schedule, '0 9 * * 1-5')
  assert.equal(probe.name, '작업 점검')
  assert.notEqual(probe.id, 'api-cost-watchdog')
  assert.deepEqual((await api(root + '/board'))[0].payload.manifest, probe)
  assert.deepEqual(await api(ws + '/apps'), [])
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { desktop } from './fixture.mjs'

const synth = async () => assert.fail('No synthesis is needed')
const recent = { name: 'navigate', args: { view: 'recent' } }
const issue = { name: 'create', args: { resource: 'issue', name: '책등 교정 확인' } }
const documentAction = { name: 'create', args: { resource: 'document', name: '인쇄 일정' } }
const final = { name: 'reply', text: '확인을 마쳤어요.' }

async function scenario(t, ...turns) {
  const scriptedPlanner = async (_, turn) => turns.shift()(turn)
  const env = await desktop(t, undefined, { companion: assistant({}, synth, scriptedPlanner) })
  const { page, field, button, response, root } = env
  const input = field('아이보에게 질문')
  const pending = page.getByRole('status', { name: '생각하고 있어요' })
  const working = page.locator('[data-aibo-working]')
  async function ask(text, pointer = false) {
    await input.fill(text)
    return response(root + '/instructions', () =>
      pointer ? button('질문 전송').click() : input.press('Enter')
    )
  }
  async function finish(response) {
    const result = await response.json()
    await expect(pending).toHaveCount(0)
    await expect(working).toHaveCount(0)
    return result
  }
  t.after(() => assert.equal(turns.length, 0))
  return { ...env, input, pending, working, ask, finish }
}

test('600×400 · one issue stays outlined while work continues, release and both receipts leave its editor intact', async (t) => {
  const release = Promise.withResolvers()
  const finishTurn = Promise.withResolvers()
  const env = await scenario(
    t,
    async (turn) => {
      await turn.execute(issue)
      await turn.execute({ name: 'speak', args: { text: '교정지를 확인하고 있어요.' } })
      await release.promise
      await turn.execute({ name: 'release', args: {} })
      await finishTurn.promise
      return final
    },
    () => recent
  )
  const { page, api, root, frame, ask, finish, pending, working, button } = env
  await page.setViewportSize({ width: 600, height: 400 })
  const detail = page.locator('.pl-detail:visible')
  await page.evaluate(() => {
    window.addEventListener('aibo:look', (e) => {
      if (e.detail.held) performance.mark('held')
    })
    window.addEventListener('aibo:look-away', () => performance.mark('released'))
  })
  try {
    const response = await ask('교정 작업을 등록해 줘')
    await expect(working).toBeInViewport()
    const rows = await api(root + '/issues')
    assert.equal(rows.length, 1)
    const [row] = rows
    assert.equal(row.title, issue.args.name)
    await expect(working).toHaveAttribute('data-aibo-issue', row.id)
    const editor = await detail.elementHandle()
    // Start the clock only after the editor is actually visible. The planner
    // cannot release it or send either receipt until the DOM checks pass.
    const start = await page.evaluate(() => performance.now())
    await page.waitForFunction((start) => performance.now() - start > 2500, start)
    await expect(pending).toBeVisible()
    assert.ok(
      await editor.evaluate(
        (node) =>
          node.isConnected &&
          node.hasAttribute('data-aibo-working') &&
          getComputedStyle(node).outlineStyle === 'solid' &&
          getComputedStyle(node).outlineWidth === '2px'
      )
    )
    release.resolve()
    await expect(working).toHaveCount(0)
    await expect(pending).toBeVisible()
    const spotlight = frame('aibo:spotlight')
    finishTurn.resolve()
    const result = await finish(response)
    const spot = await spotlight
    assert.equal(spot.requestId, result.id)
    assert.equal(spot.tabId, 'issues')
    assert.equal(spot.blockId, row.id)
    assert.equal(result.reveal, true)
    assert.equal(result.links[0].id, row.id)
    const frames = (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).type)
    assert.deepEqual(frames, ['show', 'speak', 'release', 'result'])
    assert.deepEqual(
      await page.evaluate(() =>
        ['held', 'released'].map((name) => performance.getEntriesByName(name).length)
      ),
      [1, 1]
    )
    assert.ok(await editor.evaluate((node) => node.isConnected && !node.hasAttribute('data-aibo-guide')))
    await button('상세 닫기').click()
    await expect(detail).toHaveCount(0)
    const again = await finish(await ask('다시 보여 줘', true))
    assert.notEqual(again.id, result.id)
    await expect(detail).toHaveAttribute('data-aibo-issue', row.id)
  } finally {
    release.resolve()
    finishTurn.resolve()
  }
})

test('A new target during work opens immediately. The saved report and heading remain in a single file tab', async (t) => {
  const next = Promise.withResolvers()
  const complete = Promise.withResolvers()
  const { page, api, root, ask, finish, working, frame, tab } = await scenario(
    t,
    async (turn) => {
      await turn.execute({ name: 'navigate', args: { view: 'inbox' } })
      await next.promise
      await turn.execute({
        name: 'present',
        args: {
          title: '인쇄 기록',
          markdown: '# 인쇄 기록\n\n## 판형\n\n국판\n\n## 용지\n\n미색'
        }
      })
      await complete.promise
      return final
    },
    () => ({ name: 'reopen', args: { target: 'visible', section: 2 } }),
    () => recent
  )
  try {
    const response = await ask('일정과 기록을 함께 확인해 줘', true)
    await expect(working).toHaveAttribute('data-section', 'inbox')
    next.resolve()
    await expect(working).toHaveAttribute('data-report', /.+/)
    const [saved] = await api(root + '/board')
    assert.ok(saved.personal)
    await expect(working).toHaveAttribute('data-report', saved.id)
    const article = page.locator('article[data-report="' + saved.id + '"]:visible')
    const original = await article.elementHandle()
    const spotlight = frame('aibo:spotlight')
    complete.resolve()
    const result = await finish(response)
    const spot = await spotlight
    assert.equal(spot.requestId, result.id)
    assert.equal(spot.tabId, 'board')
    assert.equal(spot.blockId, saved.id)
    await expect(article).toBeVisible()
    assert.ok(await original.evaluate((node) => node.isConnected))
    const section = await finish(await ask('두 번째 항목을 열어 줘'))
    assert.equal(section.links[0].heading, '용지')
    await expect(article.locator('h2').last()).toBeFocused()
    await tab('보드').click()
    await finish(await ask('거기로 돌아가 줘'))
    await expect(article.locator('h2').last()).toBeFocused()
    assert.equal(
      (await api(root + '/tabs')).tabs.filter((item) => item.resourceId === saved.id).length,
      1
    )
  } finally {
    next.resolve()
    complete.resolve()
  }
})

for (const action of ['edit', 'scroll', 'switch']) {
  test('User keeps control after ' + action + ' and can still open the saved result', async (t) => {
    const complete = Promise.withResolvers()
    const { page, api, root, input, working, ask, finish } = await scenario(
      t,
      async (turn) => {
        await turn.execute(issue)
        await complete.promise
        return documentAction
      },
      () => recent
    )
    try {
      if (action === 'scroll') await page.setViewportSize({ width: 600, height: 400 })
      const response = await ask('교정 이슈와 일정을 확인해 줘')
      await expect(working).toHaveAttribute('data-aibo-issue', /.+/)
      if (action === 'edit') await input.fill('다음 질문의 초안')
      if (action === 'scroll') {
        const grid = working.locator('.pl-detail-grid')
        const scrollTop = () => page.locator('.pl-detail-grid').evaluate((el) => el.scrollTop)
        await grid.hover()
        const before = await scrollTop()
        await page.mouse.wheel(0, 300)
        await expect.poll(scrollTop).toBeGreaterThan(before)
      }
      if (action === 'switch') await page.getByTestId('nav-inbox').click()
      await expect(working).toHaveCount(0)
      complete.resolve()
      const result = await finish(response)
      const [doc] = await api(root + '/documents')
      assert.equal(result.links[0].id, doc.id)
      await expect(page.locator('[data-active-document]')).toHaveCount(0)
      if (action === 'edit') await expect(input).toHaveValue('다음 질문의 초안')
      await expect(page.locator('.d-global')).toHaveAttribute(
        'data-section',
        action === 'switch' ? 'inbox' : 'issues'
      )
      await finish(await ask('방금 문서로 이동해 줘'))
      await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', doc.id)
    } finally {
      complete.resolve()
    }
  })
}

test('A second request owns the view even while the first is still outstanding', async (t) => {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const inbox = { name: 'navigate', args: { view: 'inbox' } }
  const { page, working, ask, finish, root, api } = await scenario(
    t,
    async (turn) => {
      await turn.execute(inbox)
      await first.promise
      return documentAction
    },
    async (turn) => {
      await turn.execute(issue)
      await second.promise
      return final
    },
    () => inbox,
    () => recent
  )
  try {
    const old = await ask('먼저 일정 문서를 준비해 줘')
    await expect(working).toHaveAttribute('data-section', 'inbox')
    const sent = page.waitForRequest((r) => new URL(r.url()).pathname === root + '/instructions')
    const newer = ask('지금은 교정 이슈를 확인해 줘')
    await sent
    first.resolve()
    const result = await old.json()
    const [doc] = await api(root + '/documents')
    assert.equal(result.links[0].id, doc.id)
    const response = await newer
    await expect(working).toHaveAttribute('data-aibo-issue', /.+/)
    const [row] = await api(root + '/issues')
    await expect(working).toHaveAttribute('data-aibo-issue', row.id)
    assert.equal(await page.locator('[data-active-document]').count(), 0)
    second.resolve()
    const answer = await finish(response)
    assert.notEqual(result.id, answer.id)
    assert.equal(answer.links[0].id, row.id)
    await finish(await ask('받은 편지함으로 돌아가 줘'))
    await expect(page.locator('.d-global')).toHaveAttribute('data-section', 'inbox')
    await page.getByTestId('nav-issues').click()
    await finish(await ask('방금 보던 화면으로 돌아가 줘'))
    await expect(page.locator('.d-global')).toHaveAttribute('data-section', 'inbox')
  } finally {
    first.resolve()
    second.resolve()
  }
})

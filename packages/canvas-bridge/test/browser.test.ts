import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'

test('T3.2 · BlockSuite board', async (t) => {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: fileURLToPath(new URL('fixture.ts', import.meta.url)),
        output: { inlineDynamicImports: true }
      }
    }
  })
  if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one browser bundle')
  const chunk = result.output.find((f) => f.type === 'chunk' && f.isEntry)
  assert(chunk && chunk.type === 'chunk')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 800, height: 560 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.setDefaultTimeout(3500)
  await page.route('**/*', (route) =>
    route.request().url() === 'http://127.0.0.1/'
      ? route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="ko"><body style="margin:0"><main style="height:100vh"></main></body></html>'
        })
      : route.abort()
  )
  await page.goto('http://127.0.0.1/')
  await page.addScriptTag({ type: 'module', content: chunk.code })
  assert.deepEqual(errors, [])
  await page.evaluate(() => window.fixture.start())
  assert.deepEqual(errors, [])
  assert.equal(await page.locator('article').count(), 5)
  const card = (id: string) => page.locator('[data-card-id="' + id + '"]')
  const ask = page.getByRole('button', { name: /아마데우스에 묻기/ })
  const drag = async (x: number, y: number, x2: number, y2: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x2, y2, { steps: 8 })
    await page.mouse.up()
  }
  const spotlight = () =>
    page.evaluate(() =>
      window.fixture.board.receive({
        type: 'aibo:spotlight',
        projectId: 'sample',
        tabId: 'board',
        blockId: 'result',
        durationMs: 2500
      })
    )
  await t.test(
    'two real Gfx selections → ask → simulated Core spotlight and focus for 2500 ms',
    async () => {
      const native = page.locator('editor-host')
      assert.deepEqual(
        await native.evaluate((el) =>
          (
            el as HTMLElement & { store: { root: { children: { flavour: string }[] } } }
          ).store.root.children.map((m) => m.flavour)
        ),
        ['aibo:material', 'aibo:material', 'aibo:live_ref', 'aibo:anchor', 'aibo:artifact']
      )
      assert.equal(await page.locator('input,[role=checkbox]').count(), 0)
      await drag(30, 60, 680, 268)
      assert.equal(await page.locator('[data-selected]').count(), 2)
      assert.deepEqual(
        await native.evaluate((el) =>
          (el as HTMLElement & { selection: { value: { type: string }[] } }).selection.value.map(
            (s) => s.type
          )
        ),
        ['surface', 'surface']
      )
      await ask.click()
      assert.deepEqual(await page.evaluate(() => window.fixture.events), [
        {
          type: 'canvas:selection_changed',
          projectId: 'sample',
          blockIds: ['alpha', 'beta'],
          summaries: ['첫 번째 자료', '두 번째 자료']
        },
        { type: 'canvas:ask_amadeus', projectId: 'sample', blockIds: ['alpha', 'beta'] }
      ])
      assert.ok((await card('result').boundingBox())!.y > 560)
      await card('result').evaluate((el) => {
        let start = 0
        const observer = new MutationObserver(() => {
          if (el.hasAttribute('data-spotlight')) start = performance.now()
          else {
            el.setAttribute('data-observed-ms', String(performance.now() - start))
            observer.disconnect()
          }
        })
        observer.observe(el, { attributes: true, attributeFilter: ['data-spotlight'] })
      })
      await spotlight()
      const lit = page.locator('[data-spotlight]')
      await lit.waitFor()
      assert.equal(await lit.getAttribute('data-card-id'), 'result')
      assert.ok(
        await lit.evaluate(
          (el) =>
            el.matches(':focus') &&
            el.getBoundingClientRect().bottom <= innerHeight &&
            el.getBoundingClientRect().right <= innerWidth
        )
      )
      await lit.waitFor({ state: 'detached', timeout: 4000 })
      const duration = Number(await card('result').getAttribute('data-observed-ms'))
      assert.ok(duration >= 2480 && duration < 2900)
      t.diagnostic('Spotlight observed for ' + Math.round(duration) + ' ms')
      await card('result').getByRole('button', { name: '전역 앱 승격' }).click()
      assert.deepEqual(await page.evaluate(() => window.fixture.events.at(-1)), {
        type: 'canvas:promote_artifact',
        projectId: 'sample',
        blockId: 'result'
      })
      await card('result')
        .getByRole('button', { name: /미리보기/ })
        .click()
      assert.equal(await page.evaluate(() => window.fixture.opened.at(-1)?.id), 'result')
    }
  )
  await t.test('shift selection, group movement, anchor tabs and live reference opening', async () => {
    await page.evaluate(() => window.fixture.start())
    await card('alpha').click()
    await card('beta').click({ modifiers: ['Shift'] })
    assert.equal(await page.locator('[data-selected]').count(), 2)
    await drag(90, 120, 110, 130)
    assert.deepEqual(
      await page.evaluate(() =>
        window.fixture.changes.map((list) => list.slice(0, 2).map((c) => [c.id, c.x, c.y]))
      ),
      [
        [
          ['alpha', 80, 90],
          ['beta', 400, 90]
        ]
      ]
    )
    await card('alpha').click({ modifiers: ['Shift'] })
    assert.deepEqual(await page.evaluate(() => window.fixture.events.at(-1)), {
      type: 'canvas:selection_changed',
      projectId: 'sample',
      blockIds: ['beta'],
      summaries: ['두 번째 자료']
    })
    await card('session').hover()
    assert.equal(await page.evaluate(() => window.fixture.highlights.at(-1)), 'run')
    await page.mouse.move(15, 280)
    assert.equal(await page.evaluate(() => window.fixture.highlights.at(-1)), null)
    await page.evaluate(() => window.fixture.board.highlightAnchor('run'))
    assert.equal(await page.locator('[data-highlight]').getAttribute('data-card-id'), 'session')
    await page.evaluate(() => window.fixture.board.highlightAnchor(null))
    assert.equal(await page.locator('[data-highlight]').count(), 0)
    await card('session').getByText('관련 탭 닫기').click()
    assert.deepEqual(await page.evaluate(() => window.fixture.closed), ['run'])
    await card('issue').click()
    assert.equal(await page.evaluate(() => window.fixture.opened.at(-1)?.payload.refId), 'issue-1')
  })
  await t.test(
    'project filtering, insert upsert, server replacement and inert payloads without echo',
    async () => {
      await page.evaluate(async () => {
        const f = window.fixture
        await f.start()
        const event = {
          type: 'aibo:insert_card',
          cardType: 'live_ref',
          payload: { id: 'new', title: '초안', status: 'started' }
        } as const
        f.board.receive({ ...event, projectId: 'other' })
        f.board.receive({
          type: 'aibo:spotlight',
          projectId: 'other',
          tabId: 'board',
          blockId: 'alpha',
          durationMs: 2500
        })
      })
      assert.equal(await page.locator('article').count(), 5)
      assert.equal(await page.locator('[data-spotlight]').count(), 0)
      await page.evaluate(() => {
        const board = window.fixture.board
        for (const status of ['started', 'completed'])
          board.receive({
            projectId: 'sample',
            type: 'aibo:insert_card',
            cardType: 'live_ref',
            payload: { blockId: 'new', title: '<iframe></iframe>', url: 'javascript:alert(1)', status }
          })
      })
      await card('new').getByText('완료').waitFor()
      assert.equal(await page.locator('article').count(), 6)
      assert.equal(await page.locator('iframe').count(), 0)
      await card('new').getByRole('button').click()
      assert.deepEqual(await page.evaluate(() => window.fixture.opened), [])
      await page.evaluate(() => {
        const { board, cards } = window.fixture
        board.setCards([
          { ...cards[3], payload: { ...cards[3].payload, status: 'waiting_approval' } },
          cards[1],
          { ...cards[0], projectId: 'other' }
        ])
      })
      await card('session').getByText('승인 대기').waitFor()
      assert.deepEqual(
        await page.locator('article').evaluateAll((els) => els.map((el) => el.dataset.cardId)),
        ['session', 'beta']
      )
      assert.equal(await page.getByText('관련 탭 닫기').count(), 0)
      assert.deepEqual(await page.evaluate(() => [window.fixture.changes, window.fixture.events]), [
        [],
        []
      ])
    }
  )
  await t.test('server refresh cancels a pending move and prunes stale selections', async () => {
    await page.evaluate(() => window.fixture.start())
    await card('alpha').focus()
    await page.keyboard.press('Space')
    assert.equal(await ask.isVisible(), true)
    await page.mouse.move(150, 120)
    await page.mouse.down()
    await page.mouse.move(230, 180, { steps: 3 })
    await page.evaluate(() => {
      const { board, cards } = window.fixture
      board.setCards(cards.slice(1))
    })
    await page.mouse.up()
    await card('alpha').waitFor({ state: 'detached' })
    assert.equal(await ask.isVisible(), false)
    assert.equal(await page.evaluate(() => window.fixture.events.length), 1)
    assert.equal(await page.evaluate(() => window.fixture.changes.length), 0)
    await page.evaluate(() => {
      const { board } = window.fixture
      board.receive({
        type: 'aibo:insert_card',
        projectId: 'sample',
        cardType: 'anchor',
        payload: {
          id: 'new-run',
          x: -240,
          y: -20,
          payload: { anchorId: 'second', title: '새 세션', status: 'waiting_2fa' }
        }
      })
      board.receive({
        type: 'aibo:spotlight',
        projectId: 'sample',
        tabId: 'board',
        blockId: 'new-run',
        durationMs: 2500
      })
    })
    await page.locator('[data-spotlight]').getByText('2단계 인증 대기').waitFor()
    assert.equal(await page.evaluate(() => window.fixture.events.length), 1)
    assert.equal(await page.evaluate(() => window.fixture.changes.length), 0)
  })
  await t.test(
    'read-only page and edgeless view accept server data but suppress local writes',
    async () => {
      for (const mode of ['edgeless', 'page'] as const) {
        await page.evaluate((mode) => window.fixture.start({ mode, readOnly: true }), mode)
        assert.equal(
          await page
            .locator('editor-host')
            .evaluate((el) => (el as HTMLElement & { store: { readonly: boolean } }).store.readonly),
          true
        )
        await drag(30, 60, 680, 268)
        await card('alpha').click()
        await card('beta').click({ modifiers: ['Shift'] })
        await page.keyboard.press('Space')
        await drag(120, 105, 150, 110)
        assert.equal(
          await page.locator('[data-selected],[data-action=promote],[data-action=close]').count(),
          0
        )
        assert.equal(await ask.isVisible(), false)
        await page.evaluate(() =>
          window.fixture.board.receive({
            type: 'aibo:insert_card',
            projectId: 'sample',
            cardType: 'material',
            payload: { id: 'more', title: '추가 자료' }
          })
        )
        await card('more').waitFor()
        assert.deepEqual(
          await page.evaluate(() => [
            window.fixture.changes,
            window.fixture.events,
            window.fixture.closed
          ]),
          [[], [], []]
        )
        if (mode === 'page') {
          await page.setViewportSize({ width: 360, height: 640 })
          const boxes = await page
            .locator('article')
            .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
          assert.ok(boxes.every((box, i) => box.right <= 360 && (!i || box.top > boxes[i - 1].bottom)))
        }
      }
    }
  )
  await page.evaluate(() => {
    window.fixture.board.destroy()
    window.fixture.board.destroy()
    window.fixture.board.setCards(window.fixture.cards)
  })
  assert.equal(await page.locator('editor-host').count(), 0)
  assert.deepEqual(errors, [])
})

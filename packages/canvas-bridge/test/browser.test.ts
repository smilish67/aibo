import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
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
  const ask = page.getByRole('button', { name: /아이보에게 묻기/ })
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
  await t.test(
    'a research grows, never takes a card out of the hand, folds and opens again',
    async () => {
      const draw = (state: string, branches: object[], text?: string) =>
        page.evaluate(
          ([state, branches, text]) => {
            const { board, cards } = window.fixture
            const map = { state, branches }
            const research = {
              projectId: 'sample',
              id: 'research',
              cardType: 'material' as const,
              x: 60,
              y: 520,
              width: 700,
              height: 420,
              payload: JSON.parse(JSON.stringify({ title: '어느 쪽이 나을까', map, text }))
            }
            board.setCards([...cards, research])
          },
          [state, branches, text] as const
        )
      const search = { kind: 'search', label: '요금 비교' }
      const going = { id: 'b1', title: '국내', state: 'looking', way: [search], sources: [] }
      const waiting = { id: 'b2', title: '해외', state: 'waiting', way: [], sources: [] }
      await page.evaluate(() => window.fixture.start())
      await draw('looking', [going, waiting])
      const map = card('research')
      await map.getByText('보고 있어요').waitFor()
      assert.equal(await map.locator('.branch').count(), 2)

      // Another step arrives while the person carries a card.
      const before = (await card('alpha').boundingBox())!
      await page.mouse.move(before.x + 100, before.y + 100)
      await page.mouse.down()
      await page.mouse.move(before.x + 130, before.y + 110, { steps: 4 })
      await draw('looking', [
        { ...going, way: [search, { kind: 'note', label: '생각보다 비싸네' }] },
        waiting
      ])
      await map.getByText('생각보다 비싸네').waitFor()
      await page.mouse.move(before.x + 160, before.y + 120, { steps: 4 })
      await page.mouse.up()
      assert.equal(Math.round((await card('alpha').boundingBox())!.x - before.x), 60)

      const found = {
        ...going,
        state: 'found',
        found: '국내가 싸다\n\n- [근거](https://one.example/a)',
        sources: [{ url: 'https://one.example/a', title: '요금표' }],
        kept: true,
        why: '심사가 짧다'
      }
      const dug = { id: 'b3', parent: 'b1', title: '세부', state: 'failed', way: [], sources: [] }
      await draw(
        'done',
        [found, { ...found, id: 'b2', title: '해외', kept: false, why: '비싸다' }, dug],
        '**국내**로 가요.'
      )
      await map.getByText('로 가요.').waitFor()
      assert.equal(await map.locator('.branch').count(), 0)
      const fold = map.getByRole('button', { name: '조사 과정' })
      await fold.click()
      assert.equal(await map.locator('.branch').count(), 3)
      assert.equal(await map.locator('.under .branch').count(), 1)
      await map.getByText('뺐어요').waitFor()
      await map.getByText('비싸다').waitFor()
      const evidence = map.locator('summary').first()
      await evidence.focus()
      await page.keyboard.press('Enter')
      await map.getByRole('button', { name: '요금표' }).first().click()
      await map.getByRole('button', { name: '더 파고들기' }).first().click()
      assert.deepEqual(await page.evaluate(() => window.fixture.links), [
        { kind: 'page', url: 'https://one.example/a' },
        { kind: 'say', text: '“어느 쪽이 나을까” 조사에서 “국내” 쪽을 더 파고들어 줘.' }
      ])
      // A finding of one line is not worth a page of its own.
      await draw(
        'done',
        [
          { ...found, found: '국내가 싸다' },
          { ...found, id: 'b2' }
        ],
        '**국내**로 가요.'
      )
      const takeOut = map.getByRole('button', { name: '문서로 꺼내기' })
      await map.locator('summary').nth(1).click()
      await expect(map.getByRole('button', { name: '더 파고들기' })).toHaveCount(2)
      await expect(takeOut).toHaveCount(1)
      await takeOut.click()
      assert.deepEqual(await page.evaluate(() => window.fixture.links.at(-1)), {
        kind: 'lift',
        branch: 'b2',
        card: 'research'
      })
      await map.getByRole('button', { name: '접기' }).click()
      assert.equal(await map.locator('.branch').count(), 0)

      // Whoever may only read sees what was found and can change nothing.
      await page.evaluate(() => window.fixture.start({ readOnly: true }))
      await draw('done', [found], '**국내**로 가요.')
      await fold.click()
      await map.locator('summary').click()
      await expect(takeOut).toHaveCount(0)
      await expect(map.getByRole('button', { name: '더 파고들기' })).toHaveCount(0)
    }
  )
  await t.test('documents and memos are drawn as text, and only web addresses act', async () => {
    await page.setViewportSize({ width: 800, height: 560 })
    const text = [
      '# 엔진 비교',
      '',
      '결론은 **유지** [근거](https://example.org/a) [나쁜 주소](javascript:alert(1))',
      '',
      '## 진행',
      '- [x] 재기',
      '- [ ] 듣기',
      '',
      '| 엔진 | 첫말 |',
      '| --- | --- |',
      '| A | 0.3초 |',
      '',
      '<img src=x onerror=alert(1)>'
    ].join('\n')
    await page.evaluate(async (text) => {
      await window.fixture.start({
        cards: [
          {
            projectId: 'sample',
            id: 'doc',
            cardType: 'material',
            x: 20,
            y: 20,
            width: 400,
            height: 500,
            payload: {
              title: '엔진 비교',
              documentId: 'doc',
              text,
              sources: [{ url: 'https://example.org/a', title: '근거 페이지' }]
            }
          },
          {
            projectId: 'sample',
            id: 'long',
            cardType: 'material',
            x: 440,
            y: 20,
            width: 300,
            height: 160,
            payload: { title: '긴 글', text: '줄\n\n'.repeat(40) }
          }
        ]
      })
    }, text)
    const doc = card('doc')
    await doc.locator('h3', { hasText: '진행' }).waitFor()
    // The title is already the name of the card.
    assert.equal(await doc.locator('h3').count(), 1)
    assert.equal(await doc.locator('.task').count(), 2)
    assert.equal(await doc.locator('.task[data-done]').count(), 1)
    assert.equal(await doc.locator('td').count(), 2)
    assert.equal(await doc.locator('.md img').count(), 0)
    assert.match((await doc.locator('.md').textContent())!, /<img src=x/)
    assert.equal(await doc.locator('.link').count(), 1)
    await doc.locator('.link').click()
    await doc.locator('.pages button').click()
    assert.deepEqual(
      await page.evaluate(() => window.fixture.links),
      Array(2).fill({ kind: 'page', url: 'https://example.org/a' })
    )
    assert.notEqual(await doc.getAttribute('data-fits'), null)
    assert.equal(await card('long').getAttribute('data-fits'), null)
  })
  await t.test('a window holds a part of the app, which the board leaves alone', async () => {
    await page.setViewportSize({ width: 1000, height: 700 })
    const at = (id: string, x: number, payload: object) => ({
      projectId: 'sample',
      id,
      cardType: 'live_ref' as const,
      x,
      y: 60,
      width: 400,
      height: 260,
      payload: { refType: 'window', ...payload }
    })
    const image = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
    const cards = [
      at('shell', 40, { window: 'session', title: '시험 고치기', status: '일하는 중' }),
      at('far', 1500, { window: 'page', title: '먼 페이지' }),
      {
        ...at('photo', 480, {}),
        cardType: 'material' as const,
        width: 240,
        height: 160,
        payload: { title: '사진.png', image }
      }
    ]
    await page.evaluate(async (cards) => {
      await window.fixture.start({ cards })
      const inside = document.createElement('div')
      inside.slot = 'window-shell'
      inside.innerHTML =
        '<input aria-label="안쪽 입력"><button>안쪽 단추</button><p style="height:900px">긴 내용</p>'
      const icon = document.createElement('b')
      icon.slot = 'icon-shell'
      icon.textContent = '★'
      const tools = document.createElement('button')
      tools.slot = 'tools-shell'
      tools.textContent = '새로고침'
      tools.onclick = () => tools.toggleAttribute('data-pressed', true)
      window.fixture.board.host.append(inside, icon, tools)
    }, cards)
    const shell = card('shell')
    const input = page.getByLabel('안쪽 입력')
    assert.equal(await page.getByText('★').isVisible(), true)
    const box = (await input.boundingBox())!
    const own = (await shell.boundingBox())!
    assert(box.x >= own.x && box.y > own.y + 26 && box.y < own.y + own.height)

    // Until someone enters, its contents are a picture: a drag moves the card.
    await drag(own.x + 200, own.y + 150, own.x + 230, own.y + 170)
    let now = (await shell.boundingBox())!
    assert.deepEqual([now.x - own.x, now.y - own.y], [30, 20])
    assert.deepEqual(await page.evaluate(() => window.fixture.entered), [])
    assert((await page.evaluate(() => window.fixture.moves)) > 0)

    // A click enters. From then on pointer and keyboard belong to the contents.
    await page.mouse.click(now.x + 200, now.y + 150)
    assert.deepEqual(await page.evaluate(() => window.fixture.entered), ['shell'])
    await input.click()
    await page.keyboard.type('a b')
    await page.keyboard.press('Delete')
    assert.equal(await input.inputValue(), 'a b')
    const moved = await page.evaluate(() => window.fixture.changes.length)
    await drag(now.x + 60, now.y + 180, now.x + 160, now.y + 220)
    assert.equal(await page.locator('.band:not([hidden])').count(), 0)
    assert.equal(await page.evaluate(() => window.fixture.changes.length), moved)
    assert.deepEqual(await shell.boundingBox(), now)
    assert.equal(await page.locator('[data-selected]').count(), 1)
    // Zooming stays with the board, wherever the pointer is.
    await page.mouse.move(now.x + 60, now.y + 120)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -40)
    await page.keyboard.up('Control')
    const larger = (await shell.boundingBox())!
    assert(larger.width > now.width)
    await page.evaluate(() => window.fixture.board.zoom('reset'))
    await page.evaluate(() => window.fixture.board.enter(null))
    assert.equal(await shell.getAttribute('data-entered'), null)
    assert.equal(
      await shell.evaluate((el) => (el.getRootNode() as ShadowRoot).activeElement === el),
      true,
      'the keyboard is back on the card'
    )
    await page.getByRole('button', { name: '새로고침' }).click()
    assert.equal(await page.locator('[data-pressed]').count(), 1)

    // Its corner makes it larger, and never too small to use.
    now = (await shell.boundingBox())!
    await drag(now.x + now.width - 6, now.y + now.height - 6, now.x + 474, now.y + 314)
    const sized = (await shell.boundingBox())!
    assert.deepEqual([sized.width, sized.height], [480, 320])
    const last = () => page.evaluate(() => window.fixture.changes.at(-1)!.find((c) => c.id === 'shell')!)
    assert.deepEqual([(await last()).width, (await last()).height], [480, 320])
    await drag(sized.x + 474, sized.y + 314, sized.x + 10, sized.y + 10)
    assert.deepEqual([(await last()).width, (await last()).height], [320, 200])

    // Its name selects it as any card, and opens it in a tab.
    await shell.locator('strong').click()
    assert.equal(await shell.getAttribute('data-selected'), '')
    assert.equal(await page.evaluate(() => window.fixture.opened.length), 0)
    await shell.getByRole('button', { name: '탭으로 열기' }).click()
    assert.equal(await page.evaluate(() => window.fixture.opened.at(-1)?.id), 'shell')
    await shell.focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.fixture.entered.at(-1)), 'shell')

    const photo = card('photo')
    const picture = (await photo.boundingBox())!
    await page.mouse.dblclick(picture.x + picture.width / 2, picture.y + picture.height / 2)
    assert.equal(await page.evaluate(() => window.fixture.opened.at(-1)?.id), 'photo')
    assert.deepEqual(await page.evaluate(() => window.fixture.blanks), [], 'a card is no blank place')
    assert.equal(await photo.locator('img').count(), 1)
    assert.equal(await photo.locator('p').count(), 0)

    // A window further away comes to the person, whole.
    await page.evaluate(() => window.fixture.board.show('far'))
    const far = (await card('far').boundingBox())!
    assert(far.x >= 0 && far.x + far.width <= 1000 && far.y >= 0 && far.y + far.height <= 700)
    const place = await page.evaluate(({ x, y }) => window.fixture.board.at({ x, y }), {
      x: far.x,
      y: far.y
    })
    assert.deepEqual([Math.round(place.x), Math.round(place.y)], [1500, 60])
    await page.mouse.dblclick(far.x + 100, far.y + far.height + 60)
    const [blank] = await page.evaluate(() => window.fixture.blanks)
    assert.deepEqual([Math.round(blank.x), Math.round(blank.y)], [1600, 60 + 260 + 60])
  })
  await page.evaluate(() => {
    window.fixture.board.destroy()
    window.fixture.board.destroy()
    window.fixture.board.setCards(window.fixture.cards)
  })
  assert.equal(await page.locator('editor-host').count(), 0)
  assert.deepEqual(errors, [])
})

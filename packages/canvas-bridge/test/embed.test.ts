import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { readFile } from 'node:fs/promises'
import { transformWithEsbuild } from 'vite'
import { join } from 'node:path'
import * as Y from 'yjs'

const origin = 'http://127.0.0.1'
const card = 'aibo-page-card'
const inner = card + ' .aibo-document'
const expand = (p: Page) => p.getByRole('button', { name: '포함하여 편집' })
const collapse = (p: Page) => p.getByRole('button', { name: '카드로 보기' })
const bytes = (p: Page) => p.evaluate(() => Array.from(window.embed.parent.snapshot().data))
const insert = (p: Page) => p.evaluate(() => window.embed.parent.insertDocumentCard!('child'))
const counts = (p: Page) => p.evaluate(() => [window.embed.mounts, window.embed.aborts])
const capture = async (p: Page, name: string) => {
  if (process.env.AIBO_EDITOR_QA)
    await p.screenshot({
      path: join(process.env.AIBO_EDITOR_QA, 'embed-' + name + '.png'),
      animations: 'disabled'
    })
}
async function fixture(t: TestContext, browser: Browser, width = 1120, height = 768) {
  const p = await browser.newPage({ viewport: { width, height }, locale: 'ko-KR' })
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 180))
  })
  p.setDefaultTimeout(5000)
  const source = await readFile(new URL('embed-fixture.ts', import.meta.url), 'utf8')
  const { code } = await transformWithEsbuild(source, 'embed-fixture.ts', { target: 'es2022' })
  await p.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="ko"><meta charset="utf-8"><script type="importmap">{"imports":{"@aibo/words":"/words/src/index.ts","@aibo/words/test/page":"/words/test/page.ts"}}</script><body style="margin:0;color-scheme:dark"><main style="height:100dvh"></main><script type="module" src="/embed.js"></script></body></html>'
        })
      if (url.pathname === '/embed.js')
        return route.fulfill({ contentType: 'text/javascript', body: code })
      if (/^\/words\/(?:src|test)\/\w+\.ts$/.test(url.pathname)) {
        const file = new URL('../..' + url.pathname, import.meta.url)
        const words = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname)
        return route.fulfill({ contentType: 'text/javascript', body: words.code })
      }
      if (/^\/dist\/[\w.-]+\.js$/.test(url.pathname))
        return route.fulfill({
          contentType: 'text/javascript',
          body: await readFile(new URL('..' + url.pathname, import.meta.url))
        })
    }
    errors.push('Unexpected request')
    return route.abort()
  })
  t.after(async () => {
    try {
      assert.deepEqual(errors, [])
      assert.equal(await p.evaluate(() => window.embed.errors), 0)
    } finally {
      await p.close()
    }
  })
  await p.goto(origin)
  await p.waitForFunction(() => !!window.embed)
  return p
}

test('AF-31 · linked and synced BlockSuite documents', async (t) => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--disable-gpu'],
    executablePath: process.env.CHROMIUM_PATH
  })
  t.after(() => browser.close())
  await t.test(
    'one card · keyboard conversion, child input, formatting, isolated export and pointer return',
    async (t) => {
      const p = await fixture(t, browser)
      await p.locator('affine-paragraph').click()
      await insert(p)
      await expand(p).waitFor()
      await p.waitForFunction(() => document.activeElement?.className === 'aibo-card-switch')
      assert.equal(await p.locator(card).count(), 1)
      assert.deepEqual(await counts(p), [0, 0])
      await capture(p, 'card')
      await p.keyboard.press('Enter')
      await p.locator(inner + ' affine-paragraph').click()
      const snapshot = await bytes(p)
      const writes = await p.evaluate(() => window.embed.writes)
      // Moving across the outer editor while typing must not redirect Enter.
      await p.mouse.move(8, 12)
      await p.locator('affine-paragraph').first().hover()
      await p.keyboard.press('End')
      await p.keyboard.press('Enter')
      await p.keyboard.type('Edited child')
      await p.waitForFunction(() => window.embed.child?.snapshot().plainText.includes('Edited child'))
      assert.equal(await p.locator(inner + ' affine-paragraph').count(), 2)
      await p.keyboard.press('Shift+Home')
      const bold = p.locator(inner + ' .aibo-tools').getByRole('button', { name: '굵게' })
      await bold.click()
      await p.waitForFunction(async () =>
        (await window.embed.child?.markdown!())?.includes('**Edited child**')
      )
      await p.keyboard.press('Alt+F10')
      await p.waitForFunction(() => !!document.activeElement?.closest('aibo-page-card .aibo-tools'))
      assert.equal(await p.evaluate(() => window.embed.host.selection.value.length), 0)
      assert.equal(await p.evaluate(() => window.embed.writes), writes)
      assert.deepEqual(await bytes(p), snapshot)
      const doc = new Y.Doc()
      Y.applyUpdate(doc, Uint8Array.from(snapshot))
      const models = Array.from(doc.getMap<Y.Map<unknown>>('blocks').values())
      assert.equal(
        models.find((b) => b.get('sys:flavour') === 'affine:embed-synced-doc')?.get('prop:pageId'),
        'child'
      )
      assert.doesNotMatch(JSON.stringify(doc.toJSON()), /Child only|Edited child/)
      doc.destroy()
      const exports = await p.evaluate(async () => {
        const { parent } = window.embed
        return [
          parent.snapshot().plainText,
          await parent.html!(),
          await parent.markdown!(),
          await (await parent.exportFile!('markdown')).text()
        ]
      })
      for (const value of exports) {
        assert.match(value, /Outer only/)
        assert.doesNotMatch(value, /Child only|Edited child/)
      }
      for (const value of exports.slice(1)) assert.match(value, /연결된 페이지/)
      await capture(p, 'editor')
      await collapse(p).click()
      await expand(p).waitFor()
      assert.deepEqual(await counts(p), [1, 1])
      await expand(p).click()
      await p.waitForFunction(() => window.embed.child?.snapshot().plainText.includes('Edited child'))
      await p.getByRole('button', { name: '연결된 페이지' }).click()
      assert.equal(await p.evaluate(() => window.embed.opened), 'child')
      await p.evaluate(() => window.embed.parent.destroy())
      assert.deepEqual(await counts(p), [2, 2])
    }
  )
  await t.test(
    'missing, self, block / element / row links and nested or read-only hosts stay closed',
    async (t) => {
      const p = await fixture(t, browser)
      await p.evaluate(() => {
        const { add, parent } = window.embed
        parent.insertDocumentCard!('parent')
        parent.insertDocumentCard!('deleted')
        for (const synced of [true, false]) {
          add('parent', undefined, synced)
          add('deleted', undefined, synced)
          add('child', { mode: 'page', blockIds: ['p-0'] }, synced)
          add('child', { elementIds: ['shape'] }, synced)
          add('child', { databaseRowId: 'row' }, synced)
        }
      })
      await p.locator(card).last().waitFor()
      assert.equal(await p.locator(card).count(), 10)
      assert.equal((await expand(p).count()) + (await collapse(p).count()), 0)
      assert.deepEqual(await counts(p), [0, 0])
      await p.evaluate(() => window.embed.add())
      // It is opened once somebody can see it, and ten cards fill the window.
      await p.locator(card).last().scrollIntoViewIfNeeded()
      await p.locator(inner).waitFor()
      for (const mode of ['readOnly', 'nested', 'noHost'] as const) {
        await p.evaluate((m) => window.embed.restart(m), mode)
        await p.locator(card).first().waitFor()
        if (mode !== 'noHost') await insert(p)
        assert.equal(await p.locator(card).count(), 11)
        assert.equal((await expand(p).count()) + (await collapse(p).count()), 0)
        assert.equal(await p.locator(inner).count(), 0)
        if (mode === 'noHost') assert.equal(await p.locator(card + ' button').count(), 0)
        if (mode === 'readOnly') assert.equal(await p.locator('[contenteditable=true]').count(), 0)
      }
      assert.deepEqual(await counts(p), [1, 1])
    }
  )

  await t.test(
    'restore, revoke, hide tab, switch mode, remove, abort pending mount and retry',
    async (t) => {
      const p = await fixture(t, browser)
      await insert(p)
      await p.evaluate(() => {
        window.embed.fail = true
      })
      await expand(p).click()
      const retry = p.getByRole('button', { name: '다시 시도' })
      await retry.waitFor()
      assert.deepEqual(await counts(p), [1, 1])
      await p.evaluate(() => {
        window.embed.fail = false
      })
      await retry.click()
      await p.locator(inner).waitFor()
      await p.evaluate(() => window.embed.restart())
      await p.locator(inner).waitFor()
      await p.evaluate(() => window.embed.parent.setDocuments!([]))
      await p.getByText('접근할 수 없는 문서').waitFor()
      assert.deepEqual(await counts(p), [3, 3])
      await p.evaluate(() => window.embed.parent.setDocuments!([{ id: 'child', title: '다른 제목' }]))
      await p.locator(inner).waitFor()
      await p.locator('main').evaluate((el) => {
        el.setAttribute('hidden', '')
      })
      await p.locator('editor-host').waitFor({ state: 'detached' })
      assert.deepEqual(await counts(p), [4, 4])
      await p.locator('main').evaluate((el) => {
        el.removeAttribute('hidden')
      })
      await p.locator(inner).waitFor()
      await p.evaluate(() => window.embed.parent.setMode('edgeless'))
      await p.locator('affine-edgeless-root').waitFor()
      assert.deepEqual(await counts(p), [5, 5])
      await p.evaluate(() => window.embed.parent.setMode('page'))
      await p.locator(inner).waitFor()
      await p.evaluate(() => {
        const store = window.embed.host.store
        store.deleteBlock(store.getBlocksByFlavour('affine:embed-synced-doc')[0].model)
      })
      await p.locator(card).waitFor({ state: 'detached' })
      assert.deepEqual(await counts(p), [6, 6])
      await p.evaluate(() => {
        window.embed.pending = true
        window.embed.add()
      })
      await p.waitForFunction(() => window.embed.mounts === 7)
      await collapse(p).click()
      await expand(p).waitFor()
      assert.deepEqual(await counts(p), [7, 7])
    }
  )

  await t.test('340px pane, single target, keyboard toolbar undo and visibility', async (t) => {
    const p = await fixture(t, browser, 340, 800)
    await insert(p)
    await expand(p).click()
    await p.locator(inner + ' affine-paragraph').click()
    await p.keyboard.press('End')
    await p.keyboard.type('!')
    await p.waitForFunction(() => window.embed.child?.snapshot().plainText.endsWith('!'))
    await p.keyboard.press('Alt+F10')
    await p.keyboard.press('Enter')
    await p.waitForFunction(
      () => !window.embed.child?.snapshot().plainText.endsWith('!') && !!window.embed.child
    )
    assert.equal(await p.locator(inner).count(), 1)
    assert.equal(await p.locator(card).evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await capture(p, 'narrow')
    await p.evaluate(() => window.embed.parent.insertText('line\n'.repeat(60)))
    await p.locator('main > .aibo-document > .affine-page-viewport').evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await p.waitForFunction(() => window.embed.aborts === 1)
    await p.locator('main > .aibo-document > .affine-page-viewport').evaluate((el) => {
      el.scrollTop = 0
    })
    await p.locator(inner).waitFor()
    assert.deepEqual(await counts(p), [2, 1])
  })
  await t.test('only two live children, visible queue yields to user', async (t) => {
    const p = await fixture(t, browser, 1200, 1800)
    await p.evaluate(() => {
      for (let i = 0; i < 5; i++) window.embed.add()
    })
    await p.waitForFunction(() => window.embed.mounts === 2)
    await p.locator(inner).nth(1).waitFor()
    assert.equal(await p.locator(inner).count(), 2)
    await p.locator(card).nth(2).getByRole('button', { name: '문서 표시' }).click()
    await p.locator(card).nth(2).locator('.aibo-document').waitFor()
    assert.deepEqual(await counts(p), [3, 1])
    await p.evaluate(() => window.embed.parent.destroy())
    assert.deepEqual(await counts(p), [3, 3])
  })
  await t.test('a saved child-to-parent embed stays compact and outside the parent range', async (t) => {
    const p = await fixture(t, browser)
    await insert(p)
    await expand(p).click()
    await p.locator(inner + ' affine-paragraph').waitFor()
    await p.evaluate(() => {
      const { host, parent } = window.embed
      const child = host.querySelector<typeof host>('aibo-page-card editor-host')!
      child.store.addBlock('affine:embed-synced-doc', { pageId: 'parent' }, 'note')
      return parent.insertText('Tail')
    })
    await p.locator(inner + ' aibo-page-card').waitFor()
    assert.equal(await p.locator(inner + ' .aibo-card-switch').count(), 0)
    assert.deepEqual(await counts(p), [1, 0])
    const blocks = await p.evaluate(() => {
      const { host } = window.embed
      const nodes = host.querySelectorAll('affine-paragraph')
      const range = document.createRange()
      range.setStart(nodes[0], 0)
      range.setEndAfter(nodes[nodes.length - 1])
      return host.range
        .getSelectedBlockComponentsByRange(range, { mode: 'flat' })
        .map((el) => el.localName)
    })
    assert.deepEqual(blocks, ['affine-paragraph', 'aibo-page-card', 'affine-paragraph'])
  })
  await t.test('keyboard-only entry, child shortcut undo, then parent conversion undo', async (t) => {
    const p = await fixture(t, browser, 340, 800)
    await insert(p)
    await p.waitForFunction(() => document.activeElement?.className === 'aibo-card-switch')
    await p.keyboard.press('Enter')
    await p.locator(inner + ' affine-paragraph').waitFor()
    for (let n = 0; n < 18; n++) {
      if (await p.evaluate(() => document.activeElement?.matches('aibo-page-card affine-page-root')))
        break
      await p.keyboard.press('Tab')
    }
    assert.equal(
      await p.evaluate(() => document.activeElement?.matches('aibo-page-card affine-page-root')),
      true
    )
    await p.keyboard.press('End')
    await p.keyboard.type('!')
    await p.waitForFunction(() => window.embed.child?.snapshot().plainText.endsWith('!'))
    await p.keyboard.press('Control+z')
    await p.waitForFunction(
      () => !!window.embed.child && !window.embed.child.snapshot().plainText.endsWith('!')
    )
    assert.deepEqual(await counts(p), [1, 0])
    await p
      .locator('main > .aibo-document > .aibo-tools')
      .getByRole('button', { name: '실행 취소' })
      .click()
    await expand(p).waitFor()
    assert.deepEqual(await counts(p), [1, 1])
  })
})

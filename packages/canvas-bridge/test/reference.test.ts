import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { NativeStore as Store, NativeText as Text } from './reference-browser.ts'
import { editor, focus, highlighted, locations, slash, snapshot } from './reference-browser.ts'

test('AF-29 · production editor references', async (t) => {
  const p = await editor(t)

  await t.test('Keyboard link, pointer open, read-only scroll and transient highlight', async () => {
    assert.deepEqual(await locations(p), [])
    await p.evaluate(async () => {
      const f = window.editorFixture
      await f.start({
        documents: [{ id: 'two', title: '회의 요약' }],
        initialText: '본문\n'.repeat(60) + '결론',
        onOpenDocument: f.opened.push.bind(f.opened)
      })
    })
    await p.locator('affine-paragraph').last().click()
    await p.keyboard.press('End')
    await p.keyboard.type(' @', { delay: 60 })
    await p.locator('affine-linked-doc-popover').waitFor({ state: 'attached' })
    await p.waitForTimeout(180)
    await p.keyboard.press('Enter')
    await p.getByText('회의 요약', { exact: true }).first().click()
    assert.deepEqual(await p.evaluate(() => window.editorFixture.opened), ['two'])
    const [location] = await locations(p)
    assert.deepEqual(await locations(p), [
      { blockId: 'p-60', targetId: 'two', kind: 'block', preview: '결론 문서 참조' }
    ])
    await p.setViewportSize({ width: 390, height: 844 })
    await p.evaluate(() => {
      const f = window.editorFixture
      return f.start({
        snapshot: f.handle.snapshot().data,
        readOnly: true,
        documents: [{ id: 'two', title: '회의 요약' }]
      })
    })
    await p.locator('affine-paragraph').last().waitFor()
    assert.deepEqual(await locations(p), [location])
    const before = await snapshot(p)
    assert.equal(await focus(p, { ...location, blockId: 'p-0"] , main, [id="' }), false)
    assert.equal(await focus(p, { ...location, blockId: 'p-0' }), false)
    assert.equal(await focus(p, { ...location, targetId: 'other' }), false)
    assert.equal(await p.locator('.affine-page-viewport').evaluate((e) => e.scrollTop), 0)
    // Simulate only the host's backlink trigger. Both inputs call the public handle.
    await p.evaluate((location) => {
      const button = document.createElement('button')
      button.textContent = '출처'
      button.addEventListener('click', async () => {
        if (await window.editorFixture.handle.focusReference!(location))
          button.dataset.visits = String(Number(button.dataset.visits ?? 0) + 1)
      })
      document.querySelector('header')!.append(button)
    }, location)
    const trigger = p.getByRole('button', { name: '출처' })
    await trigger.focus()
    await p.keyboard.press('Enter')
    await p.locator('button[data-visits="1"]').waitFor()
    await highlighted(p, 'affine-paragraph:last-of-type', '390-paragraph')
    assert.ok((await p.locator('.affine-page-viewport').evaluate((e) => e.scrollTop)) > 0)
    await p.locator('.affine-page-viewport').evaluate((e) => e.scrollTo(0, 0))
    await trigger.click()
    await p.locator('button[data-visits="2"]').waitFor()
    assert.ok((await p.locator('.affine-page-viewport').evaluate((e) => e.scrollTop)) > 0)
    await trigger.evaluate((el) => el.remove())
    await p.waitForFunction(() => !document.getAnimations().some((a) => a.id === 'aibo-reference'))
    assert.deepEqual(await snapshot(p), before)
    assert.equal(await p.evaluate(() => window.editorFixture.changes), 0)
  })

  await t.test('Two distinct targets and a repeated reference in a native table', async () => {
    await p.setViewportSize({ width: 1366, height: 768 })
    await p.evaluate(() => window.editorFixture.start())
    await slash(p, 'table')
    const blockId = await p.locator('affine-table').evaluate((el) => {
      const { model } = el as HTMLElement & {
        model: { id: string; props: { cells: Record<string, { text: Text }> } }
      }
      const cells = Object.values(model.props.cells)
      for (const [i, id] of ['two', 'three', 'two', 'one'].entries()) {
        cells[i].text.insert('셀 ' + i + ' ', 0)
        cells[i].text.insert(' ', cells[i].text.length, {
          reference: { pageId: id, type: 'LinkedPage' }
        })
      }
      return model.id
    })
    const items = await locations(p)
    assert.deepEqual(
      items,
      ['two', 'three'].map((targetId, i) => ({
        targetId,
        blockId,
        kind: 'block',
        preview: '셀 ' + i + ' 문서 참조'
      }))
    )
    assert.deepEqual(await p.evaluate(() => window.editorFixture.handle.references!()), ['two', 'three'])
    assert.equal(await focus(p, items[1]), true)
    await highlighted(p, 'affine-table td:has-text("셀 1")', 'table')
    await p.evaluate(() => window.editorFixture.start())
    assert.equal(await focus(p, items[0]), false)
  })

  await t.test('Far edgeless-only note after mode switch, read-only and unmount', async () => {
    await p.evaluate(async () => {
      const f = window.editorFixture
      await f.start()
      const { store } = document.querySelector('main editor-host') as HTMLElement & { store: Store }
      const note = store.addBlock(
        'affine:note',
        { id: 'far', displayMode: 'edgeless', xywh: '[9000,4200,380,128]' },
        store.root!
      )
      const id = store.addBlock('affine:paragraph', { id: '한글.문단:1' }, note)
      const text = store.getBlock(id)!.model.text!
      text.insert('캔버스 기록 ', 0)
      text.insert(' ', text.length, { reference: { pageId: 'two', type: 'LinkedPage' } })
      await f.start({
        readOnly: true,
        snapshot: f.handle.snapshot().data,
        documents: [{ id: 'two', title: '회의 요약' }]
      })
    })
    const [item] = await locations(p)
    assert.deepEqual(item, {
      blockId: '한글.문단:1',
      targetId: 'two',
      kind: 'note',
      preview: '캔버스 기록 문서 참조'
    })
    assert.equal(await focus(p, item), false)
    await p.evaluate(() => window.editorFixture.mode('edgeless'))
    const before = await snapshot(p)
    assert.equal(await focus(p, item), true)
    await highlighted(p, 'affine-edgeless-note[data-block-id=far]', 'note')
    assert.deepEqual(await snapshot(p), before)
    assert.equal(await p.evaluate(() => window.editorFixture.changes), 0)
    await p.evaluate(() => window.editorFixture.handle.destroy())
    assert.equal(await focus(p, item), false)
  })

  await t.test('Simulated embed boundaries never read child documents or expose aliases', async () => {
    const result = await p.evaluate(async () => {
      const f = window.editorFixture
      await f.start()
      const { store } = document.querySelector('main editor-host') as HTMLElement & { store: Store }
      // This build does not register AF-31. Substitute two schema-shaped leaves
      // for this synchronous read only, without writing anything to Yjs.
      const root = store.root
      const leaves = ['linked', 'synced'].map((type, index) => ({
        flavour: 'affine:embed-' + type + '-doc',
        id: type,
        props: { pageId: 'page-' + index, title: 'private alias' },
        get children() {
          throw Error('Traversed transclusion')
        },
        get text() {
          throw Error('Read transcluded text')
        }
      }))
      Object.defineProperty(root, 'children', { configurable: true, value: leaves })
      try {
        return { ids: f.handle.references!(), items: f.handle.referenceLocations!() }
      } finally {
        Reflect.deleteProperty(root, 'children')
      }
    })
    assert.deepEqual(result.ids, ['page-0', 'page-1'])
    assert.deepEqual(
      result.items,
      ['linked', 'synced'].map((blockId, i) => ({
        blockId,
        targetId: 'page-' + i,
        kind: 'block',
        preview: '문서 참조'
      }))
    )
  })

  await t.test('UTF-16 and result bounds do not truncate the outgoing ID list', async () => {
    const result = await p.evaluate(async () => {
      const f = window.editorFixture
      await f.start()
      const { store } = document.querySelector('main editor-host') as HTMLElement & { store: Store }
      const text = store.getBlock('p-0')!.model.text!
      text.insert('가'.repeat(255) + '🍀', 0)
      text.yText.applyDelta([
        { retain: text.length },
        ...Array.from({ length: 501 }, (_, i) => ({
          insert: ' ',
          attributes: { reference: { pageId: 'doc-' + i, type: 'LinkedPage' } }
        }))
      ])
      const items = f.handle.referenceLocations!()
      const count = f.handle.references!().length
      f.handle.destroy()
      return { count, size: items.length, preview: items[0].preview }
    })
    assert.deepEqual(result, { count: 501, size: 500, preview: '가'.repeat(255) })
  })
})

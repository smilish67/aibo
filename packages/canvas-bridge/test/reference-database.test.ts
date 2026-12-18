import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { NativeBlock as BlockModel, NativeText as Text } from './reference-browser.ts'
import { editor, focus, highlighted, locations, slash, snapshot } from './reference-browser.ts'

type DatabaseView = HTMLElement & {
  model: BlockModel
  dataSource: {
    value: {
      propertyAdd(position: 'end', options: { name: string; type: string }): string
      propertyDataSet(id: string, data: unknown): void
      cellValueChange(row: string, column: string, value: unknown): void
    }
  }
}

test('AF-29/30 · native database rows, column display and read-only navigation', async (t) => {
  const p = await editor(t)
  await p.evaluate(() =>
    window.editorFixture.start({
      initialText: '메모\n'.repeat(44),
      documents: [{ id: 'two', title: '검토할 문서' }]
    })
  )
  await slash(p, 'database')
  const db = p.locator('affine-database')
  await p.locator('data-view-table-row').first().waitFor()
  const rows = await db.evaluate((el) => {
    const { model } = el as DatabaseView
    const [first, second] = model.children
    first.text!.insert(' ', 0, { reference: { pageId: 'two', type: 'LinkedPage' } })
    second.text!.insert('다른 항목', 0)
    return [first.id, second.id]
  })
  assert.deepEqual(await locations(p), [
    { targetId: 'two', blockId: rows[0], kind: 'database', preview: '문서 참조' }
  ])

  await db.evaluate((el) => {
    const {
      model,
      dataSource: { value: source }
    } = el as DatabaseView
    const [first, second] = model.children
    const tags = source.propertyAdd('end', { type: 'multi-select', name: 'Tags' })
    source.propertyDataSet(tags, {
      options: [
        { id: 'a', value: '기획', color: 'var(--affine-tag-blue)' },
        { id: 'b', value: '마감', color: 'var(--affine-tag-red)' }
      ]
    })
    source.cellValueChange(first.id, tags, ['b', 'a'])
    const date = source.propertyAdd('end', { type: 'date', name: 'Due' })
    source.cellValueChange(first.id, date, Date.UTC(2026, 11, 17, 18))
    const notes = source.propertyAdd('end', { type: 'rich-text', name: 'Notes' })
    const NativeText = first.text!.constructor as new (text: string) => Text
    for (const row of [first, second]) {
      source.cellValueChange(row.id, notes, new NativeText('참고 '))
      const cells = (model.props as { cells: Record<string, Record<string, { value: Text }>> }).cells
      cells[row.id][notes].value.insert(' ', 3, { reference: { pageId: 'two', type: 'LinkedPage' } })
    }
    const checked = source.propertyAdd('end', { type: 'checkbox', name: 'Done' })
    source.cellValueChange(first.id, checked, true)
  })
  const items = await locations(p)
  assert.deepEqual(
    items.map((item) => item.blockId),
    rows
  )
  assert.deepEqual(items[0].properties, [
    { name: 'Done', value: 'True' },
    { name: 'Due', value: '2026-12-18' },
    { name: 'Notes', value: '참고 문서 참조' },
    { name: 'Tags', value: '마감,기획' }
  ])
  assert.equal(items[1].preview, '다른 항목')
  assert.deepEqual(await p.evaluate(() => window.editorFixture.handle.references!()), ['two'])

  await p.evaluate(() => {
    const f = window.editorFixture
    return f.start({
      readOnly: true,
      snapshot: f.handle.snapshot().data,
      documents: [{ id: 'two', title: '검토할 문서' }]
    })
  })
  await db.waitFor()
  assert.deepEqual(await locations(p), items)
  const before = await snapshot(p)
  assert.equal(await focus(p, items[1]), true)
  await highlighted(p, 'affine-database', 'database')
  assert.ok((await p.locator('.affine-page-viewport').evaluate((e) => e.scrollTop)) > 0)
  assert.deepEqual(await snapshot(p), before)
  assert.equal(await p.evaluate(() => window.editorFixture.changes), 0)

  await p.evaluate(() => {
    const f = window.editorFixture
    return f.start({ snapshot: f.handle.snapshot().data })
  })
  await db.evaluate((el) => {
    const {
      model,
      dataSource: { value: source }
    } = el as DatabaseView
    const [first, second] = model.children
    model.store.deleteBlock(second)
    const long = source.propertyAdd('end', { type: 'link', name: 'A'.repeat(127) + '🍀' })
    source.cellValueChange(first.id, long, 'a'.repeat(511) + '🍀')
    for (let i = 0; i < 47; i++) source.propertyAdd('end', { type: 'number', name: 'Z' + i })
  })
  assert.equal(await focus(p, items[1]), false)
  const [remaining] = await locations(p)
  assert.equal(remaining.properties?.length, 50)
  assert.deepEqual(remaining.properties?.[0], { name: 'A'.repeat(127), value: 'a'.repeat(511) })
})

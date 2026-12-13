import { expect, it } from 'vitest'
import { nextRevision, DocumentConflict, readEntry } from './area-persistence'

it('only advances from the last locally read revision, never from a stale or corrupt entry', () => {
  const saved = { key: 'area', revision: 3, value: { title: '확인한 결정' } }
  expect(nextRevision(undefined, 0)).toBe(1)
  expect(nextRevision(saved, 3)).toBe(4)
  expect(() => nextRevision(saved, 2)).toThrow(DocumentConflict)
  expect(() => nextRevision(undefined, 3)).toThrow(DocumentConflict)
  expect(() => readEntry({ ...saved, revision: Number.NaN })).toThrow()
})

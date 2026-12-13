import { expect, it } from 'vitest'
import { savePeople } from '../sessions/delegation'
import { changeHints, hiddenHintCount, hintSettings, toggleHintAttachment } from './hint-model'

const first = { personId: 'a', key: 'version-2' }
const other = { personId: 'b', key: 'version-2' }

it('keeps area opt-out on corrupted preferences while legacy areas have no override', () => {
  expect(hintSettings.parse(undefined)).toBeUndefined()
  expect(hintSettings.parse({ disabled: false, hidden: [first, null] })).toEqual({
    disabled: true,
    hidden: [first]
  })
  for (const invalid of [
    null,
    { disabled: 'false', hidden: [] },
    { disabled: false, hidden: [{}] }
  ]) {
    expect(hintSettings.parse(invalid)).toEqual({ disabled: true, hidden: [] })
  }
})

it('preserves per-colleague hides across an area opt-out, reload and removal of a different colleague', () => {
  const both = changeHints(changeHints(undefined, first), other)
  const disabled = changeHints(both, 'disable')
  const saved = hintSettings.parse(JSON.parse(JSON.stringify(disabled)))
  const colleague = { id: 'a', name: 'Ana', instructions: '', agent: 'codex' as const }
  const next = savePeople(
    {
      people: [colleague, { ...colleague, id: 'b', name: 'Ben' }],
      dispatches: [],
      recordHints: saved
    },
    [colleague]
  ).recordHints
  expect(next).toEqual({ disabled: true, hidden: [first] })
  const enabled = changeHints(next, 'enable')
  expect(enabled).toEqual({ disabled: false, hidden: [first] })
  expect(changeHints(enabled, first)).toBe(enabled)
})

it('restores only the requested colleague across editions without changing the area opt-out', () => {
  const earlier = { personId: 'a', key: 'version-1' }
  const restore = { type: 'restore', personId: 'a' } as const
  expect(changeHints(undefined, restore)).toBeUndefined()
  for (const disabled of [false, true]) {
    const saved = hintSettings.parse({ disabled, hidden: [first, other, earlier, first] })
    expect(hiddenHintCount(saved, 'a')).toBe(2)
    const restored = changeHints(saved, restore)
    expect(restored).toEqual({ disabled, hidden: [other] })
    expect(hiddenHintCount(restored, 'a')).toBe(0)
    expect(hiddenHintCount(restored, 'b')).toBe(1)
    expect(changeHints(restored, restore)).toBe(restored)
    expect(saved?.hidden).toEqual([first, other, earlier, first])
    expect(changeHints(restored, 'enable')).toEqual({ disabled: false, hidden: [other] })
  }
})

it('toggles only the exact suggested edition and preserves the order of other attachments', () => {
  const keys = ['manual', 'version-2', 'standard', 'version-20']
  const removed = toggleHintAttachment(keys, 'version-2')
  expect(removed).toEqual(['manual', 'standard', 'version-20'])
  expect(keys).toEqual(['manual', 'version-2', 'standard', 'version-20'])
  const attached = toggleHintAttachment(removed, 'version-2')
  expect(attached).toEqual(['manual', 'standard', 'version-20', 'version-2'])
  expect(toggleHintAttachment(attached, 'version-2')).toEqual(removed)
})

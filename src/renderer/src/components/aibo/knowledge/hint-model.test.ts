import { expect, it } from 'vitest'
import { savePeople } from '../sessions/delegation'
import { changeHints, hintSettings } from './hint-model'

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
  expect(changeHints(saved, 'reset')).toEqual({ disabled: true, hidden: [] })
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
  expect(changeHints(enabled, first)).toEqual({ disabled: false, hidden: [first] })
})

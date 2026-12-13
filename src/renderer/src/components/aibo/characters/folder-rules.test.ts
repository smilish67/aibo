import { expect, it } from 'vitest'
import type { ColleagueFolderInput } from '../../../../../shared/aibo/colleague-folder'
import { matchesFolderReceipt } from './folder-receipt'
import { savePeople } from '../sessions/delegation'
import { changeRule, folderRulesSchema, preferredCategory, rulesFor } from './folder-rules'

it('keeps only confirmed extension choices for the intended local colleague across a round trip', () => {
  const a = { id: 'a', name: '유나', instructions: '', agent: 'codex' } as const
  const b = { ...a, id: 'b' }
  const first = changeRule(undefined, a.id, 'wav', 'other')
  const second = changeRule(first, b.id, 'wav', 'documents')
  const saved = changeRule(second, a.id, 'wav', 'archives')
  const read = folderRulesSchema.parse(
    JSON.parse(
      JSON.stringify([
        ...(saved ?? []),
        { personId: 'b', extension: 'wav', category: '../other' },
        { personId: 'b', extension: 'wav', category: 'code', path: 'private' }
      ])
    )
  )
  expect(read).toEqual([
    { personId: 'b', extension: 'wav', category: 'documents' },
    { personId: 'a', extension: 'wav', category: 'archives' }
  ])
  expect(preferredCategory('마지막.WAV', rulesFor(read, 'a'))).toBe('archives')
  expect(preferredCategory('첫 번째.wav', rulesFor(read, 'b'))).toBe('documents')
  const area = { people: [a, b], dispatches: [], folderRules: read }
  const remaining = savePeople(area, [a]).folderRules
  expect(preferredCategory('파일.wav', rulesFor(remaining, 'b'))).toBe('audio')
  expect(changeRule(remaining, 'a', 'wav')).toBeUndefined()
})

it('rejects a different batch, category, order or missing copy before handing paths to a colleague', () => {
  const input: ColleagueFolderInput = {
    action: 'copy',
    profileId: 'profile',
    areaId: 'area',
    personId: 'person',
    files: [
      { name: 'B.txt', category: 'documents', bytes: new Uint8Array() },
      { name: 'A.wav', category: 'audio', bytes: new Uint8Array() }
    ]
  }
  const text = 'copy-kH1A29\\documents\\01-B.txt'
  const sound = 'copy-kH1A29\\audio\\02-A.wav'
  expect(matchesFolderReceipt(input, [text, sound])).toBe(true)
  for (const paths of [
    [sound, text],
    [text],
    [text, sound.replace('kH1A29', 'aAbB22')],
    [text, sound.replace('audio', 'other')],
    [text, sound.replace('audio', 'audio\\..')],
    [text, `${sound}:extra`],
    [text, sound.replace('audio\\', '')]
  ]) {
    expect(matchesFolderReceipt(input, paths)).toBe(false)
  }
})

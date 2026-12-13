import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  preferenceChange,
  preferenceMatches,
  preferenceSettings,
  type Preference
} from './preferences'

const first: Preference = {
  personId: 'person-a',
  key: '["note",1,"2026-01-01T00:00:00.000Z","edition-a"]',
  phrase: 'Café 배포',
  confirmedAt: 1
}
const otherEdition = { ...first, key: '["note",1,"2026-01-01T00:00:00.000Z","edition-b"]' }
const otherPerson = { ...first, personId: 'person-b' }
const revised = { ...first, phrase: '출시 점검', confirmedAt: 2 }

describe('preferenceSettings', () => {
  it('keeps missing settings absent and isolates damaged settings from the area', () => {
    const area = z.object({ id: z.string(), preferences: preferenceSettings })
    expect(area.parse({ id: 'a' })).toStrictEqual({ id: 'a' })
    expect(preferenceSettings.parse(undefined)).toBeUndefined()
    for (const preferences of [
      null,
      first,
      [first, null],
      [first, revised],
      [first, { ...otherPerson, extra: true }]
    ]) {
      expect(area.parse({ id: 'a', preferences })).toStrictEqual({ id: 'a', preferences: [] })
    }
  })

  it('rejects malformed identities, edition keys and timestamps on read and write', () => {
    for (const invalid of [
      { personId: '' },
      { personId: ' person-a' },
      { personId: 'a'.repeat(129) },
      { key: 'note' },
      { key: '["note",0,"date","digest"]' },
      { key: '["",1,"date","digest"]' },
      { confirmedAt: 0 },
      { confirmedAt: -1 },
      { confirmedAt: 1.5 },
      { confirmedAt: Number.MAX_SAFE_INTEGER }
    ]) {
      const after = { ...first, ...invalid }
      expect(preferenceSettings.parse([after])).toEqual([])
      expect(preferenceChange(undefined, { after })).toBeUndefined()
    }
  })
})

describe('preferenceMatches', () => {
  it('matches literal substrings with canonical equivalence, case and whitespace folding', () => {
    expect(preferenceMatches('Café  배포', '지금 CAFE\u0301\t \n배포해 주세요')).toBe(true)
    expect(preferenceMatches('C++ [A].*', '검토 C++ [a].* 부탁')).toBe(true)
    expect(preferenceMatches('a.*b', 'a123b')).toBe(false)
    expect(preferenceMatches('Ａ', 'A')).toBe(false)
    expect(preferenceMatches('배포 확인', '배포확인')).toBe(false)
    expect(preferenceMatches('배포 확인', '확인 후 배포')).toBe(false)
  })

  it('accepts up to 60 Unicode code points and keeps the original phrase intact', () => {
    const phrase = '𐐀'.repeat(60)
    const row = { ...first, phrase }
    expect(preferenceSettings.parse([row])).toStrictEqual([row])
    expect(preferenceMatches(phrase, phrase)).toBe(true)
    expect(preferenceMatches(`${phrase}x`, `${phrase}x`)).toBe(false)
  })

  it('never saves or matches an empty, invisible, multiline or unsafe condition', () => {
    for (const phrase of [
      '',
      ' ',
      ' 앞',
      '뒤\u00a0',
      '.*',
      '\u3164',
      'a\tb',
      'a\rb',
      'a\nb',
      'a\u2028b',
      'a\u2029b',
      'a\u0000b',
      'a\u0085b',
      'a\u200bb',
      'a\u202eb',
      'a\u2066b',
      'a\ud800b',
      '가'.repeat(61)
    ]) {
      const after = { ...first, phrase }
      expect(preferenceMatches(phrase, phrase)).toBe(false)
      expect(preferenceSettings.parse([after])).toEqual([])
      expect(preferenceChange(undefined, { after })).toBeUndefined()
    }
  })
})

describe('preferenceChange', () => {
  it('allows shared phrases and identifies a target by person and exact edition key', () => {
    const one = preferenceChange(undefined, { after: first })
    const two = preferenceChange(one, { after: otherEdition })
    const three = preferenceChange(two, { after: otherPerson })
    expect(one).toStrictEqual([first])
    expect(two).toStrictEqual([first, otherEdition])
    expect(three).toStrictEqual([first, otherEdition, otherPerson])
    expect(preferenceSettings.parse(three)).toStrictEqual(three)
    expect(preferenceChange(three, { after: revised })).toBe(three)
    expect(preferenceChange(three, { before: first, after: revised })).toStrictEqual([
      revised,
      otherEdition,
      otherPerson
    ])
    expect(preferenceChange(three, { before: otherEdition })).toStrictEqual([first, otherPerson])
    expect(preferenceChange(one, { before: first })).toStrictEqual([])
    expect(three).toStrictEqual([first, otherEdition, otherPerson])
  })

  it('requires the entire original confirmation for both editing and deleting', () => {
    const rows = [first]
    for (const before of [
      otherEdition,
      otherPerson,
      { ...first, phrase: 'Cafe\u0301 배포' },
      { ...first, phrase: 'CAFÉ  배포' },
      { ...first, confirmedAt: 2 }
    ]) {
      expect(preferenceChange(rows, { before })).toBe(rows)
      expect(preferenceChange(rows, { before, after: revised })).toBe(rows)
    }
    expect(preferenceChange(undefined, { before: first, after: revised })).toBeUndefined()
  })

  it('keeps the original array on invalid changes, retargeting and no-ops', () => {
    const rows = [first]
    const misspelled = { before: first, replacement: revised }
    expect(preferenceChange(rows, misspelled)).toBe(rows)
    expect(preferenceChange(rows, {})).toBe(rows)
    for (const after of [
      { ...first },
      { ...first, confirmedAt: 3 },
      { ...revised, personId: otherPerson.personId },
      { ...revised, key: otherEdition.key },
      { ...revised, phrase: '' },
      { ...revised, confirmedAt: 0 }
    ]) {
      expect(preferenceChange(rows, { before: first, after })).toBe(rows)
    }
    const ambiguous = [first, revised]
    expect(preferenceChange(ambiguous, { before: first })).toBe(ambiguous)
    expect(rows).toStrictEqual([first])
  })

  it('enforces the area limit across people without blocking edits or removals', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ ...first, personId: String(i) }))
    const before = rows[0]
    const after = { ...before, phrase: '새 조건', confirmedAt: 2 }
    expect(preferenceSettings.parse(rows)).toStrictEqual(rows)
    expect(preferenceSettings.parse([...rows, first])).toEqual([])
    expect(preferenceChange(rows, { after: first })).toBe(rows)
    expect(preferenceChange(rows, { before, after })).toStrictEqual([after, ...rows.slice(1)])
    expect(preferenceChange(rows, { before })).toStrictEqual(rows.slice(1))
  })
})

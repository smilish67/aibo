import { describe, expect, it } from 'vitest'
import { createHandoffFilter } from './companion-handoff'

describe('companion request boundary', () => {
  it('admits only short delegation requests and explicit drafts', () => {
    const filter = createHandoffFilter()
    expect(filter('크리스, 이번 편 자막은 하루한테 맡겨 줘.', 0)).toBe(
      '크리스, 이번 편 자막은 하루한테 맡겨 줘.'
    )
    expect(filter('  유나에게 부탁해  ', 0)).toBe('유나에게 부탁해')
    expect(filter('하루에게 넘겨줘', 0)).toBe('하루에게 넘겨줘')
    expect(filter('/aibo 문서 검토', 0)).toBe('/aibo 문서 검토')
    expect(filter('Delegate the subtitles to Haru', 16000)).toBe('Delegate the subtitles to Haru')
  })

  it('rejects conversation, indirect mentions, ambiguous payloads and credential-like values', () => {
    for (const value of [
      '오늘 뭐 해?',
      '하루에게 보낼까?',
      '하루한테 맡겨 줬어',
      '나한테 맡겨줘',
      '하루에게 부탁해 볼까?',
      '어제 했던 말. 하루에게 부탁해',
      '“하루에게 부탁해”',
      'can you explain delegate it to Haru',
      'delegate to',
      '/aibot hello',
      '/aibo ',
      '/aibo one\nsecond',
      '/aibo hidden\u200btext',
      `/aibo ${'가'.repeat(995)}`,
      '/aibo 비밀번호 검토',
      '/aibo API_KEY=1234',
      '/aibo passWord abc',
      'api 키를 하루에게 넘겨줘',
      '/aibo sk-please-do-not-forward',
      '/aibo Bearer example',
      '/aibo https://example.org',
      '/aibo 1111-2222-3333-4444',
      null,
      { text: '유나에게 부탁해' }
    ]) {
      expect(createHandoffFilter()(value, 0)).toBeUndefined()
    }
  })

  it('bounds replay and bursts within a guest without preventing later deliberate retries', () => {
    const filter = createHandoffFilter()
    expect(filter('/aibo first', 0)).toBe('/aibo first')
    expect(filter('/aibo second', 100)).toBe('/aibo second')
    expect(filter('/aibo   first ', 200)).toBeUndefined()
    expect(filter('/aibo third', 300)).toBe('/aibo third')
    expect(filter('/aibo fourth', 400)).toBe('/aibo fourth')
    expect(filter('/aibo fifth', 500)).toBeUndefined()
    expect(filter('/aibo first', 16000)).toBe('/aibo first')
  })
})

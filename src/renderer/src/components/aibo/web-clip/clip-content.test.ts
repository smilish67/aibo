import { expect, it } from 'vitest'
import { webClipContent } from './clip-content'

const site = 'https://research.example.org'

it('keeps only the origin and the selected passage, never the session URL', () => {
  const address =
    'HTTPS://Research.Example.ORG:443/private/report?token=fixture&query=topic#section'
  expect(webClipContent(address, '  한 줄 요약\r\n第二行\n  ')).toEqual({
    origin: site,
    text: '한 줄 요약\r\n第二行'
  })
  expect(webClipContent('https://kagi.com/search?%74oken=fixture&q=topic', 'Selected')).toEqual({
    origin: 'https://kagi.com',
    text: 'Selected'
  })
})

it('uses the ASCII origin for international names and preserves explicit HTTPS ports', () => {
  const address = 'https://한글.한국:8443/기사?private=1'
  const text = '연구 자료 · العربية · فارسی · 日本語 👩‍🔬'
  const clip = webClipContent(address, text)
  expect(clip).toEqual({ origin: new URL(address).origin, text })
  expect(clip?.origin).toMatch(/^https:\/\/xn--[a-z0-9-]+\.xn--[a-z0-9-]+:8443$/)
})

it.each([
  'http://research.example.org',
  'file:///tmp/research',
  'blob:https://research.example.org/notes',
  'https:///research.example.org',
  'https://user:pass@research.example.org',
  'https://user@research.example.org',
  'https://@research.example.org',
  'https://research.example.org\\@other.example.org',
  'https://research.example.org:99999',
  'https://research%2eexample.org',
  'https://research.example.org.',
  'https://research..example.org',
  'https://-research.example.org',
  'https://research_.example.org',
  'https://research.exa\nmple.org',
  'https://research.\u202eexample.org',
  'https://docs.unknownsuffix',
  'https://co.uk'
])('rejects a non-web or ambiguous address %j', (address) => {
  expect(webClipContent(address, 'Text')).toBeUndefined()
})

it.each([
  'intranet',
  'service.localhost',
  'office.local',
  'docs.internal',
  'nas.home.arpa',
  'docs.onion',
  '127.1',
  '0x7f000001',
  '2130706433',
  '192.168.1.20',
  '169.254.169.254',
  '100.64.1.1',
  '8.8.8.8',
  '[::1]',
  '[::ffff:127.0.0.1]',
  '127.0.0.1.nip.io',
  '10-0-0-1.sslip.io',
  'docs.localtest.me'
])('refuses an IP literal or local name %s', (host) => {
  expect(webClipContent(`https://${host}/private`, 'Text')).toBeUndefined()
})

it('measures the trimmed quote in UTF-16 units without cutting a character or the passage', () => {
  const limit = '📖'.repeat(1500)
  expect(webClipContent(site, `  ${limit}\n`)?.text).toBe(limit)
  expect(webClipContent(site, `${limit}끝`)).toBeUndefined()
})

it.each([
  ' \r\n\t ',
  '\u200d',
  'initial\u0000text',
  'escape\u001btext',
  'invisible\u0085text',
  'line\u2028break',
  'direction\u061cmark',
  'override\u202ereversed',
  'isolate\u2066text\u2069',
  'broken\ud800',
  'access_token=fixture',
  'https://user:pass@research.example.org'
])('does not silently rewrite an unsafe excerpt %j', (text) => {
  expect(webClipContent(site, text)).toBeUndefined()
})

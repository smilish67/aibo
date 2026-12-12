import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isPublicAddress,
  pinPublicAddress,
  webAddress,
  searchAddress,
  readDocument,
  MAX_BODY_BYTES
} from '../src/main/surfaces/web/origin'
import { buildWebPage, redirectPage } from '../src/main/surfaces/web/reader'
import { lockWebSession } from '../src/main/surfaces/web/isolation'
import { SURFACE_LIMITS, surfaceCitation } from '../src/shared/surfaces'
import type { Session } from 'electron'

const site = 'https://docs.example.org/intro'

test('web approvals retain the complete ASCII target and exact search query', () => {
  assert.equal(
    webAddress('DOCS.example.org:443/소개?q=실험#section'),
    'https://docs.example.org/%EC%86%8C%EA%B0%9C?q=%EC%8B%A4%ED%97%98'
  )
  assert.equal(
    webAddress('/next?lang=ko&page=3', site),
    'https://docs.example.org/next?lang=ko&page=3'
  )
  assert.equal(
    searchAddress('https://docs.example.org/find', 'q', '아이보 test'),
    'https://docs.example.org/find?q=%EC%95%84%EC%9D%B4%EB%B3%B4+test'
  )
  assert.equal(webAddress('https://한글.example.org/'), 'https://xn--bj0bj06e.example.org/')
})

test('do not accept obfuscated addresses, private resources, credentials or sensitive operations', () => {
  for (const input of [
    'http://docs.example.org',
    'http:docs.example.org',
    'ftp://docs.example.org',
    'file:///etc/example',
    'javascript:alert(1)',
    'https://localhost',
    'http://10.0.0.1/',
    'https://10.0.0.1',
    'https://[::1]/',
    'https://2130706433',
    'https://0x7f.1',
    'https://office.local',
    'https://intranet/',
    'https://corp.internal',
    'https://a.test',
    'https://docs.example.org:8080/',
    'https://bad:credentials@docs.example.org',
    'https://@docs.example.org/',
    'https://docs.example.org./',
    site + '/%2e%2e/account',
    site + '/%252Flogin',
    site + '/auth',
    site + '/%EF%BD%8Cogin',
    site + '/결제',
    site + '/private_key',
    site + '#access_token=sensitive',
    site + '?token=abc',
    site + '?id=1234567894',
    site + '?query=ab%0Axyz',
    site + '?q=abc%26secret%3D1',
    site + '?q=one&q=two',
    site + '/%E2%80%AEabc',
    site + '?q=pa%40example.org',
    site + '?redirect=https://example.org/',
    site + '/page.exe',
    site + '/%zz',
    site + '/\\example.org',
    site + '/a b',
    site + '/' + '가'.repeat(300)
  ])
    assert.throws(() => webAddress(input), input)
  for (const args of [
    [site, 'password', 'hidden'],
    [site, 'q', 'api_key'],
    [site, 'q', 'https://intranet'],
    [site, 'q', 'xxx@example.org'],
    [site, 'q', '1234 5678 9012 3456'],
    [site + '?lang=ko', 'q', 'hello'],
    [site, 's', '   ']
  ])
    assert.throws(() => searchAddress(...(args as [string, string, string])))
})

test('pin a public literal only after checking the whole DNS response', () => {
  const v4 = '93.184.216.34'
  const v6 = '2606:4700:4700::1111'
  assert.equal(pinPublicAddress([v6, v4]), v4)
  assert.equal(pinPublicAddress([v6]), v6)
  assert.throws(() => pinPublicAddress([]))
  for (const ip of [
    '0.0.0.0',
    '10.0.0.2',
    '100.64.1.2',
    '127.255.2.1',
    '169.254.169.254',
    '172.16.1.1',
    '192.168.0.1',
    '198.18.0.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::1',
    'fd00::1',
    '64:ff9b::1',
    '2001:db8::1',
    '2002:7f00:1::',
    '3fff::1',
    '2606:4700:4700::1111%bad',
    'not-an-ip'
  ]) {
    assert.equal(isPublicAddress(ip), false, ip)
    assert.throws(() => pinPublicAddress([v4, ip]), ip)
  }
})

test('only a bounded text response is parsed, redirects are separate reviews', () => {
  const body = Buffer.from('한글')
  const html = { 'content-type': 'text/html; charset="utf-8"' }
  assert.deepEqual(readDocument(200, html, body, site), { kind: 'html', body: '한글' })
  assert.deepEqual(readDocument(200, { 'content-type': 'text/plain' }, body, site), {
    kind: 'plain',
    body: '한글'
  })
  const redirect = readDocument(302, { location: '/next' }, Buffer.alloc(0), site)
  assert.equal(redirect.kind, 'redirect')
  if (redirect.kind === 'redirect') {
    const { view } = redirectPage(site, redirect)
    assert.equal(view.controls[0].destination, 'https://docs.example.org/next')
    assert.throws(() => surfaceCitation(view))
  }
  assert.throws(() => readDocument(301, { location: 'file:///tmp/doc' }, body, site))
  assert.throws(() => readDocument(401, html, body, site))
  assert.throws(() => readDocument(200, html, Buffer.alloc(MAX_BODY_BYTES + 1), site))
  for (const headers of [
    { 'content-type': 'image/png' },
    { 'content-type': 'application/pdf' },
    { ...html, 'content-disposition': 'attachment' },
    { ...html, 'content-encoding': 'gzip' }
  ])
    assert.throws(() => readDocument(200, headers, body, site))
})

test('Orca accessibility references only identify exact guarded controls', () => {
  const names = [
    '첫 줄',
    'secret: do not save',
    '다음',
    '검색',
    '로그인',
    '계속',
    '다른 서버 검색',
    'a '.repeat(30000)
  ]
  const nodes = names.map((name, i) => ({
    nodeId: String(i),
    backendDOMNodeId: i + 20,
    role: { type: 'role', value: i < 2 || i === 7 ? 'StaticText' : 'button' },
    name: { type: 'string', value: name }
  }))
  const { view, fields } = buildWebPage(
    site,
    {
      title: '문서',
      partial: false,
      controls: {
        c1: { type: 'link', href: '/next?q=mailbox' },
        c2: { type: 'search', action: '/find', name: 'q' },
        c3: { type: 'link', href: '/ok' },
        c4: { type: 'link', href: '/account' },
        c5: { type: 'search', action: 'https://other.example.org/find', name: 'q' }
      }
    },
    [{ nodeId: 'root', childIds: nodes.map((n) => n.nodeId) }, ...nodes],
    new Map([
      [22, 'c1'],
      [23, 'c2'],
      [24, 'c3'],
      [25, 'c4'],
      [26, 'c5']
    ])
  )
  assert.equal(view.controls.length, 2)
  assert.equal(view.controls[0].key, '@e1')
  assert.equal(view.controls[1].key, '@e2')
  assert.equal(fields.get('@e2'), 'q')
  assert.equal(view.partial, true)
  assert.ok(view.text.length <= SURFACE_LIMITS.webText)
  assert.ok(!view.text.includes('secret'))
  const quote = surfaceCitation(view, '첫 줄')
  assert.ok(quote.includes(site))
  assert.match(quote, /> 첫 줄$/)
  assert.ok(!quote.includes('mailbox'))
  assert.throws(() => surfaceCitation(view, 'injected'))
})

test('the Chromium session refuses network requests, downloads and device access', () => {
  const captured = new Map<string, (...args: any[]) => any>()
  const capture = (name: string) => (fn: (...args: any[]) => any) => captured.set(name, fn)
  lockWebSession({
    webRequest: { onBeforeRequest: capture('before') },
    setPermissionRequestHandler: capture('ask'),
    setPermissionCheckHandler: capture('permission'),
    setDevicePermissionHandler: capture('device'),
    setDisplayMediaRequestHandler: capture('display'),
    setSpellCheckerEnabled: (enabled: boolean) => assert.equal(enabled, false),
    on: (event: string, handler: (...args: any[]) => any) => captured.set(event, handler)
  } as unknown as Session)
  for (const url of [site, 'file:///tmp/x', 'data:text/html,x', 'ws://127.0.0.1']) {
    captured.get('before')!({ url }, (result: unknown) =>
      assert.deepEqual(result, { cancel: true })
    )
  }
  assert.equal(captured.get('device')!(), false)
  assert.equal(captured.get('permission')!(), false)
  captured.get('ask')!({}, 'geolocation', (ok: boolean) => assert.equal(ok, false))
  captured.get('display')!({}, (selection: unknown) => assert.equal(selection, null))
  let prevented = false
  captured.get('will-download')!({
    preventDefault: () => {
      prevented = true
    }
  })
  assert.ok(prevented)
})

test('saved quotations cannot silently embed active HTML or Markdown images', () => {
  const quote = surfaceCitation({
    version: 'example',
    kind: 'web',
    source: site,
    partial: false,
    controls: [],
    capturedAt: 0,
    title: '문서\n![remote](image)',
    text: '본문 ![link](image)\n<img src=image>'
  })
  assert.ok(!quote.includes('!['))
  assert.ok(!quote.includes('\n> <img'))
  assert.ok(quote.includes('본문'))
})

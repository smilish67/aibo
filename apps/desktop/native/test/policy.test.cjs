const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { coreOrigin, desktop, preview, microphone, canCopy } = require('../policy.cjs')

test('only the focused shell can write a sanitized value, never read the clipboard', () => {
  const origin = 'http://127.0.0.1:4317'
  const href = origin + '/?workspace=w&issue=i'
  const wc = { getURL: () => href, isDestroyed: () => false, isFocused: () => true }
  const request = (permission, frame = {}, page = {}) =>
    canCopy(origin, { ...wc, ...page }, permission, { isMainFrame: true, requestingUrl: href, ...frame })
  const write = 'clipboard-sanitized-write'
  assert.ok(request(write))
  assert.ok(!request('clipboard-read'))
  assert.ok(!request('clipboard-write'))
  assert.ok(!request(write, { isMainFrame: false }))
  assert.ok(!request(write, { embeddingOrigin: origin }))
  assert.ok(!request(write, { requestingUrl: 'https://example.invalid/' }))
  assert.ok(!request(write, {}, { isFocused: () => false }))
  assert.ok(!request(write, {}, { getURL: () => origin + '/api/auth/me' }))
  assert.ok(!request(write, {}, { isDestroyed: () => true }))
})
const { restore } = require('../orca.cjs')

const origin = 'http://127.0.0.1:4310'
const home = origin + '/'
const tail = 'https://core.example.ts.net'
test('accept only exact loopback or explicitly configured Tailscale HTTPS', () => {
  assert.equal(coreOrigin(), origin)
  assert.equal(coreOrigin(home), origin)
  assert.equal(coreOrigin(tail + '/'), tail)
  assert.equal(coreOrigin(tail + ':8443'), tail + ':8443')
  for (const value of [
    '',
    'http://localhost:4310',
    'http://127.1:4310',
    'http://127.0.0.1:4311',
    origin + '@example.org',
    origin + '/..',
    tail + '.example.org',
    tail + '?',
    tail + '#',
    tail + '/a/..',
    tail + ':65536',
    'https://example.ts.net',
    'https://a@b.example.ts.net',
    'https://-bad.example.ts.net',
    'http://core.example.ts.net',
    'file:///'
  ]) {
    assert.throws(() => coreOrigin(value))
  }
})

test('separate application documents from unprivileged HTTP(S) previews', () => {
  assert(desktop(home, origin))
  assert(desktop(home + '#board', origin))
  assert(preview(tail, origin))
  assert(!desktop(tail + '/', origin))
  assert(!desktop(home, tail))
  for (const value of [
    home + 'api/files',
    home + '?query',
    'data:text/html,x',
    'javascript:void(0)',
    'blob:' + home + 'a',
    'file:///tmp/test',
    'http://a:b@localhost/',
    'about:blank'
  ]) {
    assert(!desktop(value, origin))
    assert(!preview(value, origin))
  }
})

test('only canonical share targets on the home page retain native shell permissions', () => {
  for (const query of [
    'workspace=team&issue=1',
    'workspace=team&thread=row',
    'workspace=team&project=p&document=a&mode=edgeless'
  ])
    assert(desktop(home + '?' + query, origin))
  for (const query of [
    'workspace=team&thread=a&issue=b',
    'workspace=team&thread=a&next=evil',
    'workspace=team&document=a',
    'workspace=&issue=a',
    'workspace=team&thread=a&thread=b',
    'workspace=team&project=p&document=a&mode=bad',
    'workspace=team&issue=..%2Ffile'
  ])
    assert(!desktop(home + '?' + query, origin))
  assert(!desktop(home + 'source.html', origin))
})

test('both permission handlers require the live desktop main frame and audio alone', () => {
  const wc = { getURL: () => home, isDestroyed: () => false }
  const base = { requestingUrl: home, isMainFrame: true, securityOrigin: origin }
  const request = (details, contents = wc, permission = 'media') =>
    microphone(origin, contents, permission, { ...base, mediaTypes: ['audio'], ...details })
  const check = (details, from = origin) =>
    microphone(origin, wc, 'media', { ...base, mediaType: 'audio', ...details }, from)
  assert(request({}))
  assert(check({}))
  for (const details of [
    { requestingUrl: tail },
    { requestingUrl: undefined },
    { securityOrigin: tail },
    { isMainFrame: false },
    { isMainFrame: undefined },
    { embeddingOrigin: tail }
  ]) {
    assert(!request(details))
    assert(!check(details))
  }
  for (const mediaTypes of [undefined, [], ['audio', 'video'], ['video']])
    assert(!request({ mediaTypes }))
  for (const mediaType of ['video', 'unknown', undefined]) assert(!check({ mediaType }))
  assert(!check({}, tail))
  assert(!request({}, null))
  assert(!request({}, { ...wc, getURL: () => tail }))
  assert(!request({}, { ...wc, isDestroyed: () => true }))
  for (const kind of ['display-capture', 'notifications', 'geolocation', 'clipboard-read', 'usb']) {
    assert(!request({}, wc, kind))
  }
})

test('restore usable work area and reject lost displays, hidden captions and bad preferences', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aibo-native-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'window.json')
  const workArea = { x: 0, y: 32, width: 1500, height: 1000 }
  const screen = { getAllDisplays: () => [{ workArea }], getPrimaryDisplay: () => ({ workArea }) }
  const bounds = { x: 32, y: 64, width: 1000, height: 700 }
  const fallback = restore(screen, file)
  writeFileSync(file, JSON.stringify({ ...bounds, maximized: true, webPreferences: {} }))
  assert.deepEqual(restore(screen, file), { bounds, maximized: true })
  for (const invalid of [
    { x: 1499 },
    { x: -1200 },
    { y: 0 },
    { width: 4 },
    { height: 1e10 },
    { x: null }
  ]) {
    writeFileSync(file, JSON.stringify({ ...bounds, ...invalid }))
    assert.deepEqual(restore(screen, file), fallback)
  }
})

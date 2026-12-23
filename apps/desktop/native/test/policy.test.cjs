const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { coreOrigin, desktop, view, preview, microphone, canCopy } = require('../policy.cjs')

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

test('a frame of the PC app shows a view Aibo built and nothing else', () => {
  const address = '/api/workspaces/w1/projects/p1/views/turn-1/3'
  assert(view(origin + address, origin))
  for (const value of [
    tail + address,
    origin + address + '?x=1',
    origin + address + '#x',
    origin + '/api/workspaces/w1/projects/p1/views/turn-1/state',
    origin + '/api/workspaces/w1/projects/p1/views/../files/a/3',
    origin + '/api/workspaces/w1/projects/p1/files/a',
    origin,
    home,
    'about:blank',
    'https://example.com' + address
  ])
    assert(!view(value, origin), value)
})

test('only canonical share targets on the home page retain native shell permissions', () => {
  for (const query of [
    'workspace=team&issue=1',
    'workspace=team&thread=row',
    'workspace=team&channel=a%3Ab_2.3-4',
    'workspace=team&channel=' + 'a'.repeat(128) + '&channelScope=all',
    'workspace=team&document=a&project=p&mode=page',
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

test('channel links cannot smuggle another route or change the trusted origin', () => {
  const channel = '?workspace=w&channel=c'
  for (const invalid of [
    '?channel=c',
    '?workspace=w&channelScope=all',
    '?workspace=w&issue=i&channelScope=all',
    '?workspace=w&thread=t&channelScope=all',
    '?workspace=w&project=p&document=d&mode=page&channelScope=all',
    '?workspace=w&channel=',
    '?workspace=w&channel=..',
    '?workspace=w&channel=a%2Fb',
    '?workspace=w&channel=' + 'x'.repeat(129),
    '?workspace=_w&channel=c',
    '?workspace=w&channel=c%23next',
    channel + '&channelScope=',
    channel + '&channelScope=project',
    channel + '&channelScope=all&channelScope=all',
    channel + '&workspace=w',
    channel + '&%63hannel=c',
    channel + '&issue=i',
    channel + '&project=p',
    channel + '&next=external',
    channel + '#',
    channel + '#/w/other/channel/second',
    '?workspace=w&issue=i#&channel=c',
    '#/w/w/channel/c',
    '#board' + channel,
    '?' + channel,
    channel + '&',
    channel + '&&channelScope=all',
    'api/../' + channel,
    'api/auth/me' + channel
  ])
    assert.equal(desktop(home + invalid, origin), false, invalid)
  assert(!desktop(tail + '/' + channel, origin))
  assert(!desktop(origin + '@example.invalid/' + channel, origin))
  assert(desktop(tail + '/' + channel, tail))
})

test('channel permissions recheck both the shell and the requesting frame after navigation', () => {
  const local = 'http://127.0.0.1:4317'
  const link = local + '/?workspace=w&channel=c'
  const wide = link + '&channelScope=all'
  const invalid = wide + '&channel=c'
  function permissions(url, requestingUrl) {
    const contents = { getURL: () => url, isDestroyed: () => false, isFocused: () => true }
    const frame = { requestingUrl, isMainFrame: true, securityOrigin: local }
    return [
      microphone(local, contents, 'media', { ...frame, mediaType: 'audio' }, local),
      microphone(local, contents, 'media', { ...frame, mediaTypes: ['audio'] }),
      canCopy(local, contents, 'clipboard-sanitized-write', frame)
    ]
  }
  assert.deepEqual(permissions(link, link), [true, true, true])
  assert.deepEqual(permissions(invalid, wide), [false, false, false])
  assert.deepEqual(permissions(wide, invalid), [false, false, false])
  assert.deepEqual(permissions(wide, wide), [true, true, true])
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

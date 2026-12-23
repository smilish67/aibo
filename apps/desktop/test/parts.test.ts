import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gist } from '../../../packages/canvas-bridge/src/cards.ts'
import { listener, wav } from '../../../packages/client/src/ears.ts'
import type { Visit } from '../src/web-history.ts'

// The browser's own objects, as far as these parts touch them.
const kept = new Map<string, string>()
Object.assign(globalThis, {
  location: new URL('http://127.0.0.1:4317/'),
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k)
  }
})
const { address, favourites, matching, plain } = await import('../src/web-history.ts')

test('the address bar opens what looks like an address and searches the rest', () => {
  assert.equal(address('localhost:5173'), 'http://localhost:5173/')
  assert.equal(address('127.0.0.1:3000/a?b=1'), 'http://127.0.0.1:3000/a?b=1')
  assert.equal(address('developer.mozilla.org/ko'), 'https://developer.mozilla.org/ko')
  assert.equal(address('한글.kr'), 'https://xn--bj0bj06e.kr/')
  assert.match(address('일렉트론 로그인 유지')!, /^https:\/\/www\.google\.com\/search\?q=/)
  assert.match(address('node 22.17 sqlite')!, /search\?q=node%2022\.17%20sqlite$/)
  for (const bad of ['', '  ', 'javascript:alert(1)', 'file:///etc/passwd', 'http://a:b@c.com'])
    assert.equal(address(bad), undefined, bad)
  // The room itself is never a page inside the room.
  assert.equal(address('http://127.0.0.1:4317/'), undefined)
})

test('visited pages keep no sign-in answers and favourites hold one page per site', () => {
  assert.equal(plain('https://a.com/cb?code=secret#token'), 'https://a.com/cb')
  assert.equal(plain('https://g.com/search?q=달&sid=9'), 'https://g.com/search?q=%EB%8B%AC')
  const at = Date.now()
  const all: Visit[] = [
    { url: 'https://a.com/x', title: '에이 문서', count: 9, at },
    { url: 'https://a.com/y', title: '에이 둘', count: 2, at },
    { url: 'https://old.com/', title: '예전', count: 9, at: at - 60 * 86_400_000 },
    { url: 'https://b.com/', title: '비', count: 3, at },
    { url: 'https://g.com/search?q=1', title: '검색', count: 50, at }
  ]
  assert.deepEqual(
    favourites(all).map((v) => v.url),
    ['https://a.com/x', 'https://b.com/', 'https://old.com/']
  )
  assert.deepEqual(
    matching(all, '에이 둘').map((v) => v.url),
    ['https://a.com/y']
  )
})

test('the open microphone finds sentences and ignores noise and its own voice', () => {
  const rate = 48000
  const seconds = 2048 / rate
  const sound = (volume: number) =>
    Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 5) * volume * Math.SQRT2)
  const hear = (parts: [seconds: number, volume: number][], over = false) => {
    const ear = listener(rate)
    const events: string[] = []
    let length = 0
    for (const [time, volume] of parts)
      for (let i = 0; i < time / seconds; i++) {
        const { event, audio } = ear.push(sound(volume), over)
        if (event) events.push(event)
        if (audio) length = audio.length * seconds
      }
    return { events, length }
  }
  const said = hear([
    [1, 0.002],
    [1.5, 0.1],
    [1, 0.002]
  ])
  assert.deepEqual(said.events, ['start', 'sure', 'end'])
  // The first syllable is kept, and so is the short silence that ended it.
  assert.ok(said.length > 1.8 && said.length < 3, String(said.length))
  // A pause for breath does not cut a sentence in two.
  assert.deepEqual(
    hear([
      [1, 0.002],
      [0.8, 0.1],
      [0.5, 0.002],
      [0.8, 0.1],
      [1, 0.002]
    ]).events,
    ['start', 'sure', 'end']
  )
  assert.deepEqual(
    hear([
      [1, 0.002],
      [0.17, 0.1],
      [1, 0.002]
    ]).events,
    ['start', 'dropped']
  )
  assert.deepEqual(hear([[5, 0.004]]).events, [])
  // While Aibo talks, what leaks from the speakers is not the user.
  assert.deepEqual(
    hear(
      [
        [1, 0.002],
        [2, 0.025]
      ],
      true
    ).events,
    []
  )
  assert.equal(
    hear(
      [
        [1, 0.002],
        [1, 0.15]
      ],
      true
    ).events[0],
    'start'
  )
  assert.equal(wav([sound(0.1)], rate).size, 44 + 4096)
})

test('a card shows the first words of a document, not its markup', () => {
  assert.equal(
    gist(
      '# 비교\n\n**SQLite**는 [가볍다](https://a.com).\n\n```js\ncode()\n```\n| 표 | 값 |\n---\n- `한 파일`에 담긴다',
      '비교'
    ),
    'SQLite는 가볍다.\n한 파일에 담긴다'
  )
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { AnimationClock } from '../../../packages/client/src/animation-clock.ts'
import { spokenAnswer } from '../../../packages/client/src/answer-voice.ts'

test('60 render deadlines per second at 60/75/90/120/144 Hz, no synthetic catch-up bursts', (t) => {
  for (const hz of [60, 75, 90, 120, 144, 240]) {
    const clock = new AnimationClock()
    const intervals = []
    for (let i = 0; i < 10 * hz; i++) {
      const dt = clock.tick(Math.round((i * 10000) / hz) / 10)
      if (dt) intervals.push(dt)
    }
    t.diagnostic(hz + ' Hz → ' + intervals.length + ' renders / 10 s')
    assert.equal(intervals.length, 600)
    assert.ok(Math.min(...intervals) > 6)
    assert.ok(clock.tick(30000) <= 90)
    assert.equal(clock.tick(30001), 0)
    clock.reset()
    assert.ok(clock.tick(39000) < 17)
  }
})
test('spoken replies select an emotion and keep credentials, code and long tails out of speech', () => {
  assert.equal(spokenAnswer('승인이 필요해요.').emotion, 'alert')
  assert.equal(spokenAnswer('작업을 완료했어요.').emotion, 'happy')
  assert.equal(spokenAnswer('저장하지 않았어요.').emotion, 'apologetic')
  assert.equal(spokenAnswer('무엇을 검토할까요?').emotion, 'thinking')
  assert.equal(spokenAnswer('안녕하세요.').emotion, 'neutral')
  const original =
    '인증번호 123456, password=test-value, https://example.invalid/secret \x60\x60\x60py\nprint(42)\n\x60\x60\x60 ' +
    '👩🏽‍💻'.repeat(500)
  const result = spokenAnswer(original)
  assert.ok(result.text.length <= 300)
  assert.doesNotMatch(result.text, /123456|test-value|secret|print|https:/)
  assert.match(result.text, /나머지는 화면/)
})

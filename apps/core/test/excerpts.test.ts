import test from 'node:test'
import assert from 'node:assert/strict'
import { scrub } from '../src/assistant/model.ts'

test('provider excerpts omit schedule codes, credentials and multiline private keys', () => {
  for (const field of [
    '암호: markerX!3',
    'Passcode: markerX!3',
    '비밀번호 markerX!3',
    '비밀 번호는 markerX!3',
    '인증 코드： markerX!3',
    'OTP markerX!3',
    '{"api_key":"markerX!3"}',
    'Cookie: sid=markerX!3',
    'Authorization: Basic markerX!3',
    '-----BEGIN RSA PRIVATE KEY-----\nmarkerX!3\n-----END RSA PRIVATE KEY-----',
    'https://a:markerX!3@example.invalid/path',
    'https://example.invalid/?token=markerX!3'
  ]) {
    const result = scrub('주간 회의 2029-02-03\n' + field + '\n2029-02-04')
    assert.doesNotMatch(result, /markerX/)
    assert.ok(result.startsWith('주간 회의 2029-02-03\n') && result.endsWith('\n2029-02-04'))
    assert.equal(scrub(result), result)
  }
  assert.equal(scrub('test\n-----BEGIN PRIVATE KEY-----\nsecret body'), 'test\n[가림]')
  assert.equal(scrub('회의 번호 １２３ ４５６ / 654321'), '회의 번호 [가림] / [가림]')
  assert.equal(scrub('2029-06-12 2029-07-15 / AIB-25'), '2029-06-12 2029-07-15 / AIB-25')
})

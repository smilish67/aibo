import test from 'node:test'
import assert from 'node:assert/strict'
import { scrub } from '../src/secrets.ts'

// A secret is a value, not a word. Whoever builds a sign-in screen writes these all day.
const ordinary = `비밀번호 재설정 화면 만들기
로그인할 때 비밀번호 틀리면 안내 문구 바꾸기
비밀번호: 영문+숫자 8자 이상
비밀번호 AIB-25 이슈와 같음
토큰 만료되면 다시 로그인하게 하기
토큰: 발급 후 1시간
인증 코드 입력 칸 6자리
Password reset page returns 500
Password must be 8 characters or longer
Fix secret rotation in CI
access token refresh fails after an hour
max_tokens=4096
password: string
const token = readToken()
password = process.env.DB_PASSWORD
Authorization: Bearer <token>
<input type="password" name="token" autocomplete="off">
パスワードの再設定画面を作る
トークンの有効期限は1時間
密码重置页面
令牌过期后重新登录
견적 합계 350000원
| 인증 모듈 | 350000 |
주문번호 123456
전화 02-1234-5678
commit 021ab2b, build 190108
2029-06-12 2029-07-15 / AIB-25`.split('\n')
test('the words password, token and code are read and written like any other', () => {
  for (const line of ordinary) assert.equal(scrub(line), line)
  assert.equal(scrub(ordinary.join('\n')), ordinary.join('\n'))
})

test('passwords, keys and codes are taken out, and what stands around them stays', () => {
  for (const [line, left] of [
    ['암호: markerX!3', '암호: [가림]'],
    ['Passcode: markerX!3', 'Passcode: [가림]'],
    ['비밀번호 markerX!3', '비밀번호 [가림]'],
    ['비밀 번호는 markerX!3 이에요', '비밀 번호는 [가림] 이에요'],
    ['인증 코드： markerX!3', '인증 코드： [가림]'],
    ['OTP markerX!3', 'OTP [가림]'],
    ['DB_PASSWORD=markerX', 'DB_PASSWORD=[가림]'],
    ['password: "markerX"', 'password: "[가림]"'],
    ['{"api_key":"markerX!3"}', '{"api_key":"[가림]"}'],
    ['{\\"api_key\\":\\"markerX!3\\"}', '{\\"api_key\\":\\"[가림]\\"}'],
    ['Cookie: sid=markerX!3; theme=dark', 'Cookie: [가림]'],
    ['Authorization: Basic markerX!3', 'Authorization: Basic [가림]'],
    ['bearer token: markerX3', 'bearer token: [가림]'],
    ['パスワードは markerX3 です', 'パスワードは [가림] です'],
    ['密码：markerX3', '密码：[가림]'],
    ['-----BEGIN RSA PRIVATE KEY-----\nmarkerX!3\n-----END RSA PRIVATE KEY-----', '[가림]'],
    ['https://a:markerX!3@example.invalid/path', 'https://a:[가림]@example.invalid/path'],
    ['https://example.invalid/?token=markerX!3', 'https://example.invalid/?token=[가림]'],
    ['ghp_markerXmarkerX3', '[가림]']
  ]) {
    const text = '주간 회의 2029-02-03\n' + line + '\n2029-02-04'
    const result = scrub(text)
    assert.equal(result, '주간 회의 2029-02-03\n' + left + '\n2029-02-04')
    assert.equal(scrub(result), result)
  }
  assert.equal(scrub('test\n-----BEGIN PRIVATE KEY-----\nsecret body'), 'test\n[가림]')
})

test('six digits are a code next to a word that says so, and else an amount', () => {
  assert.equal(scrub('인증번호 482913'), '인증번호 [가림]')
  assert.equal(scrub('Your verification code is 482 913'), 'Your verification code is [가림]')
  assert.equal(scrub('회의 번호 １２３ ４５６ / 654321'), '회의 번호 [가림] / [가림]')
  assert.equal(scrub('482913'), '[가림]')
  assert.equal(scrub('인증 심사 비용 350000원'), '인증 심사 비용 350000원')
})

test('ids that happen to contain 2fa and six digits stay whole', () => {
  for (const id of [
    '8796395a-f5ae-4635-b786-3242fa556441',
    'b2b769a2-2fa8-2451-9c8c-19d83143dcdd',
    'b2b769a2-7c1e-4451-9c8c-19d83143d2fa',
    'turn-2fa697315db830fcf1136c0d0dfa87e5fa039f5e611a6aa07947d4769ce252e2',
    'turn-70c2fa15db.482913.fcf1136c0d0dfa87e5fa039f5e611a6aa'
  ]) {
    assert.equal(scrub(id), id)
    const list = `document “회의록” (${id}) report-2024 v2-final, document “회의록”`
    assert.equal(scrub(list), list)
  }
  assert.equal(scrub('2FA: 556441'), '2FA: [가림]')
  assert.equal(scrub('2fa는 482 913이에요'), '2fa는 [가림]이에요')
  assert.equal(scrub('OTP556441'), 'OTP[가림]')
})

test('quoted passphrases are covered even without digits', () => {
  assert.equal(scrub('{"password":"sample phrase"}'), '{"password":"[가림]"}')
  assert.equal(scrub('password="maple tree"'), 'password="[가림]"')
})

test('a long text is read in a moment, whatever is in it', () => {
  const begin = Date.now()
  for (const text of [
    'token' + ' '.repeat(200000),
    'token="'.repeat(20000),
    '비밀번호 재설정 | 350000\n'.repeat(40000)
  ])
    scrub(text)
  assert.ok(Date.now() - begin < 3000)
})

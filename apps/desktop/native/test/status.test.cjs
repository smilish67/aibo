const test = require('node:test')
const assert = require('node:assert/strict')
const { read, answer, Reports } = require('../status.cjs')

const b64 = (text) => Buffer.from(text).toString('base64')

test('a report is read as the protocol describes it', () => {
  assert.equal(read('?'), 'ask')
  assert.equal(
    answer,
    '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\'
  )
  // What Antigravity CLI 1.6.2 and Claude Code 2.1.355 really send.
  assert.deepEqual(read('state=working:app=antigravity:title=' + b64('텍스트 파일 생성')), {
    state: 'working',
    id: '',
    kind: undefined,
    progress: undefined,
    app: 'antigravity',
    title: '텍스트 파일 생성',
    say: undefined
  })
  const asked = read('state=blocked:app=claude-code:kind=permission:msg=' + b64('trust this folder'))
  assert.deepEqual([asked.kind, asked.say], ['permission', 'trust this folder'])
  assert.equal(read(' state = working : progress = 40 ').progress, 40)
  assert.equal(read('state=working:state=done').state, 'done', 'the last value of a key counts')
  assert.equal(read('state=idle:session=abc:broken:=x:UP=1').state, 'idle', 'unknown pairs are skipped')
  assert.equal(read('state=blocked:kind=magic').kind, undefined)
  assert.equal(read('state=done:kind=auth:progress=10').kind, undefined)
  assert.equal(read('state=working:progress=101').progress, undefined)
  assert.equal(read('state=working:app=' + 'a'.repeat(33)).app, undefined)
})

test('a report that breaks a rule is dropped whole', () => {
  for (const bad of [
    '',
    'app=claude-code',
    'state=thinking',
    'state=working:id=',
    'state=working:id=a//b',
    'state=working:id=' + 'a/'.repeat(8) + 'a',
    'state=working:id=' + 'a'.repeat(33),
    'state=working:title=' + b64('두\n줄'),
    'state=working:title=' + b64('\u0085'),
    'state=working:title=a_b',
    'state=working:title=' + Buffer.from([0xff, 0xfe]).toString('base64'),
    'state=working:title=' + b64('a'.repeat(193)),
    'state=working:msg=' + b64('a'.repeat(2049)),
    'state=working:' + 'k'.repeat(17) + '=1',
    'state=working:x=' + 'a'.repeat(4096)
  ])
    assert.equal(read(bad), undefined, bad.slice(0, 60))
  assert.equal(read('state=done:msg=' + b64('끝\u202e났어요\u200b')).say, '끝났어요')
})

test('records replace, nest, clear and rest', () => {
  const all = new Reports()
  const tell = (data) => all.apply(read(data))
  assert.deepEqual(all.sum(), {})
  tell('state=working:app=claude-code:title=' + b64('로그인'))
  tell('state=working:id=a')
  tell('state=blocked:id=a/b:kind=question')
  assert.equal(all.sum().state, 'working', 'the program itself speaks first')
  assert.equal(all.sum().title, '로그인')
  assert.deepEqual(
    all.sum().parts.map((r) => [r.id, r.state]),
    [
      ['a', 'working'],
      ['a/b', 'blocked']
    ]
  )
  tell('state=idle:app=claude-code')
  assert.equal(all.sum().title, undefined, 'a report replaces its record completely')
  tell('state=clear:id=a')
  assert.equal(all.sum().parts.length, 0)
  tell('state=clear')
  assert.deepEqual(all.sum(), {})
  tell('state=working:id=x:app=build')
  tell('state=blocked:id=x/y:kind=auth')
  assert.deepEqual(
    [all.sum().state, all.sum().app],
    ['blocked', 'build'],
    'parts speak when no root does'
  )
  tell('state=done:id=z')
  all.rest(false)
  assert.deepEqual(
    all.sum().parts.map((r) => r.id),
    ['z']
  )
  all.seen()
  assert.equal(all.sum().state, 'idle')
  all.rest(true)
  assert.deepEqual(all.sum(), {})
  for (let i = 0; i < 80; i++) tell('state=idle:id=n' + i)
  assert.equal(all.records.size, 64)
  assert.ok(!all.records.has('n0') && all.records.has('n79'))
})

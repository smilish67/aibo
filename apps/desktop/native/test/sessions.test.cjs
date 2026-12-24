const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { Sessions } = require('../sessions.cjs')

const target = { projectId: 'p', areaId: 'main', tabId: 's' }
// A stand-in for an agent's terminal interface. It behaves like the real ones: it asks whether
// status reports are understood, first wants its folder trusted, and then takes requests.
const agent = `
const b64 = (t) => Buffer.from(t).toString('base64')
const say = (state, more = {}) => {
  let s = 'state=' + state + ':app=antigravity'
  for (const [k, v] of Object.entries(more)) s += ':' + k + '=' + (k === 'kind' ? v : b64(v))
  process.stdout.write('\\x1b]7501;' + s + '\\x1b\\\\')
}
process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
let buffer = '', mode = 'probe', heard = []
process.stdout.write('\\x1b]7501;?\\x1b\\\\\\x1b[c\\x1b]11;?\\x1b\\\\')
process.stdin.on('data', (d) => {
  buffer += d
  if (mode === 'probe' && buffer.includes('kinds=permission') && buffer.includes('?1;2c') && buffer.includes('rgb:')) {
    require('node:fs').writeFileSync('probe.txt', buffer)
    buffer = ''; mode = 'trust'
    process.stdout.write('이 폴더를 믿을까요?\\r\\n')
    say('blocked', { kind: 'permission', msg: 'Trust this folder?' })
  } else if (mode === 'trust' && buffer.includes('\\r')) {
    buffer = ''; mode = 'ready'
    process.stdout.write('\\x1b[?2004h> ')
    say('idle')
  } else if (mode === 'ready' && buffer.endsWith('\\r')) {
    const text = buffer.replace(/\\x1b\\[20[01]~/g, '').trim()
    if (!text) { buffer = ''; return }
    heard.push(buffer); buffer = ''
    require('node:fs').writeFileSync('heard.json', JSON.stringify(heard))
    say('working')
    setTimeout(() => say('working', { title: '파일 작성' }), 30)
    setTimeout(() => { process.stdout.write(text.split('\\n')[0] + ' 했어요\\r\\n> '); say('done', { title: '파일 작성', msg: '다 했어요.' }) }, 150)
  }
})
process.on('SIGHUP', () => { say('idle'); setTimeout(() => process.exit(0), 50) })
`

function room(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'aibo-sessions-'))
  writeFileSync(join(cwd, 'agent.cjs'), agent)
  const sessions = new Sessions()
  const changes = []
  sessions.on('change', (c) => changes.push(c))
  t.after(async () => {
    await sessions.stopAll()
    rmSync(cwd, { recursive: true, force: true })
  })
  const spec = {
    file: process.execPath,
    args: [join(cwd, 'agent.cjs')],
    cwd,
    env: { HOME: cwd, LANG: 'C.UTF-8', PATH: '/usr/bin:/bin' }
  }
  const until = async (check) => {
    while (!check()) {
      if (t.signal.aborted) throw Error('waited in vain, last ' + JSON.stringify(changes.at(-1)))
      await delay(15)
    }
  }
  return { cwd, sessions, changes, spec, until, last: () => changes.at(-1) }
}

test(
  'an agent without a window reports, waits for its person and takes requests',
  { timeout: 20000 },
  async (t) => {
    const { cwd, sessions, changes, spec, until, last } = room(t)
    sessions.start(target, spec)
    assert.equal(sessions.type(target, '첫 번째 부탁\n둘째 줄\x1b[31m'), 'waiting')
    await until(() => last()?.state === 'blocked')
    const probe = readFileSync(join(cwd, 'probe.txt'), 'utf8')
    assert.ok(probe.includes('\x1b]11;rgb:0b0b/0c0c/1111\x1b\\'), 'it can ask for the colours')
    assert.deepEqual(
      [last().kind, last().say, last().app, last().used],
      ['permission', 'Trust this folder?', 'antigravity', false]
    )
    await delay(900)
    assert.equal(last().state, 'blocked', 'a request never answers a question meant for the person')

    // The person looks at it and agrees. Only then does the request go in, in one piece.
    const seen = []
    const viewer = { send: (e) => seen.push(e) }
    sessions.open(target, viewer, 100, 30, spec)
    await until(() =>
      seen
        .map((e) => e.data ?? '')
        .join('')
        .includes('믿을까요')
    )
    sessions.write(target, viewer, '\r')
    await until(() => last().state === 'done')
    assert.deepEqual([last().title, last().say, last().used], ['파일 작성', '다 했어요.', true])
    assert.ok(changes.some((c) => c.state === 'working' && c.title === '파일 작성'))
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'heard.json'), 'utf8')), [
      '\x1b[200~첫 번째 부탁\n둘째 줄[31m\x1b[201~\r'
    ])
    assert.match(await sessions.read(target), /첫 번째 부탁 했어요/)

    sessions.seen(target)
    await until(() => last().state === 'idle')
    // Half a sentence of the person is not mixed with another request.
    sessions.write(target, viewer, '쓰던 말')
    assert.throws(() => sessions.type(target, '다른 부탁'), /busy/)
    sessions.write(target, viewer, '\x03')
    // Neither is something they have pasted. No Enter in there sends it, however many pieces it has.
    const pasted = []
    sessions.on('pasted', ({ target: { tabId }, text }) => pasted.push([tabId, text]))
    for (const piece of ['\x1b[200~남의 글\r둘째', ' 줄\r\x1b[20', '1~'])
      sessions.write(target, viewer, piece)
    assert.deepEqual(pasted, [['s', '남의 글\r둘째 줄\r']])
    assert.throws(() => sessions.type(target, '다른 부탁'), /busy/)
    sessions.write(target, viewer, '\x03')
    // A phone sends in one piece what was written there.
    sessions.write(target, viewer, '\x1b[200~폰에서 쓴 말\x1b[201~', true)
    assert.equal(pasted.length, 1)
    assert.throws(() => sessions.type(target, '다른 부탁'), /busy/)
    sessions.write(target, viewer, '\x03')
    sessions.leave(target, viewer)
    sessions.end(target)
    await until(() => !last().alive)
    assert.equal(last().exitCode, 0)
    assert.equal(last().state, undefined, 'nothing it says on its way out counts')
    assert.throws(() => sessions.type(target, '늦은 부탁'), /gone/)
    await assert.rejects(sessions.read(target), /gone/)
  }
)

test(
  'a plain shell reports what runs in it and can start with a command',
  { timeout: 20000 },
  async (t) => {
    const { cwd, sessions, changes, spec, until, last } = room(t)
    const shell = {
      ...spec,
      file: '/bin/bash',
      args: ['--noprofile', '--norc', '-i'],
      env: { ...spec.env, PS1: '\\[\\e]133;A\\a\\]준비> ' },
      enter: 'echo $((6*7))'
    }
    sessions.start(target, shell)
    const text = async () => sessions.read(target)
    while (!(await text()).includes('42')) await delay(20)
    assert.equal((await text()).split('echo $((6*7))').length, 2)
    sessions.type(target, 'printf "\\033]7501;state=working:app=codex\\007"; sleep 0.4')
    await until(() => last()?.state === 'working' && last().app === 'codex')
    await until(() => !last().state)
    assert.equal(last().alive, true, 'the prompt is back, so the agent is gone')
    sessions.type(target, 'exit 4')
    await until(() => !last().alive)
    assert.equal(last().exitCode, 4)
    assert.ok(changes.every((c) => !('viewer' in c)))
    assert.ok(cwd)
  }
)

test(
  'wrapped lines read as one and the end of the app ends everything',
  { timeout: 20000 },
  async (t) => {
    const { sessions, spec, until, last } = room(t)
    sessions.start(target, {
      ...spec,
      args: ['-e', "console.log('가'.repeat(70)); setInterval(()=>{},1e3); process.on('SIGHUP',()=>{})"]
    })
    while (!(await sessions.read(target)).includes('가')) await delay(20)
    assert.equal(await sessions.read(target), '가'.repeat(70))
    const began = Date.now()
    await sessions.stopAll(200)
    assert.ok(Date.now() - began < 1500, 'a program that will not go does not hold up the app')
    await until(() => last() && !last().alive)
  }
)

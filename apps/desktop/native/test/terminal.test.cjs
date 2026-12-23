const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setImmediate: tick, setTimeout: delay } = require('node:timers/promises')
const pty = require('node-pty')
const { installTerminal } = require('../terminal.cjs')
const { Sessions } = require('../sessions.cjs')

const origin = 'http://127.0.0.1:4317'
const target = { projectId: 'p', areaId: 'worktree-1', tabId: 't' }
const spec = { file: 'shell', args: [], env: { TERM: 'xterm-256color' }, cwd: '/tmp' }

function windowFor(
  t,
  resolve,
  { session = { cookies: new EventEmitter() }, sessions = new Sessions() } = {}
) {
  const events = []
  const frame = {
    url: origin + '/',
    send: (channel, id, msg) => events.push({ channel, id, ...msg })
  }
  const wc = Object.assign(new EventEmitter(), {
    mainFrame: frame,
    ipc: new EventEmitter(),
    session,
    getURL: () => frame.url,
    isDestroyed: () => false
  })
  const sender = { sender: wc, senderFrame: frame }
  const emit = (event, ...args) => wc.ipc.emit('aibo:terminal', event, ...args)
  const send = (...args) => emit(sender, ...args)
  installTerminal({ webContents: wc }, origin, resolve, sessions)
  t.after(async () => {
    wc.emit('destroyed')
    await sessions.stopAll(0)
  })
  const types = () => events.map((e) => e.type)
  const text = () => events.map((e) => e.data ?? '').join('')
  return {
    wc,
    sender,
    sessions,
    send,
    emit,
    events,
    types,
    text,
    async until(check) {
      while (!check() && !t.signal.aborted) await delay(10)
    },
    open: (id = 'id', dest = target) => send('open', id, dest, 80, 24)
  }
}

function processes(t) {
  const all = []
  t.mock.method(pty, 'spawn', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      file,
      args,
      options,
      onData: (fn) => child.on('data', fn),
      onExit: (fn) => child.on('exit', fn),
      kill: t.mock.fn(() => child.emit('exit', { exitCode: 0 })),
      resize: t.mock.fn(),
      write: t.mock.fn(),
      pause: t.mock.fn(),
      resume: t.mock.fn()
    })
    all.push(child)
    return child
  })
  return all
}
const calls = (fn) => fn.mock.calls.map((c) => c.arguments)

test('only the local main document can open a validated target and operate its PTY', async (t) => {
  const children = processes(t)
  const resolve = t.mock.fn(async () => spec)
  const w = windowFor(t, resolve)
  assert.throws(() => installTerminal({}, 'https://remote.invalid', resolve, w.sessions))
  const open = ['open', 'id', target, 80, 24]
  w.emit({ ...w.sender, sender: {} }, ...open)
  w.emit({ ...w.sender, senderFrame: { ...w.wc.mainFrame } }, ...open)
  for (const url of ['https://remote.invalid/', origin + '/api/auth/me', origin + '.invalid/']) {
    w.wc.mainFrame.url = url
    w.open()
  }
  w.wc.mainFrame.url = origin + '/?workspace=w&issue=i'
  for (const field of ['file', 'env', 'args', 'cwd']) w.open('id', { ...target, [field]: 'rejected' })
  w.open('id', { ...target, areaId: '../invalid' })
  for (const cols of [0, -1, 1.2, Infinity, '24', 1001]) w.send('open', 'id', target, cols, 24)
  assert.equal(resolve.mock.callCount(), 0)
  w.open()
  w.open()
  w.send('resize', 'id', 91, 27)
  await tick()
  assert.deepEqual(calls(resolve), [[target]])
  const [child] = children
  assert.equal(child.options.cols, 91)
  assert.deepEqual(child.options.env, spec.env)
  w.send('write', 'id', 'x'.repeat(65537))
  w.send('write', 'id', 123)
  w.emit({ ...w.sender, senderFrame: {} }, 'write', 'id', 'cross-frame')
  w.send('resize', 'id', 1, 501)
  w.send('write', 'id', '한글')
  w.send('resize', 'id', 110, 40)
  assert.deepEqual(calls(child.write), [['한글']])
  assert.deepEqual(calls(child.resize), [[110, 40]])
  await w.until(() => w.types().includes('ready'))
  await delay(10)
  child.emit('data', 'a'.repeat(262144))
  assert.equal(child.pause.mock.callCount(), 1)
  w.send('ack', 'id', 262145)
  assert.equal(child.resume.mock.callCount(), 0)
  w.send('ack', 'id', 262144)
  await w.until(() => child.resume.mock.callCount())
  w.wc.mainFrame.url = origin + '/api/auth/me'
  child.emit('data', 'never forward')
  assert.deepEqual(w.types(), ['ready', 'data'])
  assert.equal(child.kill.mock.callCount(), 0, 'the work goes on without the window')
})

test('a session goes on after its tab closes and shows its screen wherever it is opened again', async (t) => {
  const children = processes(t)
  const w = windowFor(t, async () => spec)
  w.open()
  await w.until(() => w.types().includes('ready'))
  const [child] = children
  child.emit('data', '첫 줄\r\n\x1b[31m빨강\x1b[0m')
  await w.until(() => w.text().includes('빨강'))
  w.send('close', 'id')
  w.send('write', 'id', 'never')
  child.emit('data', ' 이어서\x1b[?1006h\x1b[?1000h\x1b[?25l')
  await delay(10)
  assert.equal(w.events.length, 2)
  assert.equal(child.kill.mock.callCount(), 0)

  w.open('again')
  await w.until(() => w.events.some((e) => e.id === 'again' && e.data))
  assert.equal(children.length, 1, 'the same process')
  const screen = w.events
    .filter((e) => e.id === 'again')
    .map((e) => e.data ?? '')
    .join('')
  assert.match(screen, /첫 줄\r\n\x1b\[31m빨강.*이어서/s)
  assert.ok(
    screen.includes('\x1b[?1000h') && screen.includes('\x1b[?1006h') && screen.endsWith('\x1b[?25l')
  )

  // Another place, here a second window, takes it over with its own size.
  const other = windowFor(t, async () => spec, { sessions: w.sessions, session: w.wc.session })
  other.send('open', 'there', target, 100, 30)
  await other.until(() => other.text().includes('이어서'))
  assert.equal(w.events.at(-1).type, 'moved')
  assert.deepEqual(calls(child.resize), [[100, 30]])
  w.send('write', 'again', 'never')
  other.send('write', 'there', 'ok')
  assert.deepEqual(calls(child.write), [['ok']])
  // A reload only stops looking.
  other.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  child.emit('data', '1')
  assert.equal(other.events.at(-1).data, '1')
  other.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  other.wc.emit('render-process-gone')
  other.wc.emit('destroyed')
  assert.equal(other.wc.ipc.listenerCount('aibo:terminal'), 0)
  assert.equal(child.kill.mock.callCount(), 0)

  // What it prints before anyone has seen its screen comes exactly once.
  w.open('third')
  await tick()
  child.emit('data', '둘')
  child.emit('data', '셋')
  await w.until(() => w.text().endsWith('셋') && w.events.at(-1).id === 'third')
  assert.equal(
    w.events
      .filter((e) => e.id === 'third')
      .map((e) => e.data ?? '')
      .join('')
      .split('둘').length,
    2
  )
  w.wc.session.cookies.emit(
    'changed',
    {},
    { name: 'aibo_session', domain: '127.0.0.1' },
    'expired',
    true
  )
  assert.equal(child.kill.mock.callCount(), 1)
  assert.equal(w.events.at(-1).type, 'stopped')
})

test('a cancelled or refused start leaves nothing behind', async (t) => {
  const children = processes(t)
  const pending = Promise.withResolvers()
  let answer = () => pending.promise
  const w = windowFor(t, () => answer())
  w.open()
  w.send('close', 'id')
  pending.resolve(spec)
  await tick()
  assert.equal(children.length, 0)
  answer = async () => {
    throw Error('private')
  }
  w.open()
  await tick()
  assert.deepEqual(w.events, [{ channel: 'aibo:terminal', id: 'id', type: 'error' }])
  answer = async () => spec
  w.open()
  await tick()
  children[0].emit('exit', { exitCode: 3 })
  await w.until(() => w.types().includes('exit'))
  assert.equal(w.events.at(-1).exitCode, 3)
  assert.equal(w.sessions.list().length, 0)
  w.open()
  await tick()
  assert.equal(children.length, 2, 'the next look starts it again')
})

test('a window that hardly draws never holds up the work', async (t) => {
  const children = processes(t)
  const w = windowFor(t, async () => spec)
  w.open()
  await w.until(() => w.types().includes('ready'))
  await delay(10)
  const [child] = children
  const big = 'x'.repeat(79) + '\r\n'
  child.emit('data', big.repeat(3400))
  await w.until(() => child.pause.mock.callCount())
  await w.until(() => child.resume.mock.callCount())
  const before = w.events.length
  child.emit('data', '못 본 줄\r\n')
  await delay(20)
  assert.equal(w.events.length, before, 'it gets nothing while it is behind')
  const owed = w.events.reduce((n, e) => n + (e.data?.length ?? 0), 0)
  w.send('ack', 'id', owed)
  await w.until(() => w.events.length > before)
  assert.ok(w.events.at(-1).data.startsWith('\x1bc'))
  assert.match(w.events.at(-1).data, /못 본 줄/)
  child.emit('data', '그다음')
  assert.equal(w.events.at(-1).data, '그다음')
})

test(
  'real CLI process gets a PTY, private cwd, UTF-8 input, resize and exit status',
  { timeout: 10000 },
  async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'aibo-terminal-'))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    const w = windowFor(t, async () => ({
      file: process.execPath,
      cwd,
      env: {
        HOME: cwd,
        LANG: 'C.UTF-8',
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {})
      },
      args: [
        '-e',
        [
          'if(!process.stdin.isTTY || !process.stdout.isTTY || process.cwd()!==process.env.HOME) process.exit(2)',
          // libuv may deliver input before SIGWINCH refreshes stdout's cached size.
          // Observe both events in either order while still sending them back-to-back.
          'let input,size',
          "function report(){if(!input || !size) return; console.log(size+' '+input); process.exitCode=7; process.stdin.pause()}",
          "process.stdout.once('resize',()=>{size=process.stdout.columns+'x'+process.stdout.rows; report()})",
          "process.stdin.once('data',data=>{input=data.toString().trim().toUpperCase(); report()})",
          "console.log('PTY-ready')"
        ].join(';')
      ]
    }))
    w.open()
    await w.until(
      () => w.text().includes('PTY-ready') || w.types().some((v) => v === 'exit' || v === 'error')
    )
    w.send('resize', 'id', 89, 31)
    w.send('write', 'id', '가나다 abc\r')
    await w.until(() => w.types().some((v) => v === 'exit' || v === 'error'))
    assert.match(w.text(), /89x31 가나다 ABC/)
    assert.equal(w.events.at(-1).exitCode, 7)
  }
)

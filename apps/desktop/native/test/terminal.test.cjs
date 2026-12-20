const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setImmediate: tick, setTimeout: delay } = require('node:timers/promises')
const pty = require('node-pty')
const { installTerminal } = require('../terminal.cjs')

const origin = 'http://127.0.0.1:4317'
const target = { projectId: 'p', areaId: 'worktree-1', tabId: 't' }
const spec = { file: 'shell', args: [], env: { TERM: 'xterm-256color' }, cwd: '/tmp' }

function windowFor(t, resolve, session = { cookies: new EventEmitter() }) {
  const events = []
  const frame = { url: origin + '/', send: (channel, id, msg) => events.push({ channel, id, ...msg }) }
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
  const stop = installTerminal({ webContents: wc }, origin, resolve)
  t.after(() => wc.emit('destroyed'))
  return {
    wc,
    sender,
    send,
    emit,
    events,
    stop,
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
      kill: t.mock.fn(),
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

test('only the local main document can open a validated target and operate its PTY', async (t) => {
  const children = processes(t)
  const resolve = t.mock.fn(async () => spec)
  const w = windowFor(t, resolve)
  assert.throws(() => installTerminal({}, 'https://remote.invalid', resolve))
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
  assert.deepEqual(
    resolve.mock.calls.map((c) => c.arguments),
    [[target]]
  )
  const [child] = children
  assert.equal(child.options.cols, 91)
  assert.deepEqual(child.options.env, spec.env)
  w.send('write', 'id', 'x'.repeat(65537))
  w.send('write', 'id', 123)
  w.emit({ ...w.sender, senderFrame: {} }, 'write', 'id', 'cross-frame')
  w.send('resize', 'id', 1, 501)
  w.send('write', 'id', '한글')
  w.send('resize', 'id', 110, 40)
  assert.deepEqual(
    child.write.mock.calls.map((c) => c.arguments),
    [['한글']]
  )
  assert.deepEqual(
    child.resize.mock.calls.map((c) => c.arguments),
    [[110, 40]]
  )
  child.emit('data', 'a'.repeat(262144))
  assert.equal(child.pause.mock.callCount(), 1)
  w.send('ack', 'id', 262145)
  assert.equal(child.resume.mock.callCount(), 0)
  w.send('ack', 'id', 262144)
  assert.equal(child.resume.mock.callCount(), 1)
  w.wc.mainFrame.url = origin + '/api/auth/me'
  child.emit('data', 'never forward')
  assert.equal(child.kill.mock.callCount(), 1)
  assert.deepEqual(
    w.events.map((e) => e.type),
    ['ready', 'data']
  )
})

test('cancel outstanding resolutions and ignore stale output after close, change or logout', async (t) => {
  const children = processes(t)
  const pending = Promise.withResolvers()
  const w = windowFor(t, async () => pending.promise)
  w.open()
  w.send('close', 'id')
  pending.resolve(spec)
  await tick()
  assert.equal(children.length, 0)
  w.open()
  const other = windowFor(t, async () => spec, w.wc.session)
  other.open()
  assert.equal(other.events.at(-1).type, 'busy')
  other.open('area', { ...target, areaId: 'worktree-2' })
  other.open('project', { ...target, projectId: 'p2' })
  await tick()
  assert.equal(children.length, 3)
  w.send('write', 'area', 'never')
  w.send('write', 'project', 'never')
  assert.ok(children.every((c) => c.write.mock.callCount() === 0))
  w.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  assert.ok(children.every((c) => c.kill.mock.callCount() === 0))
  w.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  assert.equal(children.filter((c) => c.kill.mock.callCount()).length, 1)
  w.wc.session.cookies.emit(
    'changed',
    {},
    { name: 'aibo_session', domain: '127.0.0.1' },
    'expired',
    true
  )
  assert.ok(children.every((c) => c.kill.mock.callCount() === 1))
  w.open()
  await tick()
  for (const child of children.slice(0, 3)) child.emit('data', 'stale')
  assert.deepEqual(
    w.events.map((e) => e.type),
    ['ready', 'stopped', 'ready']
  )
  w.wc.emit('destroyed')
  assert.equal(children.at(-1).kill.mock.callCount(), 1)
  assert.equal(w.wc.ipc.listenerCount('aibo:terminal'), 0)
})

test('resolution failure is opaque, retry and renderer crash release the reservation', async (t) => {
  const children = processes(t)
  let fail = true
  const w = windowFor(t, async () => {
    if (fail) throw new Error('private')
    return spec
  })
  w.open()
  await tick()
  assert.deepEqual(w.events, [{ channel: 'aibo:terminal', id: 'id', type: 'error' }])
  fail = false
  w.open()
  await tick()
  w.wc.emit('render-process-gone')
  assert.equal(children[0].kill.mock.callCount(), 1)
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
    const output = () => w.events.map((e) => e.data).join('')
    while (!output().includes('PTY-ready') && !t.signal.aborted) {
      assert.ok(!w.events.some((e) => e.type === 'exit' || e.type === 'error'))
      await delay(15)
    }
    w.send('resize', 'id', 89, 31)
    w.send('write', 'id', '가나다 abc\r')
    while (!w.events.some((e) => e.type === 'exit' || e.type === 'error') && !t.signal.aborted)
      await delay(15)
    assert.match(output(), /89x31 가나다 ABC/)
    assert.equal(w.events.at(-1).exitCode, 7)
  }
)

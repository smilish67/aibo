const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setImmediate: tick } = require('node:timers/promises')
const { attention } = require('../attention.cjs')
require('../words.cjs').speak('ko')

function desk({ supported = true, staying = false } = {}) {
  const calls = []
  const windows = []
  const notes = []
  const window = (focused = false) => {
    const win = Object.assign(new EventEmitter(), {
      webContents: {},
      gone: false,
      isDestroyed: () => win.gone,
      isFocused: () => focused,
      isMinimized: () => true,
      flashFrame: (on) => calls.push('flash ' + on),
      restore: () => calls.push('restore'),
      minimize: () => calls.push('minimize'),
      show() {},
      focus() {
        focused = true
        win.emit('focus')
      },
      close() {
        let stopped = false
        both.closing(win, { preventDefault: () => (stopped = true) })
        if (!stopped) win.gone = true
      }
    })
    windows.push(win)
    return win
  }
  class Notification extends EventEmitter {
    static isSupported = () => supported
    constructor(options) {
      super()
      Object.assign(this, options)
      notes.push(this)
    }
    show() {}
    close() {
      this.emit('close')
    }
  }
  const sessions = Object.assign(new EventEmitter(), { running: [], list: () => sessions.running })
  const dialog = {
    answer: 2,
    async showMessageBox(...given) {
      calls.push(given.at(-1).message)
      return { response: dialog.answer }
    }
  }
  const BrowserWindow = { getAllWindows: () => windows }
  const name = (id) => ({ t1: '시험 쓰기' })[id]
  const both = attention({
    BrowserWindow,
    Notification,
    dialog,
    sessions,
    name,
    staying: () => staying,
    reopen: () => calls.push('reopen')
  })
  return { ...both, window, notes, calls, sessions, dialog }
}
const news = {
  target: { projectId: 'p', areaId: 'main', tabId: 't' },
  title: '로그인',
  body: '끝났어요'
}

test('a session calls only someone who looks elsewhere, and a click leads to it', () => {
  const d = desk()
  d.notice(news)
  const win = d.window()
  const seen = []
  d.sessions.on('show', (...args) => seen.push(args))
  d.notice(news)
  d.notice({ ...news, body: '확인이 필요해요' })
  assert.deepEqual(
    d.notes.map((n) => [n.title, n.body]),
    [
      ['로그인', '끝났어요'],
      ['로그인', '확인이 필요해요']
    ]
  )
  d.notes[1].emit('click')
  assert.deepEqual(seen, [['t', win.webContents]])
  assert.deepEqual(d.calls.slice(0, 3), ['flash true', 'flash true', 'restore'])
  assert.ok(d.calls.includes('flash false'))
  d.notice(news)
  assert.equal(d.notes.length, 2, 'the person is here now')

  const quiet = desk({ supported: false })
  quiet.window()
  quiet.notice(news)
  assert.deepEqual([quiet.notes.length, quiet.calls], [0, ['flash true']])
})

test('the last window asks before it stops agents at work', async () => {
  const d = desk()
  const [first, last] = [d.window(), d.window()]
  d.sessions.running = [{ state: 'working', target: { tabId: 't1' } }, { state: 'idle' }]
  first.close()
  assert.deepEqual([first.gone, d.calls], [true, []])
  for (const [answer, happens] of [
    [2, []],
    [0, ['minimize']]
  ]) {
    d.calls.length = 0
    d.dialog.answer = answer
    last.close()
    last.close()
    await tick()
    assert.deepEqual(d.calls, ['‘시험 쓰기’ 일을 하고 있어요', ...happens])
    assert.equal(last.gone, false)
  }
  d.sessions.running.push({ state: 'blocked', target: { tabId: 't2' } })
  d.calls.length = 0
  d.dialog.answer = 1
  last.close()
  await tick()
  assert.deepEqual([last.gone, d.calls], [true, ['세션 2개가 일하고 있어요']])

  const idle = desk()
  const only = idle.window()
  idle.sessions.running = [{ state: 'done' }, { state: 'idle' }, {}]
  only.close()
  assert.deepEqual([only.gone, idle.calls], [true, []])
})

test('with a phone connected the work goes on without a window', async () => {
  const d = desk({ staying: true })
  const win = d.window()
  d.sessions.running = [{ state: 'working', target: { tabId: 't1' } }]
  win.close()
  assert.deepEqual([win.gone, d.calls], [true, []], 'nothing stops, so nothing is asked')
  d.notice(news)
  assert.equal(d.notes.length, 1)
  d.notes[0].emit('click')
  assert.deepEqual(d.calls, ['reopen'])

  d.calls.length = 0
  for (const [answer, ends] of [
    [0, false],
    [1, true]
  ]) {
    d.dialog.answer = answer
    const [first, second] = await Promise.all([d.mayQuit(), d.mayQuit()])
    assert.deepEqual([first, second], [ends, false], 'one question at a time')
  }
  assert.deepEqual(d.calls, ['‘시험 쓰기’ 일을 하고 있어요', '‘시험 쓰기’ 일을 하고 있어요'])
  d.sessions.running = []
  assert.equal(await d.mayQuit(), true)
})

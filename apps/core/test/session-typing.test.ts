import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

// What is typed into a session's terminal, with a stand-in for the program and for its screen. Both
// come with the window and are not installed where only the core is.
const require = createRequire(import.meta.url)
const Module = require('node:module')
const resolve = Module._resolveFilename
Module._resolveFilename = function (name: string, ...rest: unknown[]) {
  return name === 'node-pty' || name.startsWith('@xterm/')
    ? 'stand-in:' + name
    : resolve.call(this, name, ...rest)
}
const standIn = (name: string, exports: object) => {
  const id = 'stand-in:' + name
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeJS.Module
}
/** A screen that takes in status reports and nothing else. */
class Terminal {
  reports: Record<number, (data: string) => void> = {}
  cols = 120
  rows = 34
  modes = { bracketedPasteMode: true }
  unicode = {}
  parser = {
    registerOscHandler: (id: number, hear: (data: string) => void) => (this.reports[id] = hear),
    registerEscHandler() {}
  }
  onData() {}
  onTitleChange() {}
  loadAddon() {}
  dispose() {}
  screen: string[] = []
  get buffer() {
    const getLine = (y: number) =>
      y < this.screen.length ? { translateToString: () => this.screen[y] } : undefined
    return { active: { baseY: 0, getLine } }
  }
  write(data: string, done: () => void) {
    for (const [, id, body] of data.matchAll(/\x1b\](\d+);([^\x07]*)\x07/g))
      this.reports[Number(id)]?.(body)
    if (!data.startsWith('\x1b')) this.screen.push(data)
    done()
  }
}
const written: string[] = []
let print: (data: string) => void
let typed: (data: string) => void = () => {}
let exit: (status: { exitCode: number }) => void
standIn('node-pty', {
  spawn: () => ({
    write(data: string) {
      written.push(data)
      typed(data)
    },
    onData: (hear: typeof print) => (print = hear),
    onExit: (hear: typeof exit) => (exit = hear),
    pause() {},
    resume() {},
    resize() {},
    kill() {}
  })
})
standIn('@xterm/headless', { Terminal })
standIn('@xterm/addon-serialize', {
  SerializeAddon: class {
    serialize() {
      return ''
    }
  }
})
standIn('@xterm/addon-unicode11', { Unicode11Addon: class {} })
const { Sessions } = require('../../desktop/native/sessions.cjs')

const report = (state: string) => print(`\x1b]7501;state=${state}\x07`)
const enters = () => written.filter((data) => data === '\r').length
function working(tabId: string) {
  written.length = 0
  const sessions = new Sessions()
  const target = { projectId: 'p', areaId: 'main', tabId }
  sessions.start(target, { file: 'agent', args: [], cwd: '/', env: {} })
  report('working')
  // The agent asks for a yes right after the words have arrived.
  typed = (data) => void (data.includes('the tests') && report('blocked'))
  return { sessions, target }
}

test('L8: Enter does not go into a dialog that has just opened', { timeout: 20000 }, async () => {
  const { sessions, target } = working('one')
  sessions.type(target, 'also the tests')
  await delay(1500)
  assert.equal(enters(), 0)
  // The person has answered it. Now the words that wait are sent.
  report('working')
  await delay(600)
  assert.equal(enters(), 1)
})

test('L8: what the person writes meanwhile is not sent off', { timeout: 20000 }, async () => {
  const { sessions, target } = working('two')
  const viewer = { send() {} }
  sessions.open(target, viewer, 120, 34)
  sessions.type(target, 'also the tests')
  await delay(1200)
  // The dialog is gone, and they start on something of their own.
  report('working')
  sessions.write(target, viewer, 'no, ')
  await delay(600)
  assert.equal(enters(), 0)
})

test('L8: an answer to a dialog does not stay behind as a draft', { timeout: 20000 }, async () => {
  const { sessions, target } = working('four')
  const viewer = { send() {} }
  sessions.open(target, viewer, 120, 34)
  assert.equal(sessions.type(target, 'also the tests'), 'sent')
  await delay(1500)
  // Some dialogs take a number without Enter.
  sessions.write(target, viewer, '1')
  report('working')
  await delay(600)
  assert.equal(enters(), 1)
  assert.doesNotThrow(() => sessions.type(target, 'and then the manual'))
  sessions.end(target)
})

test('L5: why a session ended at its start goes along with the news of it', () => {
  const sessions = new Sessions()
  const changes: { alive: boolean; say?: string }[] = []
  sessions.on('change', (change: (typeof changes)[number]) => changes.push(change))
  sessions.start(
    { projectId: 'p', areaId: 'main', tabId: 'three' },
    { file: 'agent', args: [], cwd: '/', env: {} }
  )
  print('Please log in first.')
  exit({ exitCode: 1 })
  assert.deepEqual([changes.at(-1)?.alive, changes.at(-1)?.say], [false, 'Please log in first.'])
})

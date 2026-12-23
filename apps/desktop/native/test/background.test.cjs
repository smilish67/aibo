const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { existsSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { background } = require('../background.cjs')
require('../words.cjs').speak('ko')

function pc(t) {
  const calls = []
  const folder = mkdtempSync(join(tmpdir(), 'aibo-background-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const powerMonitor = Object.assign(new EventEmitter(), {
    battery: false,
    isOnBatteryPower: () => powerMonitor.battery
  })
  const trays = []
  class Tray extends EventEmitter {
    constructor() {
      super()
      trays.push(this)
    }
    setToolTip() {}
    setContextMenu(menu) {
      this.menu = menu
    }
    displayBalloon({ title }) {
      calls.push('says ' + title)
    }
    destroy() {
      this.gone = true
    }
  }
  class Notification {
    static isSupported = () => true
    constructor({ title }) {
      this.title = title
    }
    show() {
      calls.push('says ' + this.title)
    }
  }
  const image = { isEmpty: () => true, addRepresentation() {} }
  const told = join(folder, 'told')
  const it = background({
    Menu: { buildFromTemplate: (rows) => rows },
    Notification,
    Tray,
    nativeImage: { createFromPath: () => image, createEmpty: () => image },
    powerMonitor,
    powerSaveBlocker: {
      start: (kind) => (calls.push('awake ' + kind), 7),
      stop: (id) => calls.push('sleep ' + id)
    },
    picture: 'none',
    told: () => told,
    open: () => calls.push('open'),
    quit: () => calls.push('quit')
  })
  return { it, calls, trays, powerMonitor, told }
}

test('the PC stays awake for the phone, but not on battery', (t) => {
  const { it, calls, powerMonitor } = pc(t)
  assert.equal(it.staying(), false)
  it.set(false)
  it.set(true)
  it.set(true)
  assert.equal(it.staying(), true)
  assert.deepEqual(calls.splice(0), ['awake prevent-app-suspension'])
  powerMonitor.battery = true
  powerMonitor.emit('on-battery')
  powerMonitor.battery = false
  powerMonitor.emit('on-ac')
  it.set(false)
  powerMonitor.emit('on-ac')
  assert.deepEqual(calls, ['sleep 7', 'awake prevent-app-suspension', 'sleep 7'])
})

test('a closed window leaves a sign, says so once, and has a way back and a way out', (t) => {
  const { it, calls, trays, told } = pc(t)
  it.set(true)
  calls.length = 0
  it.rest()
  it.rest()
  assert.deepEqual([trays.length, calls.splice(0)], [1, ['says 아이보는 계속 켜져 있어요']])
  assert.ok(existsSync(told))
  trays[0].emit('click')
  for (const row of trays[0].menu) row.click?.()
  assert.deepEqual(calls.splice(0), ['open', 'open', 'quit'])
  it.wake()
  assert.equal(trays[0].gone, true)
  it.rest()
  assert.deepEqual([trays.length, calls], [2, []])
})

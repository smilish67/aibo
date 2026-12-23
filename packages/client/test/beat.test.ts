import assert from 'node:assert/strict'
import { test } from 'node:test'
import { after, everyFrame, keepBeat } from '../src/beat.ts'

/** A window that draws and wakes only when it is told to. */
function pane() {
  let drawing: (() => void)[] = []
  let timers = new Map<number, () => void>()
  let last = 0
  return {
    requestAnimationFrame: (act: () => void) => drawing.push(act),
    setTimeout: (act: () => void) => (timers.set(++last, act), last),
    clearTimeout: (id: number) => timers.delete(id),
    draw() {
      const now = drawing
      drawing = []
      for (const act of now) act()
      return now.length
    },
    wake() {
      const now = timers
      timers = new Map()
      for (const act of now.values()) act()
      return now.size
    }
  }
}
type Pane = ReturnType<typeof pane>
const app = pane()
Object.assign(globalThis, app)
const keep = (view: Pane) => keepBeat(view as unknown as Window)

test('the beat goes on in the window that can be seen', () => {
  let beats = 0
  const rest = everyFrame(() => beats++)
  app.draw()
  assert.equal(beats, 1)
  // The page of the app is covered now and draws no more.
  const her = pane()
  const leave = keep(her)
  her.draw()
  her.draw()
  assert.equal(beats, 3)
  rest()
  her.draw()
  assert.equal(beats, 3)
  assert.equal(her.draw(), 0, 'nothing is drawn when nothing follows the beat')
  leave()
})
test('one loop for a window, however often she speaks', () => {
  const her = pane()
  const leave = keep(her)
  for (let line = 0; line < 5; line++) everyFrame(() => {})()
  const rest = everyFrame(() => {})
  assert.equal(her.draw(), 1)
  rest()
  leave()
  her.draw()
})
test('a pause ends once, in whichever window wakes first', () => {
  const her = pane()
  const leave = keep(her)
  let ends = 0
  after(1000, () => ends++)
  her.wake()
  app.wake()
  assert.equal(ends, 1)
  const cancel = after(1000, () => ends++)
  cancel()
  assert.equal(her.wake() + app.wake(), 0)
  assert.equal(ends, 1)
  leave()
})

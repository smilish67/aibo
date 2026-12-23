// What the checks of Aibo's hand in a program share: the program's own log, the numbers of the last
// reading, and one check after the other. AIBO_SEE=1 shows what she reads.
const assert = require('node:assert/strict')
const { existsSync, readFileSync, rmSync } = require('node:fs')
const { handsOnPrograms } = require('../../programs.cjs')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const seen = process.env.AIBO_SEE ? console.log : () => {}

function tryOut(log) {
  rmSync(log, { force: true })
  const said = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
  const tests = []
  const at = { window: undefined, lines: [], frame: undefined }
  const over = { on: (it) => void (at.frame = it), place() {}, to() {}, press() {}, off() {} }
  const hands = handsOnPrograms({ tell: () => {}, over, ours: 'c:\\nowhere.exe' })
  return {
    at,
    hands,
    said,
    test: (name, run) => tests.push([name, run]),
    async look() {
      at.lines = (await hands['app.look']({ window: at.window })).lines
      seen(at.lines.join('\n'))
      return at.lines
    },
    /** The number of a thing by what stands in its brackets. */
    n(text) {
      const found = new RegExp('\\[(\\d+) ' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      const [, number] = found.exec(at.lines.join('\n')) ?? []
      assert.ok(number, 'Not in the window: ' + text + '\n' + at.lines.join('\n'))
      return Number(number)
    },
    act: (step) => hands['app.act']({ window: at.window, step }),
    /** Waits until the program has written this down. */
    async has(what) {
      const is = (line) => (what instanceof RegExp ? what.test(line) : line === what)
      for (let i = 0; i < 30; i++) {
        if (said().some(is)) return
        await wait(50)
      }
      assert.fail('It did not happen: ' + what + '\n' + said().slice(-8).join('\n'))
    },
    failed: (job) =>
      job.then(
        () => 'nothing',
        (e) => e.code
      ),
    async run(child) {
      for (let i = 0; i < 100 && !said().includes('ready'); i++) await wait(100)
      let bad = 0
      for (const [name, check] of tests) {
        const from = Date.now()
        try {
          await check()
          console.log('ok · ' + name + ' · ' + (Date.now() - from) + ' ms')
        } catch (error) {
          bad++
          const { code = '', detail = '', stack } = error
          console.log('NOT OK · ' + name + ' · ' + code + ' ' + detail + ' ' + stack.slice(0, 700))
        }
      }
      console.log(bad ? bad + ' failed' : 'all ok')
      await hands['app.free']().catch(() => {})
      child.kill()
      process.exit(bad ? 1 : 0)
    }
  }
}
module.exports = { tryOut }

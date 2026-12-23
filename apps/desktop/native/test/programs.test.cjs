// What Aibo sees of a window of Windows, and which programs she stays out of. What her hands do there
// is tried out on Windows itself (windows.sh).
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { kept } = require('../programs.cjs')
const { about, windowOutline } = require('../window-outline.cjs')

const [button, checkbox, combobox, edit, item, text, window] = [
  50000, 50002, 50003, 50004, 50007, 50020, 50032
]
let key = 0
const node = (type, name, more = {}) => ({
  key: String(++key),
  type,
  name,
  box: [0, 0, 90, 26],
  ...more
})
function read(...inside) {
  const box = [0, 0, 900, 600]
  const things = []
  const root = node(window, '장부', { box, inside })
  const lines = windowOutline([{ node: root, title: '장부', top: true, scale: 1 }], (one) =>
    things.push(about(one, { box, scale: 1 }))
  )
  const of = (name) => things.find((one) => one.name === name)
  return { said: lines.join('\n'), of }
}

test('a window reads as text, and what can be used has a number', () => {
  const { said, of } = read(
    node(text, '이번 달 합계 128,400원'),
    node(edit, '이름', { value: '김밥' }),
    node(checkbox, '알림 받기', { on: 0 }),
    node(button, '추가', { press: true })
  )
  assert.match(said, /이번 달 합계 128,400원/)
  assert.match(said, /\[1 textbox 이름 = "김밥"\]/)
  assert.match(said, /\[2 checkbox 알림 받기 \(off\)\]/)
  assert.match(said, /\[3 button 추가\]/)
  assert.ok(of('이름').writes && !of('추가').writes)
})
test('a password is named and never read', () => {
  const { said, of } = read(node(edit, '비밀번호', { password: true, value: '달빛' }))
  assert.match(said, /password 비밀번호 \(only the user fills this in\)/)
  assert.doesNotMatch(said, /달빛/)
  assert.equal(of('비밀번호').secret, 'password')
})
test('a list says what there is to choose from', () => {
  const { said, of } = read(
    node(combobox, '분류', { value: '식비', inside: [node(item, '식비'), node(item, '교통')] }),
    node(combobox, '가게', { value: '', choices: ['시장', '편의점'] }),
    node(edit, '메모')
  )
  assert.match(said, /combobox 분류 = "식비"\] \{식비 \| 교통\}/)
  assert.deepEqual(of('분류').options, ['식비', '교통'])
  assert.deepEqual(of('가게').options, ['시장', '편의점'])
  assert.deepEqual(of('메모').options, [])
})
test('she stays out of terminals, what keeps passwords, what guards the PC, and herself', () => {
  const at = (path, more) => ({ id: path.split('\\').pop() + '|', path, above: false, ...more })
  const ours = 'c:\\aibo\\aibo.exe'
  const why = (path, more) => kept(at(path, more), ours)
  assert.equal(why('C:\\Windows\\System32\\cmd.exe'), 'terminal')
  assert.equal(why('C:\\Program Files\\WindowsApps\\Terminal\\WindowsTerminal.exe'), 'terminal')
  assert.equal(why('C:\\Program Files\\KeePassXC\\KeePassXC.exe'), 'secrets')
  assert.equal(why('C:\\Windows\\System32\\consent.exe'), 'guard')
  assert.equal(why('C:\\Windows\\regedit.exe'), 'guard')
  assert.equal(why('C:\\Aibo\\Aibo.exe'), 'aibo')
  assert.equal(why('C:\\Tools\\setup.exe', { above: true }), 'above')
  assert.equal(why('C:\\Windows\\System32\\notepad.exe'), undefined)
})

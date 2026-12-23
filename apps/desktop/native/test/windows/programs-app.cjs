// Aibo's hand in a small program of Windows, on a desktop that nobody sees: whatever needs neither the
// keyboard nor the mouse. Run by hidden.ps1.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { tryOut } = require('./try-out.cjs')
const log = join(__dirname, 'ledger.log')
const { at, hands, said, test, look, n, act, has, failed, run } = tryOut(log)
const program = spawn(join(__dirname, 'ledger.exe'), [log], { stdio: 'ignore' })
const text = async () => (await look()).join('\n')

test('lists the windows and whose they are', async () => {
  const { windows } = await hands['app.list']()
  const mine = windows.find(({ title }) => title === '달맞이 장부')
  assert.ok(mine, JSON.stringify(windows))
  assert.equal(mine.kept, undefined)
  assert.equal(mine.app.name, 'ledger')
  at.window = mine.window
})
test('reads it as numbered text', async () => {
  const read = await text()
  assert.match(read, /button 추가/)
  assert.match(read, /password[^\]]*only the user fills this in/)
})
test('writes into fields without the keyboard', async () => {
  await act({ do: 'type', on: n('textbox 이름'), text: '김밥 한 줄' })
  await has('name=김밥 한 줄')
  await act({ do: 'type', on: n('textbox 이름'), text: ' 더', add: true })
  await has('name=김밥 한 줄 더')
  await act({ do: 'type', on: n('textbox 메모'), text: '첫 줄\n둘째 줄' })
  await has('memo=첫 줄|둘째 줄')
})
test('writes a day into a field for days', async () => {
  assert.match(await text(), /date 날짜 = "[^"]*2026/)
  await act({ do: 'type', on: n('date 날짜'), text: '2027-02-28' })
  await has('day=2027-02-28 10:20')
  assert.equal(await failed(act({ do: 'type', on: n('date 날짜'), text: '내일' })), 'no_date')
  assert.match(await text(), /date 날짜 = "[^"]*2027/)
})
test('keeps out of the field for the password', async () => {
  assert.equal(await failed(act({ do: 'type', on: n('password'), text: 'x' })), 'secret')
})

/** Where it lies in the picture that the phone shows, in thousandths. */
async function spot(name) {
  const { window } = at
  await hands['app.picture']({ window, width: 600 })
  const { box } = await hands['app.about']({ window, step: { do: 'click', on: n(name) } })
  const [left, top, width, height] = at.frame.box
  return {
    x: ((box[0] + box[2] / 2 - left) * 1000) / width,
    y: ((box[1] + box[3] / 2 - top) * 1000) / height
  }
}
const touch = (step) => hands['app.touch']({ window: at.window, step })
test('is used by hand from the phone', async () => {
  const { field } = await touch({ do: 'tap', ...(await spot('textbox 이름')) })
  assert.deepEqual([field.kind, field.label, field.value], ['text', '이름', '김밥 한 줄 더'])
  await touch({ do: 'type', text: '김밥 두 줄' })
  await has('name=김밥 두 줄')
  assert.deepEqual(await touch({ do: 'tap', ...(await spot('radio 현금')) }), {})
  await has('way=현금')
  const list = await touch({ do: 'tap', ...(await spot('combobox 분류')) })
  assert.deepEqual(list.field.options, ['식비', '교통', '문화생활', '공과금'])
  await touch({ do: 'choose', text: '교통' })
  await has('kind=교통')
})
test('takes a password from the person, and tells nobody', async () => {
  const tapped = await touch({ do: 'tap', ...(await spot('password')) })
  assert.deepEqual(tapped, { field: { kind: 'password', label: '비밀번호', value: '' } })
  assert.deepEqual(await touch({ do: 'type', text: '달빛 1234' }), tapped)
  await has('pass=달빛 1234')
  assert.ok(!said().some((line) => /^name=.*1234/.test(line)))
  assert.doesNotMatch(await text(), /1234/)
  // She still may not.
  assert.equal(await failed(act({ do: 'type', on: n('password'), text: 'x' })), 'secret')
})

test('ticks and picks', async () => {
  await act({ do: 'click', on: n('checkbox 알림 받기') })
  await has('tick=True')
  await act({ do: 'click', on: n('radio 카드') })
  await has('way=카드')
})
test('chooses from lists', async () => {
  await act({ do: 'choose', on: n('combobox 분류'), text: '문화생활' })
  await has('kind=문화생활')
  assert.equal(await failed(act({ do: 'choose', on: n('combobox 분류'), text: '없는 것' })), 'no_option')
  await act({ do: 'choose', on: n('combobox 가게'), text: '편의점' })
  await has('shop=편의점')
})
test('presses buttons and links', async () => {
  await act({ do: 'type', on: n('textbox 금액'), text: '4500' })
  await act({ do: 'click', on: n('button 추가') })
  await has('add 4500')
  assert.match(await text(), /option 김밥 두 줄 문화생활/)
  await act({ do: 'click', on: n('link 지난달 보기') })
  await has('link')
})
test('does not press what is off', async () => {
  assert.equal(await failed(act({ do: 'click', on: n('button 마감') })), 'off')
})
test('answers a question of the program', async () => {
  const { asks } = await act({ do: 'click', on: n('button 내역 삭제') })
  assert.ok(asks)
  await look()
  const step = { do: 'click', on: n('button 예') }
  const { question } = await hands['app.about']({ window: at.window, step })
  assert.equal(question, '선택한 내역을 삭제할까요?')
  await act({ do: 'click', on: n('button 아니요') })
  await has(/delete No/)
})
test('picks a line, a branch and a page', async () => {
  await look()
  await act({ do: 'click', on: n('option 버스 교통') })
  await has('entry=버스 교통')
  await act({ do: 'click', on: n('tab 긴 목록') })
  await has('tab=긴 목록')
  await look()
  await act({ do: 'click', on: n('treeitem 2026') })
  await has(/tree=2026|unfold=2026/)
})
test('scrolls a long list', async () => {
  await look()
  for (const to of ['bottom', 'top', 'bottom']) {
    await act({ do: 'scroll', on: n('option 12월'), to })
    const view = await text()
    assert.match(view, to === 'top' ? /내용 1\b/ : /내용 149\b/)
  }
  const [, line] = /\[(\d+) \w+ [^\]]*내용 149/.exec(at.lines.join('\n'))
  await act({ do: 'click', on: Number(line) })
  await has('row=내용 149')
})
test('reads and uses a list of thousands and a large tree', async () => {
  await act({ do: 'click', on: n('tab 이름들') })
  await look()
  await act({ do: 'click', on: n('option 이름 3]') })
  await has('picked=이름 3')
  await act({ do: 'scroll', on: n('option 이름 3]'), to: 'bottom' })
  assert.match(await text(), /이름 5000/)
  await act({ do: 'click', on: n('option 이름 4999') })
  await has('picked=이름 4999')
  // The first press picks the branch, the next one unfolds it.
  for (let i = 0; i < 2; i++) {
    await act({ do: 'click', on: n('treeitem 지난 해') })
    await look()
  }
  await act({ do: 'click', on: n('treeitem 기록 1]') })
  await has('tree=기록 1')
})
test('opens a menu and uses it', async () => {
  await act({ do: 'click', on: n('menuitem 파일') })
  await look()
  await act({ do: 'click', on: n('menuitem 저장') })
  await has('menu save')
})
test('answers a question that a menu asks', async () => {
  await act({ do: 'click', on: n('menuitem 모두 지우기') })
  await has('ask clear')
  await look()
  await act({ do: 'click', on: n('button 취소') })
  await has('clear Cancel')
})
test('asks for the menu of a line', async () => {
  await look()
  await act({ do: 'right', on: n('option 김밥 식비') })
  await look()
  await act({ do: 'click', on: n('menuitem 이름 바꾸기') })
  await has('rename')
})
test('works in a second window of the program', async () => {
  await look()
  const { events } = await act({ do: 'click', on: n('button 설정…') })
  assert.match(events.join(), /장부 설정/)
  await look()
  await act({ do: 'click', on: n('checkbox 자동 저장') })
  await has('auto=True')
  await act({ do: 'click', on: n('button 확인') })
  await has('settings ok')
})
test('shows how it looks', async () => {
  const { data } = await hands['app.picture']({ window: at.window, width: 900, hand: true })
  assert.ok(data.length > 5000)
})
test('says so when it needs the keyboard and cannot have it', async () => {
  assert.equal(await failed(act({ do: 'key', key: 'F5' })), 'locked')
})
test('closes it', async () => {
  const { gone } = await act({ do: 'close' })
  assert.ok(gone)
  await has('closed')
})
test('opens a program by the name a person uses', async () => {
  // Every Windows has this one, and it needs nothing.
  const names = ['문자표', 'Character Map']
  const [one] = (await Promise.all(names.map((name) => hands['app.find']({ name })))).flat()
  if (!/charmap\.exe$/i.test(one?.id ?? '')) return
  at.window = (await hands['app.open']({ id: one.id })).window
  await look()
  const [, field] = /\[(\d+) textbox/.exec(at.lines.join('\n'))
  await act({ do: 'type', on: Number(field), text: '아이보' })
  assert.match(await text(), /"아이보"/)
  assert.ok((await act({ do: 'close' })).gone)
})
void run(program)

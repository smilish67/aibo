// Aibo's hand in a program made with web technology, on a desktop that nobody sees. Run by hidden.ps1.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { tryOut } = require('./try-out.cjs')
const { ELECTRON_RUN_AS_NODE, ...env } = process.env
const { at, hands, test, look, n, act, has, failed, run } = tryOut(join(__dirname, 'web.log'))
const program = spawn(join(__dirname, '..', '..', 'electron', 'Aibo.exe'), [], {
  env: { ...env, AIBO_TEST: 'web-program.cjs' },
  stdio: 'ignore'
})

test('reads the page, which only describes itself once somebody asks', async () => {
  const { windows } = await hands['app.list']()
  at.window = windows.find(({ title }) => title === '달맞이 채팅').window
  const text = (await look()).join('\n')
  assert.match(text, /# 프로젝트 방/)
  assert.match(text, /button 검색/)
  assert.match(text, /password 비밀번호 \(only the user fills this in\)/)
})
test('writes and sends', async () => {
  await act({ do: 'type', on: n('textbox 이름'), text: '달님' })
  await has('who=달님')
  await act({ do: 'type', on: n('textbox 메시지 입력'), text: '첫 줄\n둘째 줄' })
  await act({ do: 'click', on: n('button 보내기') })
  await has('sent=첫 줄|둘째 줄')
  assert.equal(await failed(act({ do: 'type', on: n('password'), text: 'x' })), 'secret')
})
test('chooses and ticks', async () => {
  await act({ do: 'choose', on: n('combobox 방'), text: '업무' })
  await has('room=업무')
  await act({ do: 'click', on: n('checkbox 알림 끄기') })
  await has('mute=true')
  await act({ do: 'click', on: n('button 검색') })
  await has('search')
})
test('scrolls and presses a line far down', async () => {
  await act({ do: 'scroll', on: n('button 지난 글 3'), to: 'bottom' })
  await look()
  await act({ do: 'click', on: n('button 지난 글 80') })
  await has('row 80')
})
test('answers a question of the page', async () => {
  const { asks } = await act({ do: 'click', on: n('button 방 나가기') })
  assert.ok(asks)
  assert.match((await look()).join('\n'), /방에서 나갈까요\?/)
  await act({ do: 'click', on: n('button 취소') })
  await has('stayed')
})
void run(program)

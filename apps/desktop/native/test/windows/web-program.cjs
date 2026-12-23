// A program made with web technology, as many are today. It writes down what happens to it
// (web-app.cjs tries Aibo's hand out on it).
const { app, BrowserWindow } = require('electron')
const { appendFileSync, mkdtempSync } = require('node:fs')
const { join } = require('node:path')
app.setPath('userData', mkdtempSync(join(__dirname, 'profile-')))
const log = join(__dirname, 'web.log')
const page = `<!doctype html><html lang="ko"><title>달맞이 채팅</title>
<body style="font: 14px sans-serif; margin: 20px">
<h1>프로젝트 방</h1>
<ul id="list"><li>안녕하세요</li><li>회의는 3시예요</li></ul>
<button id="search" aria-label="검색">🔍</button>
<label>이름 <input id="who"></label>
<label>비밀번호 <input type="password" id="pass"></label>
<label>방 <select id="room"><option>공지<option>잡담<option>업무</select></label>
<label><input type="checkbox" id="mute"> 알림 끄기</label>
<div id="say" contenteditable role="textbox" aria-multiline="true" aria-label="메시지 입력"
  style="border: 1px solid #888; min-height: 40px"></div>
<button id="send">보내기</button> <button id="leave">방 나가기</button>
<div id="old" style="height: 120px; overflow: auto"></div>
<script>
  const told = (what) => console.log('LOG ' + what.replaceAll('\\n', '|'))
  const at = (id) => document.getElementById(id)
  for (let i = 1; i <= 80; i++) {
    const row = at('old').appendChild(document.createElement('div'))
    Object.assign(row, { textContent: '지난 글 ' + i, role: 'button', tabIndex: 0, onclick: () => told('row ' + i) })
  }
  at('who').oninput = () => told('who=' + at('who').value)
  at('pass').oninput = () => told('pass')
  at('room').onchange = () => told('room=' + at('room').value)
  at('mute').onchange = () => told('mute=' + at('mute').checked)
  at('search').onclick = () => told('search')
  at('send').onclick = () => {
    told('sent=' + at('say').innerText)
    at('say').textContent = ''
  }
  at('leave').onclick = () => told(confirm('방에서 나갈까요?') ? 'left' : 'stayed')
</script>`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 760, height: 620, show: false, title: '달맞이 채팅' })
  win.on('page-title-updated', (event) => event.preventDefault())
  win.webContents.on('console-message', ({ message = '' }) => {
    if (message.startsWith('LOG ')) appendFileSync(log, message.slice(4) + '\n')
  })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
  win.showInactive()
  appendFileSync(log, 'ready\n')
})

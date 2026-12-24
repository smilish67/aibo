// Small pages with everything that makes a web page hard to use for a program.
const { createServer } = require('node:http')

const log = `<ul id="log"></ul><script>
  const note = (text) => { const li = document.createElement('li'); li.textContent = text; log.append(li) }
</script>`
const pages = {
  '/': `<title>가게</title>
    <header style="position:sticky;top:0;background:#eee;height:60px;z-index:5"><nav aria-label="메뉴">
      <a href="/next">다음 쪽</a> <a href="https://docs.example.invalid/a">도움말</a></nav></header>
    <h1>주문서</h1><p>배송은 <b>이틀</b> 걸려요. 자세한 내용은 <a href="/more">여기</a>를 보세요.</p>
    <form onsubmit="event.preventDefault();note('보냄 '+event.submitter?.textContent)">
      <label>이름 <input name="who"></label>
      <label>지역 <select name="area"><option>서울<option>부산<option>대구</select></label>
      <p style="position:relative"><input type="checkbox" id="agree" style="opacity:0;position:absolute">
        <label for="agree">약관을 읽었어요</label></p>
      <label><input type="radio" name="way" value="a">직접 받기</label>
      <label>메모 <textarea name="memo"></textarea></label>
      <label>날짜 <input type="date" name="day"></label>
      <label>수량 <input type="range" name="many" min="0" max="10" value="1"></label>
      <label>비밀번호 <input type="password" name="pw"></label>
      <label>인증번호 <input name="otp"></label>
      <button>주문하기</button>
    </form>
    <div class="card" style="cursor:pointer;width:200px" id="card"><span>오늘의 상품</span></div>
    <div class="icon-close" style="width:20px;height:20px" id="icon"></div>
    <button disabled>품절</button>
    <table><tr><th>이름</th><th>값</th></tr><tr><td>사과</td><td>1,000</td></tr></table>
    <div aria-hidden="true">숨은 장식</div><div style="display:none">안 보임</div>
    <div style="height:2600px"></div><button id="far" onclick="note('멀리 '+event.isTrusted)">맨 아래 단추</button>
    ${log}<script>
      card.addEventListener('click', () => note('상품'))
      icon.addEventListener('click', () => note('닫기'))
      agree.addEventListener('change', () => note('약관 ' + agree.checked))
      for (const el of document.querySelectorAll('[name]'))
        el.addEventListener('input', (e) => note(el.name + '=' + el.value + (e.isTrusted ? '' : ' ·')))
    </script>`,
  '/next': `<title>다음</title><h1>다음 쪽</h1><p>도착했어요</p>`,
  '/ask': `<title>질문</title><button onclick="note(confirm('정말 지울까요?')?'지움':'그대로')">지우기</button>
    <button onclick="alert('저장했어요');note('알림 끝')">저장</button>
    <button onclick="box.showModal()">설정</button>
    <dialog id="box"><h2>설정</h2><button onclick="box.close();note('닫힘')">확인</button></dialog>${log}`,
  '/frames': `<title>틀</title><p>위</p><iframe src="/inner?same" width="400" height="120" title="같은 곳"></iframe>
    <div style="height:900px"></div><iframe src="OTHER/inner?other" width="400" height="120" title="다른 곳"></iframe>`,
  '/inner': `<title>안</title><label>안쪽 글 <input id="i"></label>
    <button onclick="out.textContent=i.value+' '+event.isTrusted">안쪽 단추</button><output id="out"></output>`,
  '/spa': `<title>앱</title><button id="go">불러오기</button><main id="m">비어 있음</main><script>
    go.onclick = async () => { m.textContent = '여는 중'; const r = await fetch('/slow'); m.textContent = await r.text();
      history.pushState({}, '', '/spa/done'); document.title = '앱 끝' }</script>`,
  '/drag': `<title>끌기</title><div id="a" draggable="true" style="width:80px;height:40px;background:#cde" tabindex="0" role="button">카드</div>
    <div id="b" style="margin-top:80px;width:200px;height:80px;background:#ecd" role="button" tabindex="0">여기로</div>
    <div id="c" role="slider" aria-label="손잡이" aria-valuenow="0" tabindex="0" style="width:20px;height:20px;background:#333;position:relative"></div>
    ${log}<script>
      a.ondragstart = (e) => e.dataTransfer.setData('text/plain', '카드 하나')
      b.ondragover = (e) => e.preventDefault()
      b.ondrop = (e) => { e.preventDefault(); note('놓음 ' + e.dataTransfer.getData('text/plain')) }
      c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); c.onpointermove = (m) => (c.dataset.at = m.clientY) }
      c.onpointerup = () => { note('손잡이 ' + (Number(c.dataset.at) < 200)); c.onpointermove = null }</script>`,
  '/files': `<title>파일</title><label>사진 <input type="file" id="f"></label><button onclick="g.click()">파일 고르기</button>
    <input type="file" id="g" style="display:none">${log}<script>
    for (const el of [f, g]) el.onchange = () => note(el.id + ' ' + el.files[0].name)</script>`,
  '/chat': `<title>대화</title><div id="box" contenteditable="true" role="textbox" aria-label="메시지" style="border:1px solid;min-height:40px"></div>
    <div role="combobox" id="pick" aria-label="상태" aria-expanded="false" tabindex="0" style="cursor:pointer">할 일</div>
    <div role="listbox" id="list" hidden><div role="option" style="cursor:pointer">진행 중</div><div role="option" style="cursor:pointer">끝남</div></div>
    <shadow-box></shadow-box>${log}<script>
      box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); note('보냄:' + box.innerText.replace(/\\n+/g, '/')); box.textContent = '' } }
      pick.onclick = () => { list.hidden = false; pick.ariaExpanded = 'true' }
      for (const o of list.children) o.onclick = () => { pick.textContent = o.textContent; list.hidden = true; note('상태 ' + o.textContent) }
      customElements.define('shadow-box', class extends HTMLElement { constructor() { super()
        this.attachShadow({ mode: 'closed' }).innerHTML = '<button>그늘 단추</button>'
        } connectedCallback() {} })
    </script>`,
  '/inside': `<title>안에서 열림</title><div id="pick" style="cursor:pointer;width:200px"><span>골라 주세요</span></div>
    ${log}<script>pick.onclick = (e) => { if (e.target.tagName === 'LI') { note('고름 ' + e.target.textContent); pick.innerHTML = '<span>' + e.target.textContent + '</span>' }
      else pick.innerHTML = '<span>골라 주세요</span><ul><li>정기 검진</li><li>스케일링</li></ul>' }</script>`,
  '/covered': `<title>가림</title><button onclick="note('눌림')">계속하기</button>
    <div role="dialog" aria-label="쿠키" id="banner" style="position:fixed;inset:0;background:#fffc">쿠키를 써도 될까요?
    <button onclick="banner.remove()">괜찮아요</button></div>${log}`,
  '/strict': `<title>엄격</title><button id="s">단추</button><output id="o"></output><script nonce="n">s.onclick = (e) => { o.textContent = '됨 ' + e.isTrusted }</script>`,
  '/tabs': `<title>새 탭</title><a href="/next" target="_blank">새 탭으로</a><a href="/file.txt" download>내려받기</a>`,
  '/list': `<title>목록</title><ul id="l"></ul><div id="end" style="height:10px"></div><script>
    let n = 0; const more = () => { for (let i = 0; i < 20; i++) { const li = document.createElement('li'); li.style.height = '60px'; li.textContent = '항목 ' + ++n; l.append(li) } }
    more(); new IntersectionObserver(([e]) => e.isIntersecting && n < 80 && more()).observe(end)</script>`,
  '/clock': `<title>시계</title><p id="t">0</p><button onclick="note('눌림')">단추</button>${log}<script>setInterval(() => (t.textContent = Date.now()), 50)</script>`
}

/** Starts the pages. A second name for the same computer stands for another site. */
function serve() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const path = req.url.split('?')[0]
      const { port } = server.address()
      if (path === '/slow') return setTimeout(() => res.end('다 불러왔어요'), 700)
      if (path === '/file.txt')
        return res
          .writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment' })
          .end('내용')
      const body = pages[path]
      if (!body) return res.writeHead(404).end('<title>없음</title>없는 쪽')
      const head = { 'content-type': 'text/html; charset=utf-8' }
      if (path === '/strict')
        head['content-security-policy'] =
          "default-src 'none'; script-src 'nonce-n'; style-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'"
      res
        .writeHead(200, head)
        .end('<!doctype html><html lang="ko">' + body.replace('OTHER', 'http://localhost:' + port))
    })
    server.listen(0, '127.0.0.1', () =>
      resolve({
        site: 'http://127.0.0.1:' + server.address().port,
        close: () => {
          server.closeAllConnections()
          server.close()
        }
      })
    )
  })
}
module.exports = { serve }

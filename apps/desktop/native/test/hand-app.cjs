// Runs inside Electron: Aibo's hand on real pages that nobody sees. Works the same on Windows.
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { app, BaseWindow, WebContentsView } = require('electron')
const { serve } = require('./hand-pages.cjs')
const { handOn } = require(process.env.HAND || '../hand.cjs')

const home = mkdtempSync(join(tmpdir(), 'aibo-hand-'))
app.setPath('userData', home)
app.on('quit', () => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
const only = process.env.ONLY
const checks = []
const check = (name, run) => checks.push([name, run])
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let site, view, wc, hand, scale, told, seen
const text = (page) => page.lines.join('\n')
/** The number of the first thing whose line matches. */
function on(page, words) {
  for (const line of page.lines)
    for (const [, n, about] of line.matchAll(/\[(\d+) ([^\]]*)\]/g))
      if (about.includes(words)) return Number(n)
  assert.fail('No ' + words + ' in:\n' + text(page))
}
const js = (code) => wc.executeJavaScript(code)
const notes = () => js('[...document.querySelectorAll("#log li")].map((li) => li.textContent)')
async function open(path) {
  await hand.act({ do: 'open', url: site + path })
  return hand.look()
}
const refused = (job, code) => assert.rejects(job, (error) => error.code === code || assert.fail(error))

check('reads a page as text with a number on everything one can use', async () => {
  const page = await open('/')
  if (process.env.SHOW) console.log(text(page))
  const all = text(page)
  assert.match(all, /# 주문서/)
  assert.match(all, /배송은 이틀 걸려요\. 자세한 내용은 \[\d+ link 여기\] 를 보세요\./)
  assert.match(all, /\[\d+ link 도움말 → docs\.example\.invalid\]/)
  assert.match(all, /\[\d+ textbox 이름 = empty\]/)
  assert.match(all, /\[\d+ combobox 지역 = "서울" ?.*\] \{서울 \| 부산 \| 대구\}/)
  assert.match(all, /\[\d+ checkbox 약관을 읽었어요 \(off\)\]/)
  assert.match(all, /\[\d+ password 비밀번호 \(empty, only the user fills this in\)\]/)
  assert.match(all, /\[\d+ code 인증번호 \(empty, only the user fills this in\)\]/)
  assert.match(all, /\[\d+ area\] ?오늘의 상품/)
  assert.match(all, /\[\d+ area \? icon\]/)
  assert.match(all, /\[\d+ button 품절 \(disabled\)\]/)
  assert.match(all, /\| ?사과 ?\| ?1,000 ?\|/)
  assert.doesNotMatch(all, /숨은 장식|안 보임|아이보/)
  assert.equal(page.title, '가게')
  assert.ok(page.view.of > 2600)
})
check('fills in, chooses, presses and scrolls like a person', async () => {
  const page = await open('/')
  const typed = await hand.act({ do: 'type', on: on(page, '이름'), text: '아이보' })
  assert.deepEqual(typed.events, [])
  await hand.act({ do: 'type', on: on(page, '메모'), text: '첫 줄\n둘째 줄' })
  await hand.act({ do: 'choose', on: on(page, '지역'), text: '부산' })
  await hand.act({ do: 'click', on: on(page, '약관을') })
  await hand.act({ do: 'click', on: on(page, 'area') })
  await hand.act({ do: 'click', on: on(page, '? icon') })
  await hand.act({ do: 'type', on: on(page, '날짜'), text: '2026-12-24' })
  await hand.act({ do: 'click', on: on(page, '맨 아래') })
  await hand.act({ do: 'click', on: on(page, '주문하기') })
  const all = await notes()
  for (const one of [
    'who=아이보',
    'memo=첫 줄\n둘째 줄',
    'area=부산 ·',
    '약관 true',
    '상품',
    '닫기',
    'day=2026-12-24 ·',
    '멀리 true',
    '보냄 주문하기'
  ])
    assert.ok(all.includes(one), one + ' in ' + JSON.stringify(all))
  const later = await hand.look({ whole: false })
  assert.ok(later.changed, 'only what changed')
  assert.match(later.changed.join('\n'), /textbox 이름 = "아이보"/)
})
check('replaces what was there and can add to it', async () => {
  const page = await open('/')
  const name = on(page, '이름')
  await hand.act({ do: 'type', on: name, text: '하나' })
  await hand.act({ do: 'type', on: name, text: '둘' })
  assert.equal(await js('document.querySelector("[name=who]").value'), '둘')
  await hand.act({ do: 'type', on: name, text: ' 셋', add: true })
  assert.equal(await js('document.querySelector("[name=who]").value'), '둘 셋')
  await hand.act({ do: 'type', on: name, text: '' })
  assert.equal(await js('document.querySelector("[name=who]").value'), '')
})
check('never types what only the person may', async () => {
  const page = await open('/')
  await refused(hand.act({ do: 'type', on: on(page, 'password'), text: 'x' }), 'secret')
  await refused(hand.act({ do: 'type', on: on(page, 'code'), text: '123456' }), 'secret')
  await hand.act({ do: 'click', on: on(page, 'password') })
  await refused(hand.act({ do: 'type', text: 'x' }), 'secret')
  assert.equal(await js('document.querySelector("[name=pw]").value'), '')
})
check('says what a step would do before it is done', async () => {
  const page = await open('/')
  const order = await hand.about({ do: 'click', on: on(page, '주문하기') })
  assert.equal(order.name, '주문하기')
  assert.equal(order.submits, true)
  assert.equal(order.form.password, true)
  assert.equal((await hand.about({ do: 'click', on: on(page, '다음 쪽') })).link, site + '/next')
  assert.equal((await hand.about({ do: 'type', on: on(page, 'password') })).secret, 'password')
  assert.equal((await hand.about({ do: 'type', on: on(page, '메모') })).many, true)
})
check('answers what the page asks only when told to', async () => {
  let page = await open('/ask')
  const asked = await hand.act({ do: 'click', on: on(page, '지우기') })
  assert.deepEqual(asked.question, { kind: 'confirm', text: '정말 지울까요?' })
  await refused(hand.act({ do: 'click', on: on(page, '저장') }), 'question')
  await hand.answer(true)
  assert.deepEqual(await notes(), ['지움'])
  await hand.act({ do: 'click', on: on(page, '지우기') })
  await hand.answer(false)
  const said = await hand.act({ do: 'click', on: on(page, '저장') })
  assert.match(said.events.join(), /저장했어요/)
  assert.deepEqual(await notes(), ['지움', '그대로', '알림 끝'])
  const settings = { do: 'click', on: on(page, '설정') }
  assert.equal((await hand.about(settings)).question, undefined)
  await hand.act(settings)
  page = await hand.look({ whole: false })
  const lines = page.changed ?? page.lines
  assert.match(lines.join('\n'), /<dialog/)
  assert.equal((await hand.about({ do: 'click', on: on({ lines }, '확인') })).question, '설정 확인')
  await hand.act({ do: 'click', on: on({ lines }, '확인') })
  assert.equal((await notes()).at(-1), '닫힘')
})
check('works inside frames, also of another site', async () => {
  const page = await open('/frames')
  const inner = page.lines.filter((line) => line.includes('안쪽 글'))
  assert.equal(inner.length, 2, text(page))
  for (const [n, line] of inner.entries()) {
    const from = page.lines.indexOf(line)
    const part = { lines: page.lines.slice(from, from + 4) }
    await hand.act({ do: 'type', on: on(part, '안쪽 글'), text: '말 ' + n })
    await hand.act({ do: 'click', on: on(part, '안쪽 단추') })
  }
  const now = text(await hand.look())
  assert.match(now, /말 0 true/)
  assert.match(now, /말 1 true/)
})
check('waits for what a press sets off', async () => {
  const page = await open('/spa')
  await hand.act({ do: 'click', on: on(page, '불러오기') })
  const now = await hand.look({ whole: false })
  assert.match(text({ lines: now.changed ?? now.lines }), /다 불러왔어요/)
  assert.equal(now.title, '앱 끝')
  await hand.act({ do: 'open', url: site + '/' })
  const home = await hand.look()
  await hand.act({ do: 'click', on: on(home, '다음 쪽') })
  assert.match(text(await hand.look()), /도착했어요/)
  await refused(hand.act({ do: 'click', on: on(home, '다음 쪽') }), 'gone')
  await hand.act({ do: 'back' })
  assert.equal((await hand.look()).title, '가게')
})
check('drags cards and handles', async () => {
  const page = await open('/drag')
  await hand.act({ do: 'drag', on: on(page, '카드'), to: on(page, '여기로') })
  await hand.act({ do: 'drag', on: on(page, '손잡이'), to: on(page, '카드') })
  assert.deepEqual(await notes(), ['놓음 카드 하나', '손잡이 true'])
})
check('gives files without a window of the desktop', async () => {
  const page = await open('/files')
  const files = [join(__dirname, 'hand-pages.cjs')]
  await hand.act({ do: 'attach', on: on(page, 'file 사진'), files })
  await hand.act({ do: 'attach', on: on(page, '파일 고르기'), files })
  assert.deepEqual(await notes(), ['f hand-pages.cjs', 'g hand-pages.cjs'])
})
check('writes in message boxes and uses lists the page draws itself', async () => {
  let page = await open('/chat')
  const box = on(page, 'textbox 메시지')
  await hand.act({ do: 'type', on: box, text: '안녕\n반가워' })
  assert.deepEqual(await notes(), [])
  await hand.act({ do: 'key', key: 'Enter' })
  assert.deepEqual(await notes(), ['보냄:안녕/반가워'])
  await hand.act({ do: 'choose', on: on(page, 'combobox 상태'), text: '끝남' })
  assert.equal((await notes()).at(-1), '상태 끝남')
  page = await hand.look()
  assert.match(text(page), /button 그늘 단추/)
  await hand.act({ do: 'click', on: on(page, '그늘 단추') })
})
check('presses one line of a list that opens inside what was pressed', async () => {
  let page = await open('/inside')
  const area = (words) => Number(new RegExp('\\[(\\d+) area\\] ?' + words).exec(text(page))?.[1])
  await hand.act({ do: 'click', on: area('골라 주세요') })
  page = await hand.look()
  await hand.act({ do: 'click', on: area('스케일링') })
  assert.deepEqual(await notes(), ['고름 스케일링'])
})
check('tells what lies over a button', async () => {
  const page = await open('/covered')
  await assert.rejects(
    hand.act({ do: 'click', on: on(page, '계속하기') }),
    (error) => error.code === 'covered' && /쿠키를/.test(error.detail)
  )
  await hand.act({ do: 'click', on: on(page, '괜찮아요') })
  await hand.act({ do: 'click', on: on(page, '계속하기') })
  assert.deepEqual(await notes(), ['눌림'])
})
check('draws itself on a page that allows nothing', async () => {
  const page = await open('/strict')
  await hand.act({ do: 'click', on: on(page, '단추') })
  assert.match(text(await hand.look()), /됨 true/)
  const shown = await hand.picture({ hand: true })
  const plain = await hand.picture()
  assert.notDeepEqual(shown.data, plain.data)
  if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'hand-strict.jpg'), shown.data)
})
check('does not wait for ever on a page that never rests', async () => {
  const page = await open('/clock')
  const start = Date.now()
  await hand.act({ do: 'click', on: on(page, '단추') })
  assert.ok(Date.now() - start < 4000, 'took ' + (Date.now() - start))
  assert.deepEqual(await notes(), ['눌림'])
})
check('finds more by scrolling, and words by waiting', async () => {
  const before = await open('/list')
  for (let n = 0; n < 4; n++) await hand.act({ do: 'scroll', to: 'down' })
  await hand.act({ do: 'scroll', to: 'bottom' })
  const after = await hand.look()
  assert.ok(after.lines.length > before.lines.length)
  await hand.act({ do: 'wait', text: '항목 5', seconds: 2 })
  await refused(hand.act({ do: 'wait', text: '없는 말', seconds: 1 }), 'not_there')
})
check('presses the right place however large the page is drawn', async () => {
  const page = await open('/')
  for (const [zoom, drawn] of [
    [1.25, 1],
    [1, 0.5],
    [0.8, 0.7]
  ]) {
    wc.setZoomFactor(zoom)
    if (drawn !== 1)
      wc.enableDeviceEmulation({
        screenPosition: 'desktop',
        screenSize: { width: 1000, height: 700 },
        viewSize: { width: 1000, height: 700 },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        scale: drawn
      })
    scale = drawn
    await wait(150)
    const before = (await notes()).filter((n) => n === '상품').length
    await hand.act({ do: 'click', on: on(page, 'area') })
    const after = (await notes()).filter((n) => n === '상품').length
    wc.disableDeviceEmulation()
    scale = 1
    assert.equal(after, before + 1, 'zoom ' + zoom + ' drawn ' + drawn)
  }
  wc.setZoomFactor(1)
})
check('lets go the moment the person takes the page', async () => {
  const page = await open('/')
  told.length = 0
  wc.sendInputEvent({ type: 'mouseDown', x: 300, y: 300, button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: 300, y: 300, button: 'left', clickCount: 1 })
  await wait(80)
  assert.deepEqual(told, ['taken'])
  assert.equal(hand.theirs, true)
  await refused(hand.act({ do: 'click', on: on(page, '맨 아래') }), 'taken')
  await hand.leave(false)
  await hand.act({ do: 'click', on: on(page, '맨 아래') })
  told.length = 0
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
  wc.sendInputEvent({ type: 'char', keyCode: 'a' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
  await wait(80)
  assert.deepEqual(told, ['taken'])
  await hand.leave(false)
})
check('does not take its own hand for that of the person', async () => {
  const page = await open('/')
  told.length = 0
  seen = true
  await hand.act({ do: 'type', on: on(page, '이름'), text: '손', enter: true })
  await hand.act({ do: 'click', on: on(page, '맨 아래') })
  await hand.act({ do: 'key', key: 'Tab', times: 3 })
  await hand.act({ do: 'scroll', to: 'up' })
  seen = false
  assert.deepEqual(told, [])
})
check('is used by its person from a picture of it, as from a phone', async () => {
  const page = await open('/')
  /** The place of something, in thousandths of the picture. */
  const place = (selector) =>
    js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      el.scrollIntoView({ block: 'center' })
      const { x, y, width, height } = el.getBoundingClientRect()
      return { x: ((x + width / 2) / innerWidth) * 1000, y: ((y + height / 2) / innerHeight) * 1000 }
    })()`)
  await refused(hand.touch({ do: 'tap', x: 10, y: 10 }), 'not_yours')
  await hand.leave(true, true)
  await refused(hand.act({ do: 'click', on: on(page, '맨 아래') }), 'taken')
  const tap = async (selector) => hand.touch({ do: 'tap', ...(await place(selector)) })
  const { field } = await tap('[name=who]')
  assert.deepEqual([field.kind, field.label, field.value, field.many], ['text', '이름', '', false])
  await hand.touch({ do: 'type', text: '한달' })
  await hand.touch({ do: 'type', text: '한달님' })
  const secret = await tap('[type=password]')
  assert.deepEqual([secret.field.kind, secret.field.value], ['password', ''])
  await hand.touch({ do: 'type', text: '비밀 1' })
  assert.equal((await tap('[type=password]')).field.value, '', 'a password never leaves the page')
  const list = await tap('select')
  assert.deepEqual([list.field.kind, list.field.options], ['choice', ['서울', '부산', '대구']])
  await hand.touch({ do: 'choose', text: '대구' })
  const all = await notes()
  assert.ok(all.includes('who=한달님') && all.some((n) => n.startsWith('area=대구')), all.join())
  assert.equal(await js('document.querySelector("[type=password]").value'), '비밀 1')
  await js('scrollTo(0, 0)')
  await hand.touch({ do: 'scroll', x: 500, y: 500, dx: 0, dy: 400 })
  await wait(300)
  assert.ok((await js('scrollY')) > 200)
  // What the page asks comes along, and nothing opens on the desktop of the PC.
  await hand.leave(false)
  await open('/ask')
  await hand.leave(true, true)
  const { question } = await tap('button')
  assert.deepEqual([question.kind, question.text], ['confirm', '정말 지울까요?'])
  await hand.touch({ do: 'answer', yes: true })
  assert.ok((await notes()).includes('지움'))
  await hand.leave(false)
})
check('leaves nothing behind', async () => {
  await open('/')
  assert.equal(await js('document.querySelectorAll("html > div").length'), 1)
  await hand.release()
  assert.equal(await js('document.querySelectorAll("html > div").length'), 0)
  assert.equal(wc.debugger.isAttached(), false)
  assert.equal(hand.holds, false)
  await open('/next')
})

app.whenReady().then(async () => {
  const server = await serve()
  site = server.site
  const win = new BaseWindow({ width: 1000, height: 700, show: false })
  view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } })
  wc = view.webContents
  wc.setBackgroundThrottling(false)
  view.setVisible(false)
  view.setBounds({ x: 0, y: 0, width: 1000, height: 700 })
  win.contentView.addChildView(view)
  scale = 1
  told = []
  seen = false
  hand = handOn(wc, {
    scale: () => scale,
    navigate: (url) => void wc.loadURL(url).catch(() => {}),
    watched: () => seen,
    awake: (on) => (on ? wc.beginFrameSubscription(true, () => {}) : wc.endFrameSubscription()),
    told: (what) => told.push(what)
  })
  await hand.hold()
  let failed = 0
  const out = []
  for (const [name, run] of checks) {
    if (only && !name.includes(only)) continue
    const start = Date.now()
    try {
      await run()
      out.push('ok · ' + name + ' · ' + (Date.now() - start) + ' ms')
    } catch (error) {
      failed++
      out.push('FAILED · ' + name + '\n' + String(error?.stack ?? error).slice(0, 1800))
      if (hand.question) await hand.answer(false).catch(() => {})
      if (hand.theirs) await hand.leave(false).catch(() => {})
    }
  }
  out.push(failed ? failed + ' failed' : 'all ok')
  console.log(out.join('\n'))
  if (process.env.OUT) writeFileSync(process.env.OUT, out.join('\n'))
  server.close()
  app.exit(failed ? 1 : 0)
})
setTimeout(() => {
  console.log('gave up')
  app.exit(2)
}, 90000)

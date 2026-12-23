import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  called,
  consent,
  settled,
  theirs,
  theirsInApp,
  weigh,
  weighApp,
  type About,
  type AppAbout,
  type HandStep
} from '../src/assistant/hand-policy.ts'

const at = (about: Partial<About>, url = 'https://shop.example/cart'): About => ({
  url,
  site: 'shop.example',
  personal: true,
  ...about
})
const press: HandStep = { do: 'click', on: 1 }
const title = (step: HandStep, about: Partial<About>) => weigh(step, at(about))?.title

test('What cannot be taken back is asked about by what stands on the button', () => {
  for (const says of ['결제하기', '주문 확정', 'Place order', 'Send', '送信', '삭제'])
    assert.equal(title(press, { says }), `‘${says}’ 누르기`)
  for (const says of [
    '주문 내역',
    '등록일순',
    '장바구니 담기',
    '내보내기',
    '동의하고 계속',
    'Accept all',
    '다음'
  ])
    assert.equal(title(press, { says }), undefined, says)
})

test('What one press more takes back is not', () => {
  const says = '주문 내용을 확인했으며 결제에 동의해요'
  assert.equal(title(press, { says, kind: 'checkbox' }), undefined)
  assert.equal(title(press, { says, type: 'radio' }), undefined)
  assert.equal(title(press, { says: '구독 관리', link: 'https://shop.example/plans' }), undefined)
  // A link that stays on the page is a button.
  assert.ok(title(press, { says: '구독하기', link: 'https://shop.example/cart#go' }))
  // Aibo itself knows better.
  assert.equal(title({ ...press, final: '구독 끊기' }, { says, kind: 'checkbox' }), '구독 끊기')
})

test('A question names the thing the way it is seen', () => {
  assert.equal(called({ says: '노트북 890,000원 담기', first: '노트북', name: '' }), '‘노트북’')
  assert.equal(called({ name: '? 1', says: '', kind: 'image' }), '그림')
  const order = weigh(press, at({ name: '주문하기', says: '총 890,000원 주문하기' }))
  assert.deepEqual(order, {
    title: '‘주문하기’ 누르기',
    detail: '총 890,000원 주문하기 · shop.example'
  })
})

test('Enter sends in a message box, and only looks in a search box', () => {
  const words = { do: 'type', on: 1, text: '내일 3시에 봬요', enter: true }
  const box = { name: '답장 쓰기', many: true }
  assert.equal(title(words, box), '‘답장 쓰기’에 쓴 글 보내기')
  assert.equal(title({ ...words, enter: false }, box), undefined)
  const form = { sends: false, search: true, password: false, card: false }
  assert.equal(title(words, { name: '검색', form }), undefined)
})

test('Secrets and signing in are left to the person, except in what they build', () => {
  const form = { sends: true, search: false, password: true, card: false }
  const word: HandStep = { do: 'type', on: 1, text: 'x' }
  assert.equal(theirs(word, at({ secret: 'password' })), true)
  assert.equal(theirs(press, at({ submits: true, form })), true)
  assert.equal(theirs(word, at({ name: '이름' })), false)
  const own = 'http://localhost:5173/'
  assert.equal(theirs(word, at({ secret: 'password' }, own)), false)
  assert.equal(weigh(press, at({ says: '삭제' }, own)), undefined)
})

// --- Programs ----------------------------------------------------------------------------------------
const inApp = (about: Partial<AppAbout>): AppAbout => ({
  app: { id: 'some.exe|', name: '장부' },
  title: '12월',
  ...about
})
const asks = (step: HandStep, about: Partial<AppAbout>, more?: Parameters<typeof weighApp>[2]) =>
  weighApp(step, inApp(about), more)?.title
const button = (name: string, more: Partial<AppAbout> = {}) => ({
  name,
  says: name,
  kind: 'button',
  ...more
})

test('In a program, too, only what is lost, sent or started is asked about', () => {
  for (const name of [
    '삭제',
    '보내기',
    '저장 안 함',
    '저장하지 않음(N)',
    "Don't Save",
    '덮어쓰기',
    '지금 다시 시작',
    '설치',
    '제거(U)',
    '콘텐츠 사용',
    'Uninstall',
    '保存しない'
  ])
    assert.equal(asks(press, button(name)), `‘${name}’ 누르기`)
  for (const name of [
    '저장',
    '다른 이름으로 저장',
    '내보내기',
    '확인',
    '닫기',
    '새로 만들기',
    '찾기 및 바꾸기',
    '설치된 앱',
    '설치 위치',
    'Installed apps',
    '보낸 편지함',
    'Save As',
    'Export'
  ])
    assert.equal(asks(press, button(name)), undefined, name)
  assert.equal(asks(press, { ...button('삭제한 파일'), kind: 'row', row: true }), undefined)
  const calculator = { app: { id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe', name: '계산기' } }
  assert.equal(asks(press, { ...button('지우기'), ...calculator }), undefined)
  // What nobody can read still has the name its maker gave it.
  assert.ok(asks(press, { name: '? btnSendMail', says: '', kind: 'button', id: 'btnSendMail' }))
})

test('A question of the program is weighed by what it asks', () => {
  const question = '보고서.docx이(가) 이미 있습니다. 바꾸시겠습니까?'
  assert.equal(asks(press, button('예(Y)', { question })), `“${question}”에 ‘예(Y)’ 누르기`)
  assert.equal(asks(press, button('아니요(N)', { question })), undefined)
  assert.equal(asks({ do: 'key', key: 'Enter' }, { question }), `“${question}”에 Enter 누르기`)
  assert.equal(asks({ do: 'key', key: 'Alt+Y' }, { question }), `“${question}”에 Alt+Y 누르기`)
  assert.equal(asks({ do: 'key', key: 'Escape' }, { question }), undefined)
  const save = '변경 내용을 제목 없음에 저장할까요?'
  assert.equal(asks(press, button('저장', { question: save })), undefined)
  assert.ok(asks(press, button('저장 안 함', { question: save })))
})

test('A second question about the same needs no second word, a new matter does', () => {
  const clear = consent({ title: '장부 내역 모두 지우기', detail: '' }, { name: '모두 지우기' })
  for (const asked of [
    '장부를 비울까요?',
    '정말 삭제하시겠어요? 되돌릴 수 없어요.',
    'Delete all entries?',
    '계속할까요?'
  ])
    assert.ok(settled(asked, clear), asked)
  for (const asked of [
    '같은 이름의 파일을 덮어쓸까요?',
    '프리미엄을 구독하시겠어요?',
    '지운 뒤 PC를 다시 시작할까요?',
    '모두에게 알림을 보낼까요?',
    // Another thing than the one that was named, and more of them.
    '게시물 3개를 지울까요?'
  ])
    assert.ok(!settled(asked, clear), asked)
  const buy = consent({ title: '노트북 1,290,000원에 주문하기', detail: '' }, { says: '결제하기' })
  assert.ok(settled('1,290,000원을 결제할까요?', buy))
  // Another sum is another matter.
  assert.ok(!settled('배송비를 더해 1,293,000원을 결제할까요?', buy))
  assert.ok(!settled('장부를 비울까요?', undefined))
  // A bare button says of what only by where it stands. What the question then names must be small.
  const bare = consent({ title: '‘삭제’ 누르기', detail: 'shop.example' }, { name: '삭제' })
  assert.ok(settled('선택한 파일을 완전히 삭제할까요?', bare))
  for (const asked of [
    '계정을 삭제할까요?',
    '‘연말 보고서’를 삭제할까요?',
    'Delete Bob?',
    '12개를 삭제할까요?'
  ])
    assert.ok(!settled(asked, bare), asked)
  // A small window with a list or a talk in it: the next line there is not the one that was allowed.
  assert.equal(consent({ title: '‘삭제’ 누르기', detail: '' }, { question: '파일 3개' }), undefined)
})

test('Keys are weighed like presses', () => {
  const key = (key: string): HandStep => ({ do: 'key', key })
  assert.equal(asks(key('Enter'), button('삭제')), '‘삭제’ 누르기')
  assert.equal(asks(key('Enter'), button('다음')), undefined)
  assert.equal(asks(key('Control+S'), button('삭제')), undefined)
  assert.equal(asks(key('Delete'), {}), '고른 것 지우기')
  assert.equal(asks(key('Shift+Delete'), { name: '보고서', row: true }), '‘보고서’ 지우기')
  const text = { name: '본문', kind: 'textbox', writes: true, many: true, share: 0.9 }
  assert.equal(asks(key('Delete'), text), undefined)
  assert.equal(asks(key('Enter'), text), undefined)
  assert.equal(asks(key('Control+Enter'), text), '‘본문’에 쓴 글 보내기')
  assert.equal(asks(key('Enter'), { ...text, name: '답장', share: 0.1 }), '‘답장’에 쓴 글 보내기')
  assert.equal(asks(key('Enter'), { ...text, name: '메시지 검색', share: 0.1 }), undefined)
  assert.ok(asks(key('Enter'), { name: 'setup.exe', row: true }))
})

test('A long text of the person is not written over unseen', () => {
  const about = {
    name: '본문',
    kind: 'textbox',
    writes: true,
    many: true,
    share: 0.9,
    value: '가나다 '.repeat(40)
  }
  const write = (text: string, add?: boolean): HandStep => ({ do: 'type', on: 1, text, add })
  assert.equal(asks(write('새 글'), about), '‘본문’에 있던 글 바꾸기')
  assert.equal(asks(write('새 글', true), about), undefined)
  assert.equal(asks(write('머리말\n' + about.value), about), undefined)
  assert.equal(asks(write('새 글'), about, { mine: about.value.trim() }), undefined)
  assert.equal(asks(write('새 글'), { ...about, value: '짧은 글' }), undefined)
})

test('Secrets and signing in stay with the person in programs as well', () => {
  assert.equal(theirsInApp({ do: 'type', on: 1, text: 'x' }, inApp({ secret: 'password' })), true)
  assert.equal(theirsInApp({ do: 'key', key: 'a' }, inApp({ secret: 'password' })), true)
  assert.equal(theirsInApp({ do: 'key', key: 'Tab' }, inApp({ secret: 'password' })), false)
  assert.equal(theirsInApp(press, inApp(button('로그인', { signs: true }))), true)
  assert.equal(theirsInApp(press, inApp(button('추가', { signs: true }))), false)
})

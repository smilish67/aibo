// What Aibo's hand needs the person's word for, and what it never does. Decided by what the page or
// the program really has at that place, never by what it or the model says about it.
type Thing = {
  name?: string
  /** The words on it at this moment, and the first line of them. */
  says?: string
  first?: string
  kind?: string
  /** Something to write in that holds more than one line. */
  many?: boolean
  secret?: 'password' | 'code' | 'card'
  /** What a small window asks, when the thing is there to answer it. */
  question?: string
}
export type About = Thing & {
  url: string
  /** The site as its sign-in reaches, and whether it knows this person. */
  site: string
  personal: boolean
  tag?: string
  type?: string
  link?: string
  rich?: boolean
  submits?: boolean
  form?: {
    sends: boolean
    search: boolean
    password: boolean
    card: boolean
    button?: string
  }
}
/** The same of a thing in the window of a program. */
export type AppAbout = Thing & {
  title: string
  app: { id: string; name: string }
  value?: string
  writes?: boolean
  /** How much of its window it takes up. */
  share?: number
  row?: boolean
  /** A name nobody sees, given by who made the program. */
  id?: string
  /** The window has a place for a password. */
  signs?: boolean
}
export type HandStep = {
  do: string
  on?: number
  text?: string
  add?: boolean
  enter?: boolean
  key?: string
  file?: string
  final?: string
  yes?: boolean
}

/** Something the person builds on this PC. It is there to be tried out. */
export const homemade = (url: string) => {
  if (!URL.canParse(url)) return false
  const { hostname } = new URL(url)
  return /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(hostname)
}

// Words on buttons that reach other people, cost money or cannot be taken back. "Accept" and
// "agree" are not among them: they stand on every cookie notice.
const korean = new RegExp(
  [
    // "주문 내역" or "등록일순" only shows something.
    '(?:결제|구매|구입|주문|예약|예매|신청|접수|등록|제출|송금|이체|입금|출금|환불)(?!\\s*(?:내역|조회|목록|현황|상태|방법|안내|정보|번호|순|일))',
    '(?<!내)보내기|전송|발송|발신|답장|회신|게시(?!판|물|글)|발행|공개하기|업로드|올리기|댓글\\s*(?:달기|쓰기|작성)',
    '삭제|지우기|비우기|탈퇴|해지|폐기|초기화|배포|병합|초대|승인|서명|구독하기|가입하기'
  ].join('|')
)
const english =
  /\b(?:pay|buy|purchase|order now|place (?:your )?order|check ?out|send|reply|post|tweet|publish|submit|upload|delete|erase|discard|destroy|deactivate|unsubscribe|subscribe|transfer|withdraw|donate|refund|book|reserve|apply now|sign up|register|invite|approve|merge|deploy|release|create (?:pull request|issue|release|repository|account)|comment)\b/i
const japanese =
  /購入|注文|支払|決済|送金|振込|送信|返信|投稿|公開|削除|消去|登録|提出|申し込|申込|予約|退会|解約|承認|招待|デプロイ/
const weighty = (name = '') =>
  name.length <= 60 && (korean.test(name) || english.test(name) || japanese.test(name))

export const cut = (text: string, most: number) => {
  const plain = text.replace(/\s+/g, ' ').trim()
  return plain.length > most ? plain.slice(0, most - 1).trimEnd() + '…' : plain
}
/** How a thing on a page is called in a sentence. */
export const called = ({ says, first, name, kind }: Thing) => {
  const words = cut(name && !name.startsWith('? ') ? name : first || says || '', 40)
  return words ? `‘${words}’` : kind === 'image' ? '그림' : '이 자리'
}
/** Pressing it once more takes it back. */
const toggles = ({ kind = '', type = '' }: Thing & { type?: string }) =>
  /^(?:checkbox|radio|switch)$/.test(kind) || type === 'checkbox' || type === 'radio'
/** The same page, or a place in it, is no way out of it. */
const leads = ({ url, link }: About) => {
  if (!link || !URL.canParse(link) || !/^https?:$/.test(new URL(link).protocol)) return false
  return link.split('#')[0] !== url.split('#')[0]
}

/** Why the person is asked first, as a heading and its detail. */
export function weigh(step: HandStep, about: About): Serious | undefined {
  if (homemade(about.url)) return
  const { site, form } = about
  const where = (what: string) => what + ' · ' + site
  const name = about.says && about.says.length <= 60 ? about.says : about.name
  const press = called(about) + ' 누르기'
  if (step.do === 'attach') {
    const file = step.file?.split(/[\\/]/).pop() ?? ''
    return { title: `${file} 올리기`, detail: where(called(about)) }
  }
  if (step.final) return { title: step.final, detail: step.do === 'click' ? where(press) : site }
  if (step.do === 'click' || step.do === 'drag') {
    // A plain link only goes somewhere else, and a tick can be taken away again.
    if (leads(about) || toggles(about)) return
    if (weighty(name) || weighty(about.name)) {
      const more = cut(name ?? '', 120)
      return { title: press, detail: press.includes(more) ? site : where(more) }
    }
    if (about.submits && form?.card) return { title: press, detail: where('카드 정보를 보내요') }
    return
  }
  const enters =
    (step.do === 'type' && step.enter) || (step.do === 'key' && /enter|return/i.test(step.key ?? ''))
  if (!enters) return
  // In a message box this sends it. In a search box it looks for something.
  if (about.many && about.personal)
    return { title: `${called(about)}에 쓴 글 보내기`, detail: where(cut(step.text ?? '', 160)) }
  if (form && !form.search && form.sends && weighty(form.button))
    return { title: `‘${cut(form.button!, 40)}’ 보내기`, detail: site }
}

/** Only the person may fill it in, except in something they build themself. */
export const theirs = (step: HandStep, about: About) =>
  !homemade(about.url) &&
  ((step.do === 'type' && !!about.secret) ||
    (step.do === 'key' && !!about.secret && /^.$/u.test(step.key ?? '')) ||
    // Signing in is a decision, too.
    (step.do === 'click' && !!about.submits && !!about.form?.password))

// --- Programs -----------------------------------------------------------------------------------------
/** In a program these are heavy as well: something gets lost, the PC restarts, or something new may
 * run on it. */
const risky = new RegExp(
  [
    '저장\\s*(?:안\\s*함|하지\\s*않)|덮어\\s*쓰|(?:다시|재)\\s*시작|재부팅|시스템\\s*종료|전원\\s*끄|로그아웃',
    '^(?:지금\\s*)?설치(?:하기)?(?:\\(\\w\\))?$|^제거(?:하기)?(?:\\(\\w\\))?$|(?:프로그램|앱)\\s*제거|(?:콘텐츠|편집)\\s*사용|매크로',
    "don['’]?t save|without saving|overwrite|restart|reboot|shut ?down|(?:log|sign) ?out",
    '^install(?: now)?$|uninstall|enable (?:content|editing|macros)',
    '保存しない|上書き|再起動|シャットダウン|ログアウト|サインアウト|インストール'
  ].join('|'),
  'i'
)
/** A question about something that cannot be taken back. */
const heavy = new RegExp(
  [
    '삭제|지우|지울|비우|비울|덮어|바꾸시|바꿀까|교체|잃|사라|영구|되돌릴\\s*수|초기화|포맷|인쇄|보내시|보낼까|전송|결제',
    '다시\\s*시작|종료하|설치|실행하시|실행할까|알\\s*수\\s*없는|신뢰|보안\\s*경고|허용|변경할\\s*수\\s*있도록',
    "delet|eras|overwrit|replac|\\blos[et]|discard|permanent|(?:cannot|can['’]?t) be undone|\\bformat|\\bprint",
    '\\bsend|\\bpay|restart|shut ?down|install|\\brun\\b|unknown publisher|trust|security warning|allow',
    '削除|消去|上書き|失わ|元に戻|送信|再起動|インストール|実行|信頼|許可'
  ].join('|'),
  'i'
)
// What such words come down to. Two of them can say the same thing.
const matters = Object.entries({
  loss: /삭제|지우|지울|비우|비울|잃|사라|영구|되돌릴\s*수|초기화|포맷|탈퇴|해지|폐기|제거|저장\s*(?:안\s*함|하지\s*않)|delet|eras|discard|destroy|deactivat|unsubscri|uninstall|\blos[et]|permanent|undone|\bformat|don['’]?t save|without saving|削除|消去|失わ|元に戻|退会|解約|保存しない/i,
  over: /덮어|바꾸시|바꿀까|교체|overwrit|replac|上書き/i,
  reach:
    /(?<!내)보내|보낼|전송|발송|발신|답장|회신|게시(?!판|물|글)|발행|공개|업로드|올리|댓글\s*(?:달|쓰|작성|등록)|제출|배포|병합|초대|send|reply|post|tweet|publish|submit|upload|comment|merge|deploy|release|invite|送信|返信|投稿|公開|提出|招待|デプロイ/i,
  money:
    /결제|구매|구입|주문(?!\s*내역)|예약(?!\s*내역)|예매|송금|이체|입금|출금|환불|구독|\bpay|\bbuy|purchas|\border|check ?out|transfer|withdraw|donat|refund|\bbook\b|reserv|\bsubscribe|購入|注文|支払|決済|送金|振込|予約/i,
  joins: /신청|접수|등록|승인|서명|가입|apply now|sign up|register|approv|登録|申し込|申込|承認/i,
  starts:
    /설치|실행|매크로|(?:콘텐츠|편집)\s*사용|신뢰|허용|install|\brun\b|enable (?:content|editing|macros)|unknown publisher|trust|allow|インストール|実行|信頼|許可/i,
  ends: /(?:다시|재)\s*시작|재부팅|종료|전원|로그아웃|restart|reboot|shut ?down|(?:log|sign) ?out|再起動|シャットダウン|ログアウト|サインアウト/i
})
const matter = (text: string) => matters.flatMap(([kind, words]) => (words.test(text) ? [kind] : []))
const amounts = (text: string) =>
  (text.match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/\D/g, '')).filter((n) => n.length > 2)
type Serious = { title: string; detail: string }
/** What the person has said yes to, for the small window that may ask about it once more. */
export const consent = ({ title }: Serious, about?: Thing) =>
  // In such a window itself, what comes next is something else: another line, another message.
  about?.question ? undefined : [title, about?.name, about?.says].filter(Boolean).join(' ')
/** Whether that is the very thing which is asked now. A new matter or another sum needs their word
 * again. */
export function settled(asks: string, agreed?: string) {
  if (!agreed) return false
  const now = matter(asks)
  const known = matter(agreed)
  if (!now.length) return ![korean, english, japanese, risky, heavy].some((words) => words.test(asks))
  return (
    now.every((kind) => known.includes(kind)) &&
    (!now.includes('money') || amounts(asks).every((sum) => amounts(agreed).includes(sum)))
  )
}
const refuses =
  /^(?:아니|취소|닫기|뒤로|나중|안 함|no\b|cancel|close|back|later|いいえ|キャンセル|閉じる)/i
/** Where one writes to somebody. Enter sends it there. */
const speaking = /메시지|답장|댓글|채팅|대화 입력|message|reply|comment|chat|メッセージ|返信|コメント/i
const seeking = /검색|찾기|찾을|주소|search|find|filter|address|url|検索/i
/** Opening it starts something that may do anything on this PC. */
const starts = new RegExp(
  [
    '\\.(?:exe|msi|msix|appx|bat|cmd|com|ps1|vbs|vbe|js|jse|wsf|hta|scr|cpl|reg|jar|lnk)\\b',
    '응용 프로그램|설치 관리자|배치 파일|스크립트|바로 가기',
    '\\b(?:application|installer|batch file|script|shortcut)\\b|アプリケーション|ショートカット'
  ].join('|'),
  'i'
)
/** `btnSendMail` says what it does as well as a name does. */
const spelled = (id = '') =>
  id
    .replace(/^\?\s*/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
/** Fields where Enter hands over what was written, instead of beginning a new line. */
const tells = ({ writes, many, share = 0, name = '' }: AppAbout) =>
  !!writes && !seeking.test(name) && (speaking.test(name) || (!!many && share < 0.45))
const plain = (text = '') => text.replace(/\s+/g, ' ').trim()

/** Why the person is asked before a step in a program. `mine` is what Aibo wrote there herself. */
export function weighApp(
  step: HandStep,
  about: AppAbout,
  { mine }: { mine?: string } = {}
): Serious | undefined {
  const { app, title, question, kind = '' } = about
  const window = cut(title, 60)
  const where = (what = '') =>
    [what, app.name, window.includes(app.name) ? '' : window].filter(Boolean).join(' · ')
  const press = called(about) + ' 누르기'
  const name = plain(about.name || about.says)
  if (step.final) return { title: step.final, detail: where(step.do === 'click' ? press : '') }

  const key = step.do === 'key' ? (step.key ?? '').toLowerCase().replace(/\s/g, '') : ''
  const enter = /^(?:enter|return)$/.test(key) || (step.do === 'type' && !!step.enter)
  if ((step.do === 'double' || enter) && about.row && starts.test(name))
    return { title: called(about) + ' 실행하기', detail: where() }

  // In a window that only asks something, a key answers it as well as a press.
  const answers = !about.writes && /^(?:enter|return|space|(?:alt\+)?[a-z])$/.test(key)
  if (step.do === 'click' || step.do === 'double' || answers) {
    if (toggles(about) || about.row || kind === 'tab' || about.writes) return
    if (question) {
      if (refuses.test(name)) return
      const says = name ? called(about) + ' 누르기' : step.key + ' 누르기'
      if (heavy.test(question)) return { title: `“${cut(question, 120)}”에 ${says}`, detail: where() }
    }
    const words = !name || name.startsWith('? ') ? spelled(about.id || name) : name
    // The keys of a calculator only clear a number.
    if (/calculator|^calc\b/i.test(app.id)) return
    if (step.do !== 'key' || /^(?:button|menuitem|link)$/.test(kind))
      if (risky.test(words) || weighty(words)) return { title: press, detail: where() }
    return
  }
  const sends =
    (enter && tells(about)) ||
    (!!about.writes && /^(?:(?:control|ctrl)\+(?:enter|return)|alt\+s)$/.test(key))
  if (sends)
    return {
      title: `${called(about)}에 쓴 글 보내기`,
      detail: where(cut(step.do === 'type' ? (step.text ?? '') : (about.value ?? ''), 160))
    }
  if (step.do === 'key') {
    if (!/^(?:(?:shift|control|ctrl)\+)*(?:delete|del)$/.test(key) || about.writes) return
    return { title: (about.name ? called(about) : '고른 것') + ' 지우기', detail: where('Delete 키') }
  }
  if (step.do === 'type') {
    // Writing something new over a text of the person takes theirs away.
    const there = plain(about.value)
    if (step.add || there.length <= 80 || there === plain(mine)) return
    if (plain(step.text).includes(there)) return
    return {
      title: `${called(about)}에 있던 글 바꾸기`,
      detail: where(`${there.length.toLocaleString('ko')}자`)
    }
  }
}
/** What only the person may do in a program. */
export const theirsInApp = (step: HandStep, about: AppAbout) =>
  ((step.do === 'type' || (step.do === 'key' && /^(?:.|enter|return)$/iu.test(step.key ?? ''))) &&
    !!about.secret) ||
  // Signing in is a decision, too.
  (step.do === 'click' &&
    !!about.signs &&
    /^(?:로그인|log ?in|sign ?in|ログイン)/i.test(plain(about.name || about.says)))

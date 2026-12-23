import { locale, tr } from '@aibo/words'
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
  /** Its name for those who can't see it. */
  aria?: string
  label?: string
  /** Whether something can be written there or chosen. */
  writes?: boolean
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
  /課金|寄付|返金|申請|アップロード|マージ|初期化|購入|注文|支払|決済|送金|振込|送信|返信|投稿|公開|削除|消去|登録|提出|申し込|申込|予約|退会|解約|承認|招待|デプロイ/
const chinese =
  /(?:付款|支付|购买|訂購|订购|预订|预约|申请|注册|提交|汇款|转账|充值|提现|退款|購買|匯款|轉帳)(?!\s*(?:记录|历史|详情|方式|状态|列表|说明|信息|须知))|下单|下單|结算|结账|結帳|发送|送出|发布|发表|回复|评论|上传|删除|刪除|清空|注销|退订|订阅|恢复出厂|部署|合并|邀请|批准|签署|报名/
/** The app speaks four languages, but the pages of the world are written in more. */
const others =
  /(?<!\p{L})(?:enviar|pagar|comprar|eliminar|borrar|publicar|envoyer|payer|acheter|supprimer|publier|commander|senden|bezahlen|kaufen|bestellen|löschen|veröffentlichen|invia|paga|acquista|elimina|pubblica|excluir|apagar|отправить|оплатить|купить|удалить|опубликовать)(?!\p{L})/iu
const known = [korean, english, japanese, chinese, others]
const weighty = (name = '', most = 60) => name.length <= most && known.some((words) => words.test(name))
/** As a link it usually only leads to where such a thing is done. These do it on the way. */
const direct =
  /^\s*(?:삭제|지우기|비우기|탈퇴|해지|초기화|보내기|전송|발송|게시|발행|delete|erase|discard|destroy|send|publish|削除|消去|送信|公開|删除|刪除|清空|发送|发布)(?:하기|する)?\s*$/i

export const cut = (text: string, most: number) => {
  const plain = text.replace(/\s+/g, ' ').trim()
  return plain.length > most ? plain.slice(0, most - 1).trimEnd() + '…' : plain
}
/** How a thing on a page is called in a sentence. */
export const called = ({ says, first, name, kind }: Thing) => {
  const words = cut(name && !name.startsWith('? ') ? name : first || says || '', 40)
  return words ? `‘${words}’` : kind === 'image' ? tr('the picture') : tr('this spot')
}
/** Pressing it once more takes it back. */
const toggles = ({ kind = '', type = '' }: Thing & { type?: string }) =>
  /^(?:checkbox|radio|switch)$/.test(kind) || type === 'checkbox' || type === 'radio'
/** The same page, or a place in it, is no way out of it. */
const leads = ({ url, link }: About) => {
  if (!link || !URL.canParse(link) || !/^https?:$/.test(new URL(link).protocol)) return false
  return link.split('#')[0] !== url.split('#')[0]
}

const activates = (step: HandStep) =>
  step.do === 'key' &&
  /^(?:(?:ctrl|control|meta|command|cmd|win|alt|shift)\+)*(?:space|enter|return)$/i.test(
    (step.key ?? '').replace(/\s/g, '')
  )

/** Why the person is asked first, as a heading and its detail. */
export function weigh(step: HandStep, about: About): Serious | undefined {
  if (homemade(about.url)) return
  const { site, form } = about
  const where = (what: string) => what + ' · ' + site
  const name = about.says && about.says.length <= 60 ? about.says : about.name
  const names = [name, about.name, about.aria]
  // Something that takes no letters is pressed, whatever the step is called.
  const presses =
    step.do === 'click' ||
    step.do === 'drag' ||
    (activates(step) &&
      !about.writes &&
      (about.writes === false || about.kind === 'button' || about.tag === 'BUTTON')) ||
    (step.do === 'type' && about.writes === false) ||
    (step.do === 'choose' && about.writes === false)
  const press = tr('Press {called}', { called: called(about) })
  if (step.do === 'attach') {
    const file = step.file?.split(/[\\/]/).pop() ?? ''
    return { title: tr('Upload {file}', { file }), detail: where(called(about)) }
  }
  if (step.final)
    return {
      title: step.final,
      detail: where(
        step.do === 'click'
          ? press
          : step.do === 'key'
            ? [tr('{key} key', { key: step.key }), about.name && called(about)]
                .filter(Boolean)
                .join(' · ')
            : called(about)
      )
    }
  if (step.do === 'choose' && weighty(step.text) && (about.writes === false || form?.sends))
    return {
      title: tr('Choose “{words}” in {name}', { words: cut(step.text ?? '', 60), name: called(about) }),
      detail: site
    }
  if (presses) {
    // A plain link only goes somewhere else, and a tick can be taken away again.
    if (toggles(about) || (leads(about) && !names.some((one) => direct.test(one ?? '')))) return
    // A small window that asks whether something may be lost, sent or paid is answered with it.
    if (
      about.question &&
      about.question.length <= 300 &&
      !/cookie|쿠키|クッキー/i.test(about.question) &&
      !refuses.test(name ?? '') &&
      matter(about.question).some((kind) => ['loss', 'over', 'send', 'publish', 'money'].includes(kind))
    )
      return {
        title: tr('“{cut}”: {says}', { cut: cut(about.question, 120), says: press }),
        detail: site
      }
    if (names.some((one) => weighty(one, about.kind === 'button' ? 400 : 60))) {
      const more = cut(name ?? '', 120)
      return { title: press, detail: press.includes(more) ? site : where(more) }
    }
    if (about.submits && form?.card)
      return { title: press, detail: where(tr('This sends card details')) }
    return
  }
  const enters =
    (step.do === 'type' && step.enter) || (step.do === 'key' && /enter|return/i.test(step.key ?? ''))
  if (!enters) return
  // In a message box this sends it. In a search box it looks for something.
  if (
    about.personal &&
    !form?.search &&
    (about.many ||
      [about.name, about.label].some((one) => speaking.test(one ?? '') && !seeking.test(one ?? '')))
  )
    return {
      title: tr('Send what is written in {called}', { called: called(about) }),
      detail: where(cut(step.text ?? '', 160))
    }
  if (form && !form.search && form.sends && weighty(form.button))
    return { title: tr('Send ‘{cut}’', { cut: cut(form.button!, 40) }), detail: site }
}

/** Keys that leave something in a field. */
const writing =
  /^(?:shift\+)?.$|^(?:control|ctrl|meta|command|cmd|win)\+(?:shift\+)?v$|^shift\+insert$|^space$/iu
/** Only the person may fill it in, except in something they build themself. */
export const theirs = (step: HandStep, about: About) =>
  !homemade(about.url) &&
  ((step.do === 'type' && !!about.secret) ||
    (step.do === 'key' && !!about.secret && writing.test((step.key ?? '').replace(/\s/g, ''))) ||
    // Signing in is a decision, too.
    ((step.do !== 'key' || activates(step)) &&
      !about.writes &&
      !!about.submits &&
      !!about.form?.password))

// --- Programs -----------------------------------------------------------------------------------------
/** In a program these are heavy as well: something gets lost, the PC restarts, or something new may
 * run on it. */
const risky = new RegExp(
  [
    '저장\\s*(?:안\\s*함|하지\\s*않)|덮어\\s*쓰|(?:다시|재)\\s*시작|재부팅|시스템\\s*종료|전원\\s*끄|로그아웃',
    '^(?:지금\\s*)?설치(?:하기)?(?:\\(\\w\\))?$|^제거(?:하기)?(?:\\(\\w\\))?$|(?:프로그램|앱)\\s*제거|(?:콘텐츠|편집)\\s*사용|매크로',
    "don['’]?t save|without saving|overwrite|restart|reboot|shut ?down|(?:log|sign) ?out",
    '^install(?: now)?$|uninstall|enable (?:content|editing|macros)',
    '保存しない|上書き|再起動|シャットダウン|ログアウト|サインアウト|インストール',
    '不保存|覆盖|重新启动|重启|关机|注销|登出|^(?:立即)?安装(?:\\(\\w\\))?$|卸载|启用(?:内容|编辑|宏)'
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
    '削除|消去|上書き|失わ|元に戻|送信|再起動|インストール|実行|信頼|許可',
    '删除|清空|覆盖|替换|丢失|永久|无法(?:撤销|恢复)|格式化|打印|发送|支付|重启|关机|安装|运行|未知发布者|信任|安全警告|允许'
  ].join('|'),
  'i'
)
// What such words come down to. Two of them can say the same thing.
const matters = Object.entries({
  loss: /삭제|지우|지울|비우|비울|잃|사라|영구|되돌릴\s*수|초기화|포맷|탈퇴|해지|폐기|제거|저장\s*(?:안\s*함|하지\s*않)|delet|eras|discard|destroy|deactivat|unsubscri|uninstall|\blos[et]|permanent|undone|\bformat|don['’]?t save|without saving|削除|消去|失わ|元に戻|退会|解約|保存しない|删除|清空|丢失|永久|无法(?:撤销|恢复)|格式化|注销账|卸载|不保存/i,
  over: /덮어|바꾸시|바꿀까|교체|overwrit|replac|上書き|覆盖|替换/i,
  send: /(?<!내)보내|보낼|전송|발송|발신|답장|회신|제출|초대|send|reply|submit|invite|送信|返信|提出|招待|发送|送出|回复|提交|邀请/i,
  publish:
    /게시(?!판|물|글)|발행|공개|업로드|올리|댓글\s*(?:달|쓰|작성|등록)|배포|병합|\bpost|tweet|publi[sc]|upload|comment|merge|deploy|release|投稿|公開|デプロイ|发布|发表|上传|部署|合并|评论/i,
  money:
    /결제|구매|구입|주문(?!\s*내역)|예약(?!\s*내역)|예매|송금|이체|입금|출금|환불|구독|\bpay|\bbuy|purchas|\border|check ?out|transfer|withdraw|donat|refund|\bbook\b|reserv|\bsubscribe|購入|注文|支払|決済|送金|振込|予約|课金|課金|付款|支付|购买|購買|下单|结算|结账|订购|预订|汇款|转账|充值|提现|退款|订阅/i,
  joins:
    /신청|접수|등록|승인|서명|가입|apply now|sign up|register|approv|登録|申し込|申込|承認|申请|注册|登记|报名|批准|签署/i,
  starts:
    /설치|실행|매크로|(?:콘텐츠|편집)\s*사용|신뢰|허용|install|\brun\b|enable (?:content|editing|macros)|unknown publisher|trust|allow|インストール|実行|信頼|許可|安装|运行|信任|允许|启用/i,
  ends: /(?:다시|재)\s*시작|재부팅|종료|전원|로그아웃|restart|reboot|shut ?down|(?:log|sign) ?out|再起動|シャットダウン|ログアウト|サインアウト|重新启动|重启|关机|登出|注销(?!账)/i
})
const matter = (text: string) => matters.flatMap(([kind, words]) => (words.test(text) ? [kind] : []))
/** Sums and counts with what they are counted in. A point is not a comma: 12.34 is not 1,234. */
function amounts(text: string) {
  const found: { value: string; unit: string }[] = []
  const rest = text.replace(
    /(US\$|[$€£¥￥₩]|\b(?:USD|EUR|GBP|JPY|CNY|KRW)\b)?\s*(\d+(?:[.,]\d+)*)\s*(원|円|元|달러|엔|유로|%|개|건|명|장|件|個|个|(?:USD|EUR|GBP|JPY|CNY|KRW|dollars?|won|yen|euros?)\b)?/gi,
    (_all, before = '', digits: string, after = '') => {
      const cents = /^\d+(?:[.,]\d{3})*[.,](\d{1,2})$/.exec(digits)?.[1] ?? ''
      const whole = (cents ? digits.slice(0, -cents.length - 1) : digits).replace(/\D/g, '')
      const value =
        whole.replace(/^0+(?=\d)/, '') + (/[1-9]/.test(cents) ? '.' + cents.padEnd(2, '0') : '')
      const unit = Object.entries(units).find(([, names]) => names.test(before || after))?.[0]
      found.push({ value, unit: unit ?? '' })
      return ' '
    }
  )
  return { found, rest }
}
const units = {
  dollar: /^(?:US\$|\$|USD|dollars?|달러)$/i,
  euro: /^(?:€|EUR|euros?|유로)$/i,
  pound: /^(?:£|GBP)$/i,
  won: /^(?:₩|KRW|won|원)$/i,
  yen: /^(?:¥|￥|JPY|CNY|yen|円|元|엔)$/i
}
/** What is said around the matter in such a question, and names nothing. */
const around = new Set(
  (
    'are you sure do want would like to really this that these it the a an all of for with in on and or your my be is will can cannot can t undone now please confirm confirmation ok okay yes no continue proceed permanently forever action selected item items entry entries s here press ' +
    '정말 정말로 계속 이 그 저 해당 선택 선택한 고른 것 항목 모두 전체 전부 지금 바로 영구 영구적으로 확인 취소 수 없 없어요 없습니다 있 하 하시 할 할까요 하시겠 하시겠어요 하시겠습니까 시겠어요 시겠습니까 까요 습니까 됩니다 돼요 돌 되돌릴 되돌 다시 진행 진행할까요 작업 내용 누르기 해 요 을 를 은 는 가 에 에게 의 로 으로 와 과 도 만 ' +
    '本当 この その 操作 取り消せ 取り消す 確認 続行 続ける すべて 全て 选中 确定 确认 要 吗 此 该 这 这个 操作 无法 撤销 不可 恢复 是否 继续 您 你 的 了 将 会 所有 全部 所选 项 项目 永久'
  ).split(' ')
)
const segments = new Intl.Segmenter('en', { granularity: 'word' })
const words = (text: string) =>
  [...segments.segment(text.normalize('NFKC').toLowerCase())]
    .filter((s) => s.isWordLike)
    .map((s) => s.segment)
/** Without the words for what is done. */
function without(text: string) {
  for (const list of [...known, risky, heavy, ...Object.values(matters).map(([, words]) => words)])
    text = text.replace(new RegExp(list.source, 'gi' + (list.unicode ? 'u' : '')), ' ')
  return text
}
/** What one names when it is not just anything on the page: something in quotes, a file, an address,
 * a name with a capital letter, or something so large that it needs its own word. */
const particular =
  /(?<!\p{L})["“”‘'«「『]\S|\S@\S|[\p{L}\d_-]\.[a-z]{2,5}(?![a-z])|(?<=[\p{L}\d,] )\p{Lu}\p{Ll}|계정|회원|저장소|워크스페이스|조직|데이터베이스|\b(?:account|repositor|workspace|organi[sz]ation|database|everything)|アカウント|リポジトリ|ワークスペース|组织|账[号户]|仓库|工作区/u
/** Whether the question names nothing that was not named before. */
function named(asks: string, agreed: string) {
  const left = asks.replace(
    /되돌릴\s*수\s*(?:도\s*)?없\S*|(?:cannot|can['’]?t) be undone|元に戻(?:せ|す)?|无法(?:撤销|恢复)/gi,
    ' '
  )
  const said = agreed.normalize('NFKC').toLowerCase()
  return words(without(left)).every((word) => {
    // Endings of Japanese verbs, and particles of Korean ones, name nothing.
    if (around.has(word) || /^[\p{Script=Hiragana}ー]+$/u.test(word)) return true
    if (/[가-힣]/.test(word)) {
      const stem = word.replace(
        /(?:하시겠어요|하시겠습니까|할까요|하기|시겠어요|시겠습니까|까요|습니까|에게|에서|으로|을|를|은|는|이|가|에|의|로|와|과|도|만)$/,
        ''
      )
      return !stem || around.has(stem) || said.includes(stem)
    }
    return said.includes(word)
  })
}
export type Serious = { title: string; detail: string }
/** What the person has said yes to, for the small window that may ask about it once more. Only what
 * they could read counts. */
export const consent = ({ title, detail }: Serious, about?: Thing) =>
  // In such a window itself, what comes next is something else: another line, another message.
  about?.question ? undefined : { title, detail }
/** Whether that is the very thing which is asked now. Another matter, another target or another sum
 * needs their word again. */
export function settled(asks: string, agreed?: Serious, press = '') {
  if (!agreed) return false
  const now = amounts(asks + '. ' + press)
  const before = amounts([agreed.title, agreed.detail].filter(Boolean).join(' '))
  const same =
    matter(now.rest).every((kind) => matter(before.rest).includes(kind)) &&
    now.found.every(
      ({ value, unit }) =>
        (!unit && value === '1') ||
        before.found.some((one) => one.value === value && (!one.unit || !unit || one.unit === unit))
    )
  if (!same) return false
  // A bare ‘Delete’ says of what only by where it stands, so the question may put a word to it.
  const nameless = named(amounts(agreed.title).rest, '')
  return named(amounts(asks).rest, before.rest) || (nameless && !particular.test(asks))
}
const refuses =
  /^(?:아니|취소|닫기|뒤로|나중|안 함|no\b|cancel|close|back|later|いいえ|キャンセル|閉じる|戻る|取消|关闭|返回|稍后|不用|否)/i
/** Where one writes to somebody. Enter sends it there. */
const speaking =
  /메시지|답장|댓글|채팅|대화 입력|message|reply|comment|chat|メッセージ|返信|コメント|チャット|消息|留言|回复|评论|聊天/i
const seeking = /검색|찾기|찾을|주소|search|find|filter|address|url|検索|搜索|查找|筛选|网址|地址/i
/** Opening it starts something that may do anything on this PC. */
const starts = new RegExp(
  [
    '\\.(?:exe|msi|msix|appx|bat|cmd|com|ps1|vbs|vbe|js|jse|wsf|hta|scr|cpl|reg|jar|lnk)\\b',
    '응용 프로그램|설치 관리자|배치 파일|스크립트|바로 가기',
    '\\b(?:application|installer|batch file|script|shortcut)\\b|アプリケーション|ショートカット|应用程序|安装程序|批处理|脚本|快捷方式'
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
  // What stands on a button now counts, and not only what it was called when it was read.
  const acts = /^(?:button|menuitem|link)$/.test(kind)
  const says = acts ? plain(about.says) : ''
  const shows = { ...about, name: says || about.name }
  const press = tr('Press {called}', { called: called(shows) })
  const name = plain(shows.name || about.says)
  if (step.final) {
    const what =
      step.do === 'key'
        ? [tr('{key} key', { key: step.key }), about.name && called(shows)].filter(Boolean).join(' · ')
        : step.do === 'click' || step.do === 'double'
          ? press
          : ''
    return { title: step.final, detail: where(what) }
  }

  const key = step.do === 'key' ? (step.key ?? '').toLowerCase().replace(/\s/g, '') : ''
  const enter = /^(?:enter|return)$/.test(key) || (step.do === 'type' && !!step.enter)
  if ((step.do === 'double' || enter) && about.row && starts.test(name))
    return { title: tr('Run {called}', { called: called(about) }), detail: where() }

  // In a window that only asks something, a key answers it as well as a press.
  const answers = !about.writes && /^(?:enter|return|space|(?:alt\+)?[a-z])$/.test(key)
  if (step.do === 'click' || step.do === 'double' || answers) {
    if (toggles(about) || about.row || kind === 'tab' || about.writes) return
    if (question) {
      if (refuses.test(name)) return
      const says = name
        ? tr('Press {called}', { called: called(about) })
        : tr('Press {key}', { key: step.key })
      if (heavy.test(question))
        return { title: tr('“{cut}”: {says}', { cut: cut(question, 120), says }), detail: where() }
    }
    const words = !name || name.startsWith('? ') ? spelled(about.id || name) : name
    // The keys of a calculator only clear a number.
    if (/calculator|^calc\b/i.test(app.id)) return
    if (step.do !== 'key' || /^(?:button|menuitem|link)$/.test(kind))
      if ([words, plain(about.name)].some((one) => risky.test(one) || weighty(one)))
        return { title: press, detail: where() }
    return
  }
  const sends =
    (enter && tells(about)) ||
    (!!about.writes && /^(?:(?:control|ctrl)\+(?:enter|return)|alt\+s)$/.test(key))
  if (sends)
    return {
      title: tr('Send what is written in {called}', { called: called(about) }),
      detail: where(cut(step.do === 'type' ? (step.text ?? '') : (about.value ?? ''), 160))
    }
  if (step.do === 'key') {
    if (!/^(?:(?:shift|control|ctrl)\+)*(?:delete|del)$/.test(key) || about.writes) return
    return {
      title: tr('Delete {note}', { note: about.name ? called(about) : tr('what is chosen') }),
      detail: where(tr('Delete key'))
    }
  }
  if (step.do === 'type') {
    // Writing something new over a text of the person takes theirs away.
    const there = plain(about.value)
    if (step.add || there.length <= 80 || there === plain(mine)) return
    if (plain(step.text).includes(there)) return
    return {
      title: tr('Replace what is in {called}', { called: called(about) }),
      detail: where(tr('{count} characters', { count: there.length.toLocaleString(locale()) }))
    }
  }
}
/** What only the person may do in a program. */
export const theirsInApp = (step: HandStep, about: AppAbout) =>
  ((step.do === 'type' ||
    activates(step) ||
    (step.do === 'key' && writing.test((step.key ?? '').replace(/\s/g, '')))) &&
    !!about.secret) ||
  // Signing in is a decision, too.
  ((step.do === 'click' || step.do === 'double' || activates(step)) &&
    !!about.signs &&
    /^(?:로그인|log ?in|sign ?in|ログイン|サインイン|登录|登入)/i.test(plain(about.name || about.says)))

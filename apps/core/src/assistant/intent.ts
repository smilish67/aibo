// Local routing is based only on the user's current instruction. A pasted
// document, a model response or a previous "yes" can never grant write access.
const vocabulary = [
  ['channel', /(?:채널|대화방|채팅방|\bchannel\b)/iu],
  ['area', /(?:작업\s*공간|작업\s*영역)/u],
  ['project', /(?:프로젝트|\bproject\b)/iu],
  ['issue', /(?:이슈|티켓|할\s*일|\bissue\b|\bticket\b)/iu],
  ['document', /(?:문서|페이지|캔버스|\b(?:page|document)\b)/iu],
  ['memo', /(?:메모|노트|\bnote\b)/iu]
] as const
type Resource = (typeof vocabulary)[number][0]
export type Intent = {
  resource: Resource
  verb: 'create' | 'open' | 'list'
  name?: string
  workspace?: boolean
  access?: 'private' | 'public'
  canvas?: boolean
}
const external =
  /(?:슬랙|디스코드|텔레그램|왓츠앱|팀즈|유튜브|카카오톡|카톡|외부|노션|지라|구글|메일|\b(?:drive|slack|discord|notion|github|gmail|teams|telegram|youtube|jira|google)\b|https?:\/\/)/iu
const indirect =
  /(?:말고|말아|하지\s*마|않(?:아|고|을|는|으)|만들지|만들\s*수|생성하지|추가하지|금지|중지|취소|어떻게|뭐야|무엇|가능|할\s*수|되면|라면|경우|알려|예시|예를|가정|가령|방법|사용법|뜻|요청을|명령어|명령문|문구|그대로|인용|번역해|설명|보고서|코드로|거절|연습문제|할까|않을까|안\s*(?:만들|생성|추가)|\b(?:why|how|example|can|don't|not|avoid|stop|without)\b)/iu
const chained =
  /(?:한\s*다음|만들(?:고|어서|면)|생성(?:한|하고|해서)|추가(?:하고|해서)|삭제|공유해|초대|전송|보내|게시|추천|의견|여러\s*개|[두세네]\s*개|[2-9]\d*\s*개|@|[;{}])/u
const quoted = /[“"'‘「《\x60]([^“”"'‘’「」《》\x60\n]{1,200})[”"'’」》\x60]/u
const prefix =
  /^(?:(?:크리스|아이보|아마데우스|여기|나한테|저한테|우리|지금|현재|여기에|그냥|우선|일단|혹시|바로|이번에|부탁인데)(?:야|아|에|에서|의)?(?:[,! ]+|$)|(?:이|현재|지금|여기|우리)?\s*프로젝트(?:에다가|에서|에|용)\s*)+/iu
const requestEnd = String.raw`(?:\s*해)?(?:\s*주(?:세?요|시겠어요|라)|\s*줘(?:요|봐)?|\s*줄래(?:요)?|\s*봐(?:줘)?|\s*둬|\s*부탁(?:해|드려요)?|\s*주실래)?$`
const create = new RegExp(
  String.raw`(?:만들(?:어|기|자)|파|개설|생성|추가|등록|열어놓|남겨|적어|작성)` + requestEnd,
  'u'
)
const read = new RegExp(
  String.raw`(?:열어|보여|찾아|띄워|이동|가자|보러\s*가|들어가|어디야|어딨어|보자|확인|볼래|있어|있니|있지|뭐가\s*있어|뭐가\s*있지|알려)` +
    requestEnd,
  'u'
)
const listWords = /(?:목록|리스트|전체|모두|다\s*보여|어떤|뭐가|무슨|몇\s*개|뭐뭐|뭐\s*있|어떤\s*게)/u
function simple(value: string) {
  return value
    .trim()
    .replace(
      /^(?:(?:새로운|신규|새로|새(?=\s)|하나|한\s*개|1개|좀|개인용|내가|내|우리|하나만|하나\s*더|하나를|한번|더|대충|테스트로|테스트라|테스트용으로|아무거나|아무렇게나|일단|바로|이름은|이름을|이름으로|이름이|제목은|제목을|제목으로|제목이|목록|관련된|해당|같이|전부|모두|전체|지금|있는|몇\s*개|뭐가|어떤|무슨|가능한|비공개|공개|나만\s*(?:보는|쓰는)|비밀|아무\s*이름으로|한\s*번|만)\s*)+/u,
      ''
    )
    .replace(
      /(?:\s*(?:이라는\s*이름으로|라는\s*이름으로|이라는|라는|이라고|라고|이란|란|이름으로|제목으로|하나(?:만|를)?|한\s*개|1개|좀|새로|한번|바로|아무렇게나|아무거나|부탁해|목록|리스트|전부|모두|몇\s*개|뭐가|뭐|전체|아무\s*이름으로))+$/u,
      ''
    )
    .trim()
}
const compact = (s: string) =>
  s
    .normalize('NFC')
    .trim()
    .replace(/[!?.~。？！]+$/u, '')
    .trim()

export function intent(input: string): Intent | undefined {
  if (input.length > 450 || /[\n\r\u0000-\u001f]/u.test(input)) return
  const raw = compact(input)
    .replace(prefix, '')
    .replace(/^(?:아이보\s*안(?:에서|에)|아이보\s*내(?:에서|에))\s*/u, '')
    .trim()
  const quote = quoted.exec(raw)
  const hash = /(?:^|\s)#([^\s#]+?)(?=\s|$)/u.exec(raw)?.[1]
  // Keep only the name opaque. An instruction quoted in its entirety is data.
  const masked = quote ? raw.replace(quote[0], '§NAME') : raw
  if (external.test(masked) || chained.test(masked) || raw.includes('§NAME')) return
  const workspace = /(?:전체\s*)?워크스페이스|전역|공용\s*공간/u.test(masked)
  let source = masked
    .replace(/(?:(?:전체|이)\s*)?워크스페이스(?:에서|에|의)?|전역(?:에)?|공용\s*공간(?:에)?/u, '')
    .trim()
  const english =
    /^(?:please\s+)?(create|add|make|open|show|list|find)\s+(?:(?:a|an|the|new|public|private)\s+)*/i.exec(
      source
    )
  const command =
    /^(이슈|티켓|채널|프로젝트|작업\s*공간|문서|페이지)\s*(?:만들기|추가|등록|생성|만들어\s*줘)\s*[:：]\s*(.+)$/u.exec(
      source
    )
  const writing =
    !!command ||
    (english ? ['create', 'add', 'make'].includes(english[1].toLowerCase()) : create.test(source))
  if (!writing && !english && !read.test(source) && !/(?:목록|리스트)$/u.test(source)) return
  if (
    writing &&
    (indirect.test(source) ||
      /(?:삭제|초대|워크트리|브랜치|필요한|만드는|만든다고|부터|파일|아티팩트|앱(?:을|으로|\s|$)|도구|자막|산출물|자료를|첨부|선택한|따라|정리해서|만들었|참고해|보고서|보드에|로딩|번역해|옮겨|연결|자동화|약속|동기화|연동|출시하면|자동으로|스레드|시간마다|분마다)/u.test(
        source
      ))
  )
    return
  if (!writing && /(?:말고|금지|예시|방법|않|하지\s*마|열지|어떻게|추천|설명)/u.test(source)) return
  const visibility = source.replace(/#\S+/gu, '')
  const access = /비공개|비밀|나만|\bprivate\b/iu.test(visibility)
    ? 'private'
    : /(?:^|\s)공개(?=\s|채널|로)|\bpublic\b/iu.test(visibility)
      ? 'public'
      : undefined
  source = command
    ? command[1]
    : english
      ? source.slice(english[0].length)
      : source.replace(writing ? create : read, '')
  source = source
    .trim()
    .replace(/^(?:새로운|새로|새(?=(?:채널|문서|이슈|프로젝트|메모|티켓|페이지)))\s*/u, '')
  const matches = vocabulary.filter(([, r]) => r.test(source))
  const pair = matches.length === 1 ? matches[0] : undefined
  if (!pair && !(hash && !matches.length)) return
  if (pair && source.split(pair[1]).length !== 2) return
  const [resource, word] = pair ?? (['channel', /#\S+/u] as const)
  const [left, right] = source.split(word)
  // A location is not a title. Leave these lookups with board grounding, which
  // can match material and document titles as well as ordinary notes.
  if (!writing && !quote && !hash && /^(?:보드|홈)(?:에서|에 있는)\s*/u.test(left)) return
  const before = simple(left)
  const after = simple((right ?? '').replace(/^(?:[은는을를도만]|으로|로|에서|에|중에|중|:|：)\s*/u, ''))
  if (!command && before && after && (writing || (!quote && !hash))) return
  const direct = command?.[2] ?? (before || after)
  let name = (quote?.[1] ?? hash ?? direct).trim()
  if (!quote && !hash && !command)
    name = name
      .replace(/^(?:named|called)\s+/iu, '')
      .replace(/(?:이라는|라는|이란|라고|으로|로|을|를)$/u, '')
      .trim()
  if (resource === 'channel') name = name.replace(/^#/u, '')
  if (
    !quote &&
    !hash &&
    !command &&
    /^(?:아무거나|뭐든|하나만|하나|한개|한\s*개|나에게|하나\s*더|이|새|기존|새로운|아무|개|아무렇게나|방금|방금\s*만든|지금|다|어떤\s*게|어떤\s*것|무슨|뭐|뭐가|현재|어디|뭐뭐|그|아무\s*이름.*|[가-힣]+장이나)$/u.test(
      name
    )
  )
    name = ''
  if (name.length > 200 || name.includes('§NAME')) return
  if (
    !quote &&
    !hash &&
    !command &&
    /(?:기능|테스트\s*코드|로그인\s*정보|뭐야|링크를|폴더|정리해|제목을|참고해서|요약해|분석해|목록을|관련해서|말해|열어|만들어|추가해|부터|어떻게|비교|자료를|내용을|자동으로|입력한|공유할|이름만|사용법|목록이|로그를|채팅을)/u.test(
      name
    )
  )
    return
  const verb = writing
    ? 'create'
    : (!name && listWords.test(masked)) || english?.[1].toLowerCase() === 'list'
      ? 'list'
      : 'open'
  return { resource, verb, name: name || undefined, workspace, access, canvas: /캔버스/u.test(source) }
}

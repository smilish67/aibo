import { readPersonal } from '../security/google.ts'
import type { Actor, Context } from '../contract.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'

const missing = {
  google_not_configured:
    '아직 Google 연결이 설정되지 않았어요. 서버에 Google OAuth를 설정하면 받은 편지함에서 계정을 연결할 수 있어요.',
  google_reauth: 'Google 계정을 다시 연결해 주세요. 받은 편지함이나 모바일 브리핑에서 연결할 수 있어요.',
  google_unavailable: '지금은 Google에 연결할 수 없어요. 잠시 뒤 다시 확인해 주세요.'
}
const title = (s: string) => scrub(s.replace(/\s+/g, ' ').trim()).slice(0, 120)
export async function personal(
  ctx: Context,
  actor: Actor,
  projectId: string,
  text: string
): Promise<Answer | undefined> {
  const drive = /(?:구글\s*)?드라이브|(?:Google\s+)?\bDrive\b|최근\s*(?:구글\s*)?문서/iu.test(text)
  const calendar =
    /(?:캘린더|스케줄|일정|다음\s*(?:회의|약속)|(?:이번\s*주|오늘).{0,12}(?:회의|약속)|\bcalendar\b)/iu.test(
      text
    )
  if (!(drive || calendar) || /\b[A-Z][A-Z0-9]{0,9}-\d+\b|카드|이슈|티켓/iu.test(text)) return
  if (
    /(?:삭제|바꿔|취소해|옮겨|미뤄|등록해|공유해|추가해|수정해|초대해|보내\s*줘|잡아\s*줘)/u.test(text)
  )
    return { text: 'Google 연결은 읽기 전용이에요. 일정이나 문서를 변경하지 않았어요.' }
  const next = /다음\s*(?:일정|약속|회의)|가장\s*가까운|곧\s*있을/u.test(text)
  const week = /이번\s*주|주간/u.test(text) || next
  if (!drive && /내일|모레|다음\s*주|어제|지난\s*주/u.test(text))
    return { text: '지금 조회할 수 있는 기간은 오늘과 이번 주예요.' }
  const result = await readPersonal(ctx, actor, projectId, drive ? 'drive' : week ? 'week' : 'today')
  if (result.kind === 'error') return { text: missing[result.code] }
  if (result.kind === 'drive') {
    if (!result.items.length) return { text: '최근 Google Drive 문서가 없어요.' }
    const files = result.items.slice(0, 5).map((item, i) => i + 1 + '. ' + title(item.name))
    return { text: '최근 Google Drive 문서예요.\n' + files.join('\n') }
  }
  const now = Date.now()
  // Calendar returns startTime order. All-day dates already started at local
  // midnight. Parsing them as UTC would make today's entry look upcoming in Seoul.
  const today = new Date(now).toLocaleDateString('sv-SE', { timeZone: result.timeZone })
  const list = next
    ? result.items.filter((e) => (e.start.length === 10 ? e.start > today : Date.parse(e.start) >= now))
    : result.items
  if (!list.length)
    return {
      text: next
        ? '이번 주에 예정된 다음 일정이 없어요.'
        : (week ? '이번 주에는' : '오늘은') + ' 등록된 일정이 없어요.'
    }
  const format = new Intl.DateTimeFormat('ko-KR', {
    timeZone: result.timeZone,
    ...(week ? { weekday: 'short' } : {}),
    hour: 'numeric',
    minute: '2-digit'
  })
  const lines = list.slice(0, next ? 1 : 5).map((event) => {
    const when =
      event.start.length === 10
        ? (week ? event.start.slice(5) + ' ' : '') + '종일'
        : format.format(new Date(event.start))
    return when + ' · ' + title(event.title)
  })
  const intro = next
    ? '다음 일정이에요.'
    : (week ? '이번 주' : '오늘') + ' 일정은 ' + list.length + '건이에요.'
  return {
    text: [
      intro,
      ...lines,
      ...(!next && list.length > 5 ? ['나머지 일정은 받은 편지함이나 브리핑에서 확인할 수 있어요.'] : [])
    ].join('\n')
  }
}

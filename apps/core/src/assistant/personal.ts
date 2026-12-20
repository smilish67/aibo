import { embedded } from '../desktop/host.ts'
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
    /(?:캘린더|스케줄|일정|(?:다음\s*|(?:이번\s*주|오늘|내일|다음\s*주|가장\s*가까운|곧\s*있을).{0,12})(?:회의(?!록)|약속)|\b(?:calendar|next (?:event|meeting))\b)/iu.test(
      text
    )
  if (!(drive || calendar) || /\b[A-Z][A-Z0-9]{0,9}-\d+\b|카드|이슈|티켓/iu.test(text)) return
  if (
    /(?:삭제|바꿔|취소해|옮겨|미뤄|등록해|공유해|추가해|수정해|초대해|보내\s*줘|잡아\s*줘)/u.test(text)
  )
    return { text: 'Google 연결은 읽기 전용이에요. 일정이나 문서를 변경하지 않았어요.' }
  if (drive) {
    const result = await readPersonal(ctx, actor, projectId, 'drive')
    if (result.kind === 'error') return { text: missing[result.code] }
    if (result.kind !== 'drive' || !result.items.length)
      return { text: '최근 Google Drive 문서가 없어요.' }
    const files = result.items.slice(0, 5).map((item, i) => i + 1 + '. ' + title(item.name))
    return { text: '최근 Google Drive 문서예요.\n' + files.join('\n') }
  }
  if (/모레|어제|지난\s*주|다다음\s*주|\b(?:yesterday|last week)\b/iu.test(text))
    return { text: '오늘, 내일, 이번 주, 다음 주 일정을 확인할 수 있어요.' }

  const next =
    /다음\s*(?:일정|약속|회의|스케줄)|가장\s*가까운|곧\s*있을|\bnext (?:event|meeting)\b/iu.test(text)
  const requested = requestedPeriod(text)
  const extend = next && !requested
  const at = Date.now()
  const lookup = async (period: keyof typeof periods): Promise<Answer> => {
    const result = await readPersonal(ctx, actor, projectId, { period, at })
    if (result.kind === 'error') return { text: missing[result.code] }
    if (result.kind !== 'agenda') return { text: missing.google_unavailable }
    const { items, timeZone, from, until } = result
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone })
    const today = local.format(at)
    const day = (value: string) => (value.length === 10 ? value : local.format(Date.parse(value)))
    const clock = new Intl.DateTimeFormat('ko-KR', { timeZone, hour: 'numeric', minute: '2-digit' })
    const label = periods[period]
    const week = period === 'week' || period === 'nextWeek'
    const dates = date(from) + (week ? ' ~ ' + date(previous(until)) : '')
    const inbox =
      !embedded() && (period === 'today' || period === 'week')
        ? [{ kind: 'section' as const, section: 'inbox' as const, label: '받은 편지함에서 캘린더 보기' }]
        : undefined

    const offset = Number(text.match(/(\d+)\s*번부터/u)?.[1] ?? 1) - 1
    const detail = /전체|목록|자세히|상세|모두|전부|다\s*보여|번부터/u.test(text)
    function line(event: (typeof items)[number]) {
      const { start, end } = event
      const first = day(start)
      const allDay = start.length === 10
      const last = allDay ? previous(end) : day(end)
      const showDate = week || next || first !== from || first !== last
      let when = showDate ? date(first) + ' ' : ''
      if (allDay) {
        if (last !== first) when += '~ ' + date(last) + ' '
        when += '종일'
      } else {
        when += clock.format(Date.parse(start))
        if (detail || last !== first || (!inbox && items.length <= 2))
          when += ' ~ ' + (last === first ? '' : date(last) + ' ') + clock.format(Date.parse(end))
      }
      return when + ' · ' + title(event.title)
    }
    if (next) {
      // Google orders by start time. A date-only event starts at local midnight.
      const event = items.find(({ start }) =>
        start.length === 10 ? start > today : Date.parse(start) >= at
      )
      if (event) return { text: '다음 일정이에요.\n' + line(event), links: inbox }
      if (extend && period === 'week') return lookup('nextWeek')
      return {
        text:
          (extend ? '다음 주 일요일까지' : label + '(' + dates + ')에') + ' 새로 시작하는 일정이 없어요.'
      }
    }
    if (!items.length) return { text: label + '(' + dates + ')에 등록된 일정이 없어요.' }
    if (offset < 0 || offset >= items.length)
      return {
        text:
          label + ' 일정은 ' + items.length + '건이에요. “' + label + ' 일정 전체”로 다시 확인해 주세요.'
      }
    const shown = items.slice(offset, offset + (detail ? 10 : 2))
    const lines = shown.map((event, i) => (detail ? offset + i + 1 + '. ' : '') + line(event))
    const count = offset + shown.length
    if (count < items.length) {
      const more = detail ? count + 1 + '번부터' : '전체'
      lines.push('“' + label + ' 일정 ' + more + '”로 더 볼 수 있어요.')
    }
    return {
      text: [label + ' 일정은 ' + items.length + '건이에요. ' + dates, ...lines].join('\n'),
      links: inbox
    }
  }
  return lookup(requested ?? (next ? 'week' : 'today'))
}

const periods = { today: '오늘', tomorrow: '내일', week: '이번 주', nextWeek: '다음 주' }
function requestedPeriod(text: string) {
  if (/다음\s*주|\bnext week\b/iu.test(text)) return 'nextWeek'
  if (/내일|\btomorrow\b/iu.test(text)) return 'tomorrow'
  if (/이번\s*주|주간|\bthis week\b/iu.test(text)) return 'week'
  if (/오늘|\btoday\b/iu.test(text)) return 'today'
}
const date = (day: string) =>
  day.slice(5).replace('-', '/') + '(' + '일월화수목금토'[new Date(day).getUTCDay()] + ')'
// Subtract a civil day from the exclusive date, independently of the host time zone.
function previous(day: string) {
  const value = new Date(day)
  value.setUTCDate(value.getUTCDate() - 1)
  return value.toISOString().slice(0, 10)
}

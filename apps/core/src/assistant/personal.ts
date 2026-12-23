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

export async function calendarAction(
  ctx: Context,
  actor: Actor,
  projectId: string,
  options: {
    drive: boolean
    next: boolean
    requested?: keyof typeof periods
    offset: number
    detail: boolean
  },
  describe?: (answer: Answer) => Promise<Answer>
): Promise<Answer> {
  const { drive, requested, next, offset, detail } = options
  const respond = (answer: Answer) => (describe ? describe(answer) : answer)
  if (drive) {
    const result = await readPersonal(ctx, actor, projectId, 'drive')
    if (result.kind === 'error') return { text: missing[result.code] }
    if (result.kind !== 'drive' || !result.items.length)
      return { text: '최근 Google Drive 문서가 없어요.' }
    const files = result.items.slice(0, 5).map((item, i) => i + 1 + '. ' + title(item.name))
    return respond({ text: '최근 Google Drive 문서예요.\n' + files.join('\n') })
  }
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
      if (event) return respond({ text: '다음 일정이에요.\n' + line(event), links: inbox })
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
    return respond({
      text: [label + ' 일정은 ' + items.length + '건이에요. ' + dates, ...lines].join('\n'),
      links: inbox
    })
  }
  return lookup(requested ?? (next ? 'week' : 'today'))
}

const periods = { today: '오늘', tomorrow: '내일', week: '이번 주', nextWeek: '다음 주' }
const date = (day: string) =>
  day.slice(5).replace('-', '/') + '(' + '일월화수목금토'[new Date(day).getUTCDay()] + ')'
// Subtract a civil day from the exclusive date, independently of the host time zone.
function previous(day: string) {
  const value = new Date(day)
  value.setUTCDate(value.getUTCDate() - 1)
  return value.toISOString().slice(0, 10)
}

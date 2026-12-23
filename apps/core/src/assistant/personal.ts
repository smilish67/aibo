import { locale, tr, word } from '@aibo/words'
import { embedded } from '../desktop/host.ts'
import { readPersonal } from '../security/google.ts'
import type { Actor, Context } from '../contract.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'

const missing = {
  google_not_configured: word(
    "Google isn't set up yet. Once Google OAuth is set on the server, you can connect the account in the inbox."
  ),
  google_reauth: word('Connect the Google account again, in the inbox or in the briefing on the phone.'),
  google_unavailable: word("Google can't be reached now. Try again in a moment.")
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
    if (result.kind === 'error') return { text: tr(missing[result.code]) }
    if (result.kind !== 'drive' || !result.items.length)
      return { text: tr('No recent Google Drive documents.') }
    const files = result.items.slice(0, 5).map((item, i) => i + 1 + '. ' + title(item.name))
    return respond({ text: tr('Recent Google Drive documents.\n{files}', { files: files.join('\n') }) })
  }
  const extend = next && !requested
  const at = Date.now()
  const lookup = async (period: keyof typeof periods): Promise<Answer> => {
    const result = await readPersonal(ctx, actor, projectId, { period, at })
    if (result.kind === 'error') return { text: tr(missing[result.code]) }
    if (result.kind !== 'agenda') return { text: tr(missing.google_unavailable) }
    const { items, timeZone, from, until } = result
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone })
    const today = local.format(at)
    const day = (value: string) => (value.length === 10 ? value : local.format(Date.parse(value)))
    const clock = new Intl.DateTimeFormat(locale(), { timeZone, hour: 'numeric', minute: '2-digit' })
    const label = tr(periods[period])
    const week = period === 'week' || period === 'nextWeek'
    const dates = date(from) + (week ? ' ~ ' + date(previous(until)) : '')
    const inbox =
      !embedded() && (period === 'today' || period === 'week')
        ? [
            {
              kind: 'section' as const,
              section: 'inbox' as const,
              label: tr('See the calendar in the inbox')
            }
          ]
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
        when += tr('All day')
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
      if (event)
        return respond({
          text: tr('Next on the calendar.\n{line}', { line: line(event) }),
          links: inbox
        })
      if (extend && period === 'week') return lookup('nextWeek')
      return {
        text: tr('Nothing new starts {note}.', {
          note: extend ? tr('until Sunday next week') : tr('{label} ({dates})', { label, dates })
        })
      }
    }
    if (!items.length)
      return { text: tr('Nothing on the calendar {label} ({dates}).', { label, dates }) }
    if (offset < 0 || offset >= items.length)
      return {
        text: tr('Calendar {label}: {count}. Ask again with “the whole calendar {label}”.', {
          label,
          count: items.length
        })
      }
    const shown = items.slice(offset, offset + (detail ? 10 : 2))
    const lines = shown.map((event, i) => (detail ? offset + i + 1 + '. ' : '') + line(event))
    const count = offset + shown.length
    if (count < items.length) {
      const more = detail ? tr('from number {n}', { n: count + 1 }) : tr('All')
      lines.push(tr('More with “calendar {label} {more}”.', { label, more }))
    }
    return respond({
      text: [
        tr('Calendar {label}: {count}. {dates}', { label, count: items.length, dates }),
        ...lines
      ].join('\n'),
      links: inbox
    })
  }
  return lookup(requested ?? (next ? 'week' : 'today'))
}

const periods = {
  today: word('today'),
  tomorrow: word('tomorrow'),
  week: word('this week'),
  nextWeek: word('next week')
}
const date = (day: string) =>
  tr('{weekday} {date}', {
    weekday: new Date(day).toLocaleDateString(locale(), { timeZone: 'UTC', weekday: 'short' }),
    date: day.slice(5).replace('-', '/')
  })
// Subtract a civil day from the exclusive date, independently of the host time zone.
function previous(day: string) {
  const value = new Date(day)
  value.setUTCDate(value.getUTCDate() - 1)
  return value.toISOString().slice(0, 10)
}

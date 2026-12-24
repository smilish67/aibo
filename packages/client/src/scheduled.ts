import type { AssistantLink } from '@aibo/protocol'
import { locale, tr } from '@aibo/words'

/** Something Aibo does by itself at set times, because the person asked for it. */
export type ScheduledTask = {
  id: string
  name: string
  /** What it noted down for itself. Of a reminder, the words. */
  task: string
  cron: string
  /** Only for one time. */
  once: boolean
  /** There is nothing to do, only to say. */
  remind: boolean
  on: boolean
  /** Empty when no project was open. */
  projectId: string
  /** The documents and views it keeps up to date. */
  made: AssistantLink[]
  /** Also while it is switched off. Nothing once its only time has been. */
  next: string | null
  running: boolean
  /** It has something to tell. */
  news: boolean
  last?: {
    at: string
    text: string
    links?: AssistantLink[]
    quiet?: true
    failed?: true
  }
}

const clock = (hour: number, minute: number) =>
  new Date(2000, 0, 1, hour, minute).toLocaleTimeString(locale(), {
    hour: 'numeric',
    minute: '2-digit'
  })
const first = (text: string) => text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1)
/** A moment as one would say it: today, tomorrow or the day, and the time. */
export const momentOf = (iso: string, now = new Date()) => first(within(iso, now))
function within(iso: string, now = new Date()) {
  const at = new Date(iso)
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const days = Math.round((+midnight(at) - +midnight(now)) / 864e5)
  const day =
    Math.abs(days) < 2
      ? new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(days, 'day')
      : at.toLocaleDateString(locale(), {
          month: 'short',
          day: 'numeric',
          weekday: 'short',
          ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' })
        })
  return day + ' ' + clock(at.getHours(), at.getMinutes())
}

const list = (field: string) => (/^\d+(,\d+)*$/.test(field) ? field.split(',').map(Number) : undefined)
/** 2 to 5 and the like, spelled out. */
function daysOf(field: string) {
  const days = field.split(',').flatMap((part) => {
    const range = /^(\d)-(\d)$/.exec(part)
    if (!range) return /^\d$/.test(part) ? [Number(part)] : [NaN]
    const [from, to] = [Number(range[1]), Number(range[2])]
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
  })
  // Sunday has two numbers.
  const week = [...new Set(days.map((day) => day % 7))].sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7))
  return week.length && !week.some(Number.isNaN) ? week : undefined
}
function dayWords(day: string, month: string, week: string) {
  if (week !== '*') {
    const days = day === '*' && month === '*' ? daysOf(week) : undefined
    if (!days) return
    if (days.length === 7) return tr('Every day')
    const all = days.join('')
    if (all === '12345') return tr('Weekdays')
    if (all === '60') return tr('Weekends')
    const name = (x: number) =>
      new Date(2023, 0, 1 + x).toLocaleDateString(locale(), {
        weekday: days.length === 1 ? 'long' : 'short'
      })
    return tr('Every {day}', { day: days.map(name).join(', ') })
  }
  if (day === '*') return month === '*' ? tr('Every day') : undefined
  const days = list(day)
  if (!days) return
  if (month === '*') return tr('Every month on day {day}', { day: days.join(', ') })
  const months = list(month)
  if (days.length > 1 || months?.length !== 1) return
  const date = new Date(2024, months[0] - 1, days[0])
  return tr('Every year on {day}', {
    day: date.toLocaleDateString(locale(), { month: 'long', day: 'numeric' })
  })
}
function timeWords(minute: string, hour: string) {
  const m = Number(minute)
  if (hour === '*') return tr('every hour')
  const step = /^\*\/(\d+)$/.exec(hour)
  if (step) return tr('every {hours} hours', { hours: step[1] })
  const range = /^(\d+)-(\d+)$/.exec(hour)
  if (range)
    return tr('every hour from {from} to {to}', {
      from: clock(Number(range[1]), m),
      to: clock(Number(range[2]), m)
    })
  const hours = list(hour)
  return hours && hours.length < 5 ? hours.map((h) => clock(h, m)).join(', ') : undefined
}
/** When its turn comes, in words. A rule nobody would say like that goes by its next turn. */
export function whenOf({ cron, once, next, last }: ScheduledTask) {
  const at = next ?? last?.at
  if (once) return at ? momentOf(at) : ''
  const [minute, hour, day, month, week] = cron.split(' ')
  if (day + month + week === '***') {
    const step = /^\*\/(\d+)$/.exec(hour)
    if (hour === '*') return tr('Every hour')
    if (step) return tr('Every {hours} hours', { hours: step[1] })
  }
  const days = dayWords(day, month, week)
  const time = timeWords(minute, hour)
  if (days && time) return tr('{days} {time}', { days, time })
  return next ? tr('Next {when}', { when: within(next) }) : tr('At set times')
}

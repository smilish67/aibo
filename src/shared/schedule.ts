import { Temporal as T } from '@js-temporal/polyfill'
import { z } from 'zod'
export type PlainDay = T.PlainDate
export const repeatLabels = {
  none: '반복 안 함',
  daily: '매일',
  workdays: '평일',
  weekly: '매주',
  monthly: '매월',
  yearly: '매년'
}
export const calendarColors = ['#e36d43', '#328778', '#8d75bd', '#487bc2', '#d1952b', '#c35b88']
export const datePattern = /^\d{4}-\d{2}-\d{2}$/
const isoDate = z
  .string()
  .regex(datePattern)
  .refine((s) => {
    try {
      const d = T.PlainDate.from(s)
      return d.year > 1900 && d.year < 9999
    } catch {
      return false
    }
  })
export const eventDraftSchema = z
  .object({
    taskId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,80}$/)
      .optional(),
    title: z.string().trim().min(1, '일정 이름을 적어 주세요.').max(120),
    notes: z.string().trim().max(8000),
    owner: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    day: isoDate,
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    duration: z
      .number()
      .int()
      .min(1)
      .max(7 * 1440),
    zone: z.string().max(100),
    allDay: z.boolean(),
    repeat: z.enum(['none', 'daily', 'workdays', 'weekly', 'monthly', 'yearly']),
    until: isoDate.optional(),
    reminder: z.number().int().min(-1).max(10080),
    color: z.number().int().min(0).max(5)
  })
  .superRefine((e, ctx) => {
    if (e.until && e.until < e.day)
      ctx.addIssue({ code: 'custom', message: '반복 종료일이 시작일보다 빨라요.' })
    if (e.repeat === 'workdays' && T.PlainDate.from(e.day).dayOfWeek > 5)
      ctx.addIssue({
        code: 'custom',
        message: '평일 반복은 월요일부터 금요일 사이에 시작해 주세요.'
      })
    try {
      T.PlainDateTime.from(e.day + 'T' + e.time).toZonedDateTime(e.zone, {
        disambiguation: 'reject'
      })
    } catch {
      ctx.addIssue({
        code: 'custom',
        message:
          '시간대나 일광 절약 시간 전환을 확인해 주세요. 중복되거나 존재하지 않는 시각이에요.'
      })
    }
  })
export type EventDraft = z.infer<typeof eventDraftSchema>
export type CalendarEvent = EventDraft & {
  id: string
  rev: number
  skipped: string[]
  done: string[]
  created: number
  updated: number
  source?: string
}
export type Occurrence = {
  event: CalendarEvent
  key: string
  day: string
  localDay: string
  start: number
  end: number
  time: string
  endTime: string
  complete: boolean
}
export function wall(ms: number, zone: string) {
  return T.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone)
}
export function dayOf(ms: number, zone: string) {
  return wall(ms, zone).toPlainDate().toString()
}
export function today(zone: string) {
  return dayOf(Date.now(), zone)
}
export function dayTime(day: string, time: string, zone: string) {
  return T.PlainDateTime.from(day + 'T' + time).toZonedDateTime(zone).epochMilliseconds
}
export function clock(ms: number, zone: string) {
  return wall(ms, zone).toPlainTime().toString({ smallestUnit: 'minute' })
}
export function shift(day: string, days: number) {
  return T.PlainDate.from(day).add({ days }).toString()
}
export function monthShift(day: string, months: number) {
  return T.PlainDate.from(day).add({ months }).toString()
}
export function weekStart(day: string, firstDay: 0 | 1 = 0) {
  const d = T.PlainDate.from(day)
  return d.subtract({ days: (d.dayOfWeek - firstDay + 7) % 7 }).toString()
}
export function prettyDay(day: string, year = false) {
  const d = T.PlainDate.from(day)
  return (
    (year ? d.year + '년 ' : '') +
    d.month +
    '월 ' +
    d.day +
    '일 (' +
    '일월화수목금토'[d.dayOfWeek % 7] +
    ')'
  )
}
export function blankEvent(
  owner: string,
  zone: string,
  day = today(zone),
  time?: string
): EventDraft {
  const next = wall(Date.now(), zone)
    .add({ minutes: 30 })
    .round({ smallestUnit: 'minute', roundingIncrement: 30, roundingMode: 'floor' })
  return {
    title: '',
    owner,
    zone,
    day: !time && day === today(zone) ? next.toPlainDate().toString() : day,
    time:
      time ??
      (day === today(zone) ? next.toPlainTime().toString({ smallestUnit: 'minute' }) : '09:00'),
    duration: 60,
    notes: '',
    allDay: false,
    repeat: 'none',
    reminder: 10,
    color: 0
  }
}
export function matches(e: EventDraft, day: string): boolean {
  if (day < e.day || (e.until && day > e.until)) return false
  if (e.repeat === 'none') return e.day === day
  if (e.repeat === 'daily') return true
  if (e.repeat === 'monthly') return e.day.slice(-2) === day.slice(-2)
  if (e.repeat === 'yearly') return e.day.slice(-5) === day.slice(-5)
  const weekday = T.PlainDate.from(day).dayOfWeek
  return e.repeat === 'workdays' ? weekday <= 5 : weekday === T.PlainDate.from(e.day).dayOfWeek
}
export function occurrence(event: CalendarEvent, day: string, zone: string): Occurrence {
  // All-day dates float with the viewer. Timed events follow the wall clock at their origin.
  const start = dayTime(day, event.allDay ? '00:00' : event.time, event.allDay ? zone : event.zone)
  const end = event.allDay ? dayTime(shift(day, 1), '00:00', zone) : start + event.duration * 60000
  return {
    event,
    key: event.id + '@' + day,
    day,
    localDay: dayOf(start, zone),
    start,
    end,
    time: clock(start, zone),
    endTime: clock(end, zone),
    complete: event.done.includes(day)
  }
}
/** Date range is inclusive. A meeting that crosses midnight appears on both dates. */
export function between(
  events: CalendarEvent[],
  first: string,
  last: string,
  zone: string
): Occurrence[] {
  const start = dayTime(first, '00:00', zone),
    end = dayTime(shift(last, 1), '00:00', zone)
  if (end < start || end - start > 403 * 86400000)
    throw new Error('조회 기간은 400일 이내로 선택해 주세요.')
  const result: Occurrence[] = []
  for (const e of events) {
    if (e.day > shift(last, 2)) continue
    const add = (day: string) => {
      if (e.skipped.includes(day)) return
      const o = occurrence(e, day, zone)
      if (o.start < end && o.end > start) result.push(o)
    }
    if (e.repeat === 'none') {
      if (e.day >= shift(first, -9)) add(e.day)
      continue
    }
    const min = dayOf(
      start - (e.allDay ? 25 * 3600000 : e.duration * 60000),
      e.allDay ? zone : e.zone
    )
    const max = dayOf(end - 1, e.allDay ? zone : e.zone)
    for (let d = e.day > min ? e.day : min; d <= max && (!e.until || d <= e.until); d = shift(d, 1))
      if (matches(e, d)) add(d)
  }
  return result.sort((a, b) => a.start - b.start || a.event.created - b.event.created)
}
export function agendaOn(items: Occurrence[], day: string, zone: string) {
  const t = dayTime(day, '00:00', zone)
  return items.filter((o) => o.localDay === day || (o.start < t && o.end > t))
}
export function asEvent(draft: EventDraft): CalendarEvent {
  return { ...draft, id: 'draft', rev: 0, created: 0, updated: 0, skipped: [], done: [] }
}
/** Bound repeated conflict previews. Actual times (including DST) are compared. */
export function conflicts(
  events: CalendarEvent[],
  event: CalendarEvent,
  zone: string
): Occurrence[] {
  const first = shift(event.day, -2),
    last = shift(event.day, event.repeat === 'none' ? 10 : 93)
  const daily = between([event], first, last, zone)
  const others = between(
    events.filter((e) => e.id !== event.id),
    first,
    last,
    zone
  )
  return others.filter(
    (o) =>
      !o.complete &&
      !o.event.allDay &&
      !event.allDay &&
      daily.some((t) => t.start < o.end && t.end > o.start)
  )
}
export function conflictKey(items: Occurrence[]) {
  return items
    .map((i) => i.key + '.' + i.event.rev)
    .sort()
    .join(',')
}
export function formatWhen(o: Occurrence, zone: string) {
  if (o.event.allDay) return '종일'
  const last = dayOf(o.end, zone)
  return o.time + ' – ' + (last !== o.localDay ? prettyDay(last) + ' ' : '') + o.endTime
}
export function exportIcs(events: CalendarEvent[], zone: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Aibo//Desk//KO', 'CALSCALE:GREGORIAN']
  const esc = (s: string) =>
    s
      .replace(/\\/g, '\\\\')
      .replace(/\r\n?|\n/g, '\\n')
      .replace(/[,;]/g, '\\$&')
  const stamp = (t: number) => new Date(t).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
  const dt = (e: CalendarEvent, day: string, end = false) => {
    if (e.allDay) return ';VALUE=DATE:' + (end ? shift(day, 1) : day).replaceAll('-', '')
    const ms = dayTime(day, e.time, e.zone) + (end ? e.duration * 60000 : 0)
    return e.repeat === 'none'
      ? ':' + stamp(ms)
      : ';TZID=' +
          e.zone +
          ':' +
          wall(ms, e.zone)
            .toPlainDateTime()
            .toString({ smallestUnit: 'second' })
            .replace(/[-:]/g, '')
  }
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + e.id + '@aibo.local',
      'DTSTAMP:' + stamp(e.updated),
      'SUMMARY:' + esc(e.title),
      'DESCRIPTION:' + esc(e.notes),
      'DTSTART' + dt(e, e.day),
      'DTEND' + dt(e, e.day, true)
    )
    if (e.repeat !== 'none') {
      lines.push(
        'RRULE:FREQ=' +
          (e.repeat === 'workdays' ? 'WEEKLY;BYDAY=MO,TU,WE,TH,FR' : e.repeat.toUpperCase()) +
          (e.until
            ? ';UNTIL=' +
              (e.allDay
                ? e.until.replaceAll('-', '')
                : stamp(dayTime(e.until, '23:59', e.zone) + 59000))
            : '')
      )
      e.skipped.forEach((d) => lines.push('EXDATE' + dt(e, d)))
    }
    if (e.reminder >= 0)
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'TRIGGER:-PT' + e.reminder + 'M',
        'DESCRIPTION:' + esc(e.title),
        'END:VALARM'
      )
    lines.push('END:VEVENT')
  }
  lines.push('X-WR-TIMEZONE:' + esc(zone), 'END:VCALENDAR', '')
  const encoder = new TextEncoder()
  return lines
    .map((line) => {
      let n = 0,
        s = ''
      for (const c of line) {
        const k = encoder.encode(c).length
        if (n + k > 75) {
          s += '\r\n '
          n = 1
        }
        n += k
        s += c
      }
      return s
    })
    .join('\r\n')
}

import { Temporal as T } from '@js-temporal/polyfill'
import { dayTime, matches, shift, wall, type EventDraft } from '../../shared/schedule'
import { ensure, invalid, one, property, type Component, type Property } from './content'

const timeFormat =
  '날짜와 시각은 유효한 연월일, 시, 분으로 지정해 주세요. 초 단위 일정은 지원하지 않아요.'
const unknownZone = '시간대를 확인하지 못했어요. IANA 시간대 또는 UTC로 내보내 주세요.'
const unsupported = '아이보의 반복 방식으로 그대로 옮길 수 없어요. 개별 일정으로 내보내 주세요.'
const untilError = '반복 종료일 또는 횟수를 적용할 수 없어요.'
const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const aliases = new Map([
  ['Korea Standard Time', 'Asia/Seoul'],
  ['Tokyo Standard Time', 'Asia/Tokyo'],
  ['Pacific Standard Time', 'America/Los_Angeles'],
  ['Eastern Standard Time', 'America/New_York'],
  ['Central Standard Time', 'America/Chicago'],
  ['Mountain Standard Time', 'America/Denver'],
  ['GMT Standard Time', 'Europe/London']
])
function zoneName(value: string) {
  ensure(value.length <= 100 && value.length > 0, unknownZone)
  const zone = aliases.get(value) ?? value
  ensure(/^(?:UTC|GMT|[a-z][a-z\d._+-]*(?:\/[a-z\d._+-]+)+)$/i.test(zone), unknownZone)
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    invalid(unknownZone)
  }
}

interface Moment {
  day: string
  time: string
  allDay: boolean
  zone: string
  start: number
  floating: boolean
}
function moment(p: Property, defaultZone: string, until = false): Moment {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/i.exec(p.value)
  ensure(m && (!m[6] || m[6] === '00' || (until && Number(m[6]) < 60)), timeFormat)
  const allDay = !m[4]
  const kind = p.params.get('VALUE')?.toUpperCase()
  ensure(!kind || kind === (allDay ? 'DATE' : 'DATE-TIME'), timeFormat)
  const tzid = p.params.get('TZID')
  ensure(!tzid || (!allDay && !m[7]), unknownZone)
  const zone = allDay ? 'UTC' : m[7] ? 'UTC' : zoneName(tzid ?? defaultZone)
  const day = m[1] + '-' + m[2] + '-' + m[3]
  const time = (m[4] ?? '00') + ':' + (m[5] ?? '00')
  ensure(Number(m[1]) > 1900 && Number(m[1]) < 9999, timeFormat)
  let local: T.PlainDateTime
  try {
    local = T.PlainDateTime.from(day + 'T' + time + ':' + (m[6] ?? '00'))
  } catch {
    invalid(timeFormat)
  }
  try {
    const start = local.toZonedDateTime(zone, { disambiguation: 'reject' }).epochMilliseconds
    return { day, time, allDay, zone, start, floating: !allDay && !tzid && !m[7] }
  } catch {
    invalid('일광 절약 시간 전환으로 중복되거나 존재하지 않는 시각이에요.')
  }
}

function durationMinutes(raw: string, when: Moment) {
  const m =
    /^P(?:(\d{1,2})W|(?:(\d{1,2})D)?(?:T(?:(\d{1,3})H)?(?:(\d{1,5})M)?(?:(\d{1,6})S)?)?)$/i.exec(
      raw
    )
  ensure(
    m && !/T$/i.test(raw) && Number(m[5] ?? 0) % 60 === 0,
    '일정 길이를 분 단위로 계산할 수 없어요.'
  )
  const days = Number(m[1] ?? 0) * 7 + Number(m[2] ?? 0)
  if (when.allDay) ensure(!m[3] && !m[4] && !m[5], '종일 일정은 날짜 단위로 지정해 주세요.')
  const dayMinutes = days
    ? (wall(when.start, when.zone).add({ days }).epochMilliseconds - when.start) / 60000
    : 0
  return dayMinutes + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) + Number(m[5] ?? 0) / 60
}

function endForCount(repeat: EventDraft['repeat'], day: string, count: number) {
  const n = count - 1
  if (repeat === 'weekly') return shift(day, 7 * n)
  if (repeat === 'daily') return shift(day, n)
  if (repeat === 'workdays')
    return shift(day, n + 2 * Math.floor((T.PlainDate.from(day).dayOfWeek - 1 + n) / 5))
  // Recurrences on the 29th–31st skip months without that day instead of drifting.
  const [year, month, d] = day.split('-').map(Number)
  let seen = 1,
    last = day
  for (let i = 1; seen < count; i++) {
    const date = new Date(
      Date.UTC(year + (repeat === 'yearly' ? i : 0), month - 1 + (repeat === 'monthly' ? i : 0), d)
    )
    ensure(date.getUTCFullYear() < 9999, untilError)
    if (date.getUTCDate() === d) {
      last = date.toISOString().slice(0, 10)
      seen++
    }
  }
  return last
}

function recurrence(raw: string, start: Moment) {
  const options = new Map<string, string>()
  ensure(raw.length < 512, unsupported)
  for (const part of raw.toUpperCase().split(';')) {
    const fields = /^([A-Z]+)=([A-Z\d,]+)$/.exec(part)
    ensure(
      fields &&
        !options.has(fields[1]) &&
        ['FREQ', 'BYDAY', 'INTERVAL', 'BYMONTH', 'BYMONTHDAY', 'UNTIL', 'COUNT', 'WKST'].includes(
          fields[1]
        ),
      unsupported
    )
    options.set(fields[1], fields[2])
  }
  ensure(
    (options.get('INTERVAL') ?? '1') === '1' && days.includes(options.get('WKST') ?? 'MO'),
    unsupported
  )
  const freq = options.get('FREQ')?.toLowerCase()
  ensure(
    freq === 'daily' || freq === 'weekly' || freq === 'monthly' || freq === 'yearly',
    unsupported
  )
  const date = T.PlainDate.from(start.day)
  if (options.has('BYMONTH'))
    ensure(freq === 'yearly' && Number(options.get('BYMONTH')) === date.month, unsupported)
  if (options.has('BYMONTHDAY'))
    ensure(
      (freq === 'monthly' || (freq === 'yearly' && options.has('BYMONTH'))) &&
        Number(options.get('BYMONTHDAY')) === date.day,
      unsupported
    )
  let repeat: EventDraft['repeat'] = freq
  const byDay = options.get('BYDAY')
  if (byDay) {
    ensure(freq === 'daily' || freq === 'weekly', unsupported)
    if (byDay.split(',').sort().join(',') === 'FR,MO,TH,TU,WE') {
      ensure(date.dayOfWeek <= 5, unsupported)
      repeat = 'workdays'
    } else if (byDay.split(',').sort().join(',') === 'FR,MO,SA,SU,TH,TU,WE') repeat = 'daily'
    else if (byDay === days[date.dayOfWeek - 1]) repeat = 'weekly'
    else invalid(unsupported)
  }
  const count = options.get('COUNT'),
    until = options.get('UNTIL')
  ensure(!count || !until, untilError)
  if (count) {
    ensure(/^\d+$/.test(count) && Number(count) > 0 && Number(count) <= 10000, untilError)
    return { repeat, until: endForCount(repeat, start.day, Number(count)) }
  }
  if (!until) return { repeat }
  const last = moment({ params: new Map(), value: until }, start.zone, true)
  ensure(last.allDay === start.allDay && last.start >= start.start, untilError)
  if (start.allDay) return { repeat, until: last.day }
  const local = wall(last.start, start.zone)
  const day = local.toPlainDate().toString()
  return {
    repeat,
    until:
      local.toPlainTime().toString({ smallestUnit: 'minute' }) < start.time ? shift(day, -1) : day
  }
}

export function schedule(
  c: Component,
  defaultZone: string,
  zone: string,
  notes: string[],
  draft: EventDraft
) {
  const dt = one(c, 'DTSTART')
  ensure(dt, '시작 날짜가 없어요.')
  const first = moment(dt, defaultZone)
  const { day, time, start, allDay } = first
  if (first.floating) notes.push('원본에 시간대가 없어 ' + first.zone + ' 기준으로 해석했어요.')
  else if (dt.params.has('TZID') && aliases.has(dt.params.get('TZID')!))
    notes.push('Windows 시간대를 ' + first.zone + ' 기준으로 변환했어요.')
  const end = one(c, 'DTEND'),
    duration = one(c, 'DURATION')
  ensure(!(end && duration), '끝 시각과 일정 길이가 동시에 있어요.')
  let minutes = 1440
  if (end) {
    const last = moment(end, defaultZone)
    ensure(
      last.allDay === allDay && last.floating === first.floating,
      '시작과 끝의 날짜 형식을 맞춰 주세요.'
    )
    minutes = (last.start - start) / 60000
  } else if (duration) minutes = durationMinutes(duration.value, first)
  else if (!allDay) invalid('끝 시각이나 일정 길이가 없는 시간 일정은 가져올 수 없어요.')
  ensure(!allDay || minutes === 1440, '하루짜리 종일 일정만 지원해요. 날짜별로 나누어 주세요.')
  ensure(
    Number.isInteger(minutes) && minutes > 0 && minutes <= 7 * 1440,
    '일정 길이는 1분부터 7일까지 지원해요.'
  )
  Object.assign(draft, { day, time, duration: minutes, zone: allDay ? zone : first.zone, allDay })
  const rule = one(c, 'RRULE')
  ensure(!c.fields.has('RDATE') && !c.fields.has('EXRULE'), unsupported)
  if (rule) Object.assign(draft, recurrence(rule.value, first))
  if (rule && !allDay && duration && /[DW]/i.test(duration.value) && first.zone !== 'UTC') {
    invalid(
      '반복 일정의 날짜 단위 길이는 시간대 전환에 따라 달라져요. 시간을 분 단위로 지정해 주세요.'
    )
  }
  const skipped = new Set<string>()
  const exceptionError = '제외 날짜가 반복 시각이나 범위와 맞지 않아요.'
  for (const raw of c.fields.get('EXDATE') ?? []) {
    const p = property(raw)
    ensure(rule, exceptionError)
    for (const value of p.value.split(',')) {
      ensure(skipped.size < 500, '제외 날짜는 최대 500개까지 지원해요.')
      const omit = moment({ ...p, value }, first.zone)
      ensure(omit.allDay === allDay, exceptionError)
      const local = wall(omit.start, first.zone)
      const skip = local.toPlainDate().toString()
      ensure(
        local.toPlainTime().toString({ smallestUnit: 'minute' }) === time &&
          matches(draft, skip) &&
          !skipped.has(skip),
        exceptionError
      )
      skipped.add(skip)
    }
  }
  let firstDay = day
  while (skipped.has(firstDay)) {
    firstDay = endForCount(draft.repeat, firstDay, 2)
    ensure(
      firstDay.length === 10 && (!draft.until || firstDay <= draft.until),
      '모든 반복 날짜가 제외됐어요.'
    )
  }
  if (firstDay !== day) notes.push('시작일 ' + day + '이 제외되어 첫 실제 회차부터 표시해요.')
  return {
    firstDay,
    start: firstDay === day ? start : dayTime(firstDay, time, draft.zone),
    skipped: [...skipped].sort()
  }
}

import { Temporal as T } from '@js-temporal/polyfill'
import {
  between,
  clock,
  dayOf,
  occurrence,
  shift,
  type CalendarEvent,
  type EventDraft,
  type Occurrence
} from '../../shared/schedule'
import type { SekaiRow } from '../../shared/sekai'
import { normalizeTask, type TaskBoard } from '../../shared/tasks'
import type { Ticket } from './tickets'

export const originZone = 'Asia/Seoul'
export function destination(board: TaskBoard, state: Ticket['state']) {
  const columns = board.columns
  if (state === 'done') return columns[columns.length - 1]
  const open = columns.slice(0, -1)
  if (state === 'doing')
    return open.find((c) => /진행|작업 중|doing|progress/i.test(c.name)) ?? open[1] ?? open[0]
  if (state === 'paused')
    return open.find((c) => /보류|대기|중단|paused?|hold/i.test(c.name)) ?? open[0]
  return open[0]
}
const stamp = (day: string, time: string) =>
  T.PlainDateTime.from(day + 'T' + time).toZonedDateTime(originZone, { disambiguation: 'reject' })
    .epochMilliseconds

/** Index one-off events once and expand repeating events only for represented dates. */
export class Schedule {
  private repeats: CalendarEvent[] = []
  private timed: Occurrence[] = []
  private recurring = new Map<string, Occurrence[]>()
  private exact = new Set<string>()
  private ends: number[] = []
  constructor(
    events: CalendarEvent[],
    readonly zone: string,
    readonly canSchedule: boolean
  ) {
    for (const e of events) {
      if (e.repeat !== 'none') {
        this.repeats.push(e)
        continue
      }
      if (e.skipped.includes(e.day)) continue
      if (e.allDay) {
        this.exact.add(e.day + ':' + normalizeTask(e.title))
        continue
      }
      const item = occurrence(e, e.day, zone)
      this.exact.add(item.start + ':' + normalizeTask(e.title))
      if (!item.complete) this.timed.push(item)
    }
    this.timed.sort((a, b) => a.start - b.start)
    for (const e of this.timed) this.ends.push(Math.max(this.ends.at(-1) ?? -Infinity, e.end))
  }
  private blocked(t: Ticket, start: number, end: number) {
    if (!this.canSchedule) return '캐릭터의 일정 도구가 꺼져 있어요.'
    if (t.title.length > 120) return '제목이 길어 일정은 추가할 수 없어요.'
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end)
      return '서울 시각을 확인할 수 없어요.'
    const key = normalizeTask(t.title)
    if (this.exact.has((t.start ? start : t.day) + ':' + key))
      return '같은 이름과 시각의 일정이 있어요.'
    if (t.start) {
      let low = 0,
        high = this.timed.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (this.timed[mid].start < end) low = mid + 1
        else high = mid
      }
      if (low && this.ends[low - 1] > start) return '기존 일정과 겹쳐요.'
    }
    if (this.repeats.length) {
      const day = dayOf(start, this.zone)
      let entries = this.recurring.get(day)
      if (!entries) {
        entries = between(this.repeats, day, shift(day, 2), this.zone)
        this.recurring.set(day, entries)
      }
      if (
        entries.some(
          (o) =>
            (!o.complete && !o.event.allDay && !!t.start && o.start < end && o.end > start) ||
            (o.start === start &&
              o.event.allDay === !t.start &&
              normalizeTask(o.event.title) === key)
        )
      )
        return '반복 일정과 겹쳐요.'
    }
    return undefined
  }
  slot(t: Ticket): SekaiRow['slot'] {
    if (!t.day) return undefined
    if (!t.start) {
      const begin = T.PlainDate.from(t.day).toZonedDateTime(this.zone)
      const start = begin.epochMilliseconds,
        end = begin.add({ days: 1 }).epochMilliseconds
      const label = t.day + ' 종일'
      return {
        original: label,
        local: label,
        start,
        end,
        allDay: true,
        blocked: this.blocked(t, start, end)
      }
    }
    const original = t.day + ' ' + t.start + '–' + t.end
    let start: number, end: number
    try {
      start = stamp(t.day, t.start)
      end = stamp(t.day, t.end)
    } catch {
      return {
        original,
        local: '변환 불가',
        start: 0,
        end: 0,
        allDay: false,
        blocked: '서울의 중복되거나 존재하지 않는 시각이에요.'
      }
    }
    const day = dayOf(start, this.zone),
      last = dayOf(end, this.zone)
    const local =
      day +
      ' ' +
      clock(start, this.zone) +
      '–' +
      (last === day ? '' : last + ' ') +
      clock(end, this.zone)
    return { original, local, start, end, allDay: false, blocked: this.blocked(t, start, end) }
  }
}

export function toEvent(
  ticket: Ticket,
  slot: NonNullable<SekaiRow['slot']>,
  owner: string,
  taskId: string
): EventDraft {
  return {
    title: ticket.title,
    owner,
    taskId,
    notes: '',
    day: ticket.day,
    time: ticket.start || '00:00',
    allDay: slot.allDay,
    duration: slot.allDay ? 1440 : (slot.end - slot.start) / 60000,
    zone: originZone,
    repeat: 'none',
    reminder: -1,
    color: 1
  }
}

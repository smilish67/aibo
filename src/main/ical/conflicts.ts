import { setImmediate } from 'node:timers/promises'
import { dayOf, dayTime, matches, type CalendarEvent } from '../../shared/schedule'
import { calendarConflictDays } from '../../shared/ical'
import { ensure } from './content'
import type { Candidate } from './parse'

const dayMs = 86400000
const numberOf = (day: string) => Date.parse(day) / dayMs
const asDay = (n: number) => new Date(n * dayMs).toISOString().slice(0, 10)
const busy = '겹치는 시간을 한 번에 모두 확인하기 어려워요. 가져올 기간을 줄여 주세요.'
type Range = [number, number]
type Target = { item: Candidate; existing: Set<string>; related: Set<string>; windows: Range[] }
type Interval = { id: string; start: number; end: number; target?: Target; primary: boolean }

// Date numbers enumerate local calendar dates, not 24 h instants. Epoch conversion always
// uses the same zone and DST policy as the planner. An overlap is tested only in real time.
function merged(ranges: Range[]): Range[] {
  const joined: Range[] = []
  for (const [first, last] of ranges.sort((a, b) => a[0] - b[0])) {
    const tail = joined.at(-1)
    if (tail && tail[1] + 1 >= first) tail[1] = Math.max(tail[1], last)
    else joined.push([first, last])
  }
  return joined
}

export async function overlaps(
  items: Candidate[],
  stored: CalendarEvent[],
  zone: string,
  signal: AbortSignal
) {
  const recent = numberOf(dayOf(Date.now(), zone))
  const ranges: Range[] = []
  const targets = new Map<string, Target>()
  for (const item of items) {
    const { event } = item
    if (event.allDay) continue
    const day = numberOf(event.day)
    const last = event.until ? numberOf(event.until) : Infinity
    const windows: Range[] = [
      [day, event.repeat === 'none' ? day : Math.min(last, day + calendarConflictDays)]
    ]
    if (event.repeat !== 'none' && day < recent && last >= recent)
      windows.push([recent, Math.min(recent + calendarConflictDays, last)])
    targets.set(event.id, { item, existing: new Set(), related: new Set(), windows })
    // A counterpart can last seven days and start across the international date line.
    for (const [first, last] of windows)
      ranges.push([first - 10, last + Math.ceil(event.duration / 1440) + 3])
  }
  if (!targets.size) return
  const windows = merged(ranges)
  const intervals: Interval[] = []
  let checks = 0
  for (const e of [...items.map((c) => c.event), ...stored]) {
    if (e.allDay) continue
    const target = targets.get(e.id)
    const from = numberOf(e.day)
    const end = e.repeat === 'none' ? from : e.until ? numberOf(e.until) : Infinity
    const exceptions = new Set([...e.skipped, ...e.done])
    for (const [first, last] of windows) {
      if (last < from) continue
      if (first > end) break
      const final = Math.min(last, end)
      for (let n = Math.max(first, from); n <= final; n++) {
        ensure(++checks <= 100000 && intervals.length < 32000, busy)
        if (checks % 160 === 0) {
          await setImmediate()
          signal.throwIfAborted()
        }
        const day = asDay(n)
        if (exceptions.has(day) || !matches(e, day)) continue
        const start = dayTime(day, e.time, e.zone)
        const primary = target?.windows.some(([a, b]) => n >= a && n <= b) ?? false
        intervals.push({ id: e.id, start, end: start + e.duration * 60000, target, primary })
      }
    }
  }
  intervals.sort((a, b) => a.start - b.start)
  let comparisons = 0
  for (let i = 0; i < intervals.length; i++) {
    const a = intervals[i]
    for (let j = i + 1; j < intervals.length && intervals[j].start < a.end; j++) {
      ensure(++comparisons <= 1_000_000, busy)
      const b = intervals[j]
      if (a.id === b.id || (!a.primary && !b.primary)) continue
      if (a.target && b.target) {
        a.target.related.add(b.id)
        b.target.related.add(a.id)
      } else {
        const target = a.target ?? b.target!
        target.existing.add(a.target ? b.id : a.id)
        target.item.row.firstOverlap ??= b.start
      }
    }
  }
  for (const target of targets.values()) {
    target.item.row.existing = target.existing.size
    target.item.row.related = [...target.related]
  }
}

import { Temporal } from '@js-temporal/polyfill'
import type { Plan } from './guide'
import type { TaskBrief } from './tasks'
import {
  between,
  blankEvent,
  clock,
  dayOf,
  dayTime,
  eventDraftSchema,
  shift,
  type CalendarEvent,
  type EventDraft
} from './schedule'

type Request = {
  events: CalendarEvent[]
  zone: string
  now: number
  owner: string
  plan: Plan
  task?: TaskBrief
  title?: string
  day?: string
  duration?: number
}
const hour = (h: number) => String(h).padStart(2, '0') + ':00'
export function taskBlock(
  owner: string,
  zone: string,
  day: string,
  time: string,
  minutes: number,
  task: TaskBrief
): EventDraft {
  return {
    ...blankEvent(owner, zone, day, time),
    title: Array.from(task.title).slice(0, 120).join(''),
    duration: minutes,
    taskId: task.id,
    notes: task.due ? '할 일 마감일 ' + task.due : '',
    color: 1
  }
}
export function proposedTime({
  events,
  zone,
  now,
  owner,
  plan,
  task,
  title,
  day,
  duration
}: Request) {
  const minutes = duration ?? plan.minutes
  if (minutes < 1 || minutes > 1440) return
  const today = dayOf(now, zone)
  if (day && day < today) return
  // An overdue ticket still needs a slot. For a future deadline do not propose a later date.
  const first = day || today
  const edge = day || shift(today, 13)
  const last = task?.due && task.due >= today && task.due < edge ? task.due : edge
  if (first > last) return
  const busy = between(events, shift(first, -1), shift(last, 1), zone)
  const pad = plan.buffer * 60000
  const period = minutes * 60000
  for (let date = first; date <= last; date = shift(date, 1)) {
    if (!day && !plan.weekdays.includes(Temporal.PlainDate.from(date).dayOfWeek)) continue
    const start = dayTime(date, hour(plan.start), zone)
    const end =
      plan.end === 24 ? dayTime(shift(date, 1), '00:00', zone) : dayTime(date, hour(plan.end), zone)
    const round = (ms: number) => start + Math.ceil((ms - start) / 900000) * 900000
    let t = round(Math.max(now, start))
    for (const o of busy) {
      if (o.end + pad <= t) continue
      const buffer = o.event.allDay ? 0 : pad
      if (o.start - buffer >= t + period) break
      if (o.end + buffer > t) t = round(o.end + buffer)
      if (t + period > end) break
    }
    if (t + period > end) continue
    const draft = task
      ? taskBlock(owner, zone, date, clock(t, zone), minutes, task)
      : {
          ...blankEvent(owner, zone, date, clock(t, zone)),
          duration: minutes,
          title: title || '내 작업 시간',
          color: 1
        }
    // Skip ambiguous wall times when clocks change.
    const parsed = eventDraftSchema.safeParse(draft)
    if (parsed.success && dayTime(date, parsed.data.time, zone) === t) return parsed.data
  }
}

export function unscheduled(
  tasks: TaskBrief[],
  events: CalendarEvent[],
  zone: string,
  now: number
) {
  const today = dayOf(now, zone)
  const planned = new Set(
    between(
      events.filter((e) => !!e.taskId),
      today,
      shift(today, 30),
      zone
    )
      .filter((o) => !o.complete && o.end > now)
      .map((o) => o.event.taskId)
  )
  return tasks.filter((t) => !t.done && !planned.has(t.id))
}

export type BlockPreview = {
  token: string
  drafts: EventDraft[]
  skipped: { id: string; title: string; reason: string }[]
}
export type SlotRequest = { owner: string; ids: string[]; first: string; minutes: number }

export function placeWeek(
  request: SlotRequest,
  all: TaskBrief[],
  events: CalendarEvent[],
  zone: string,
  plan: Plan,
  now: number
) {
  const drafts: EventDraft[] = [],
    skipped: BlockPreview['skipped'] = []
  const open = new Map(all.filter((t) => !t.done).map((t) => [t.id, t]))
  const pool = new Set(unscheduled(all, events, zone, now).map((t) => t.id))
  const calendar = events.slice()
  const today = dayOf(now, zone)
  const days = Array.from({ length: 7 }, (_, i) => shift(request.first, i)).filter(
    (d) => d >= today && plan.weekdays.includes(Temporal.PlainDate.from(d).dayOfWeek)
  )
  for (const id of request.ids) {
    const task = open.get(id)
    if (!task) throw Error('선택한 할 일이 바뀌었어요. 다시 선택해 주세요.')
    if (!pool.has(id)) {
      skipped.push({ id, title: task.title, reason: '이미 잡아 둔 시간이 있어요.' })
      continue
    }
    if (task.due && task.due < today) {
      skipped.push({ id, title: task.title, reason: '마감이 지났어요. 새 기한을 확인해 주세요.' })
      continue
    }
    let draft: EventDraft | undefined
    for (const day of days) {
      if (task.due && task.due < day) break
      draft = proposedTime({
        events: calendar,
        zone,
        plan,
        now,
        day,
        task,
        owner: request.owner,
        duration: request.minutes
      })
      if (draft) break
    }
    if (!draft) {
      skipped.push({ id, title: task.title, reason: '선택한 주에 마감 전 빈 시간이 없어요.' })
      continue
    }
    drafts.push(draft)
    calendar.push({
      ...draft,
      id: 'preview-' + id,
      rev: 1,
      created: now,
      updated: now,
      skipped: [],
      done: []
    })
    pool.delete(id)
  }
  return { drafts, skipped }
}

export type ScheduleBox = {
  row: import('./schedule').Occurrence
  from: number
  to: number
  lane: number
  lanes: number
}
export function arrange(items: import('./schedule').Occurrence[], day: string, zone: string) {
  const start = dayTime(day, '00:00', zone)
  const end = dayTime(shift(day, 1), '00:00', zone)
  const minute = (ms: number) => {
    const [h, m] = clock(ms, zone).split(':').map(Number)
    return h * 60 + m
  }
  const result: ScheduleBox[] = []
  let cluster: ScheduleBox[] = []
  const lanes: number[] = []
  function settle() {
    for (const b of cluster) b.lanes = lanes.length
    result.push(...cluster)
    cluster = []
    lanes.length = 0
  }
  for (const row of items
    .filter((o) => o.start < end && o.end > start && !o.event.allDay)
    .sort((a, b) => a.start - b.start || b.end - a.end)) {
    const from = row.start <= start ? 0 : minute(row.start)
    const to = Math.min(1440, Math.max(from + 1, row.end >= end ? 1440 : minute(row.end)))
    if (lanes.every((finish) => finish <= from)) settle()
    let lane = lanes.findIndex((finish) => finish <= from)
    if (lane < 0) lane = lanes.length
    lanes[lane] = Math.max(to, from + 23)
    cluster.push({ row, from, to, lane, lanes: 1 })
  }
  settle()
  return result
}

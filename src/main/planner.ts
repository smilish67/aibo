import { z } from 'zod'
import { idSchema, type Alert, type AppEvent, type Focus } from '../shared/domain'
import { preferences } from '../shared/guide'
import {
  clock,
  occurrence,
  between,
  conflicts,
  conflictKey,
  dayOf,
  dayTime,
  eventDraftSchema,
  matches,
  prettyDay,
  shift,
  type CalendarEvent
} from '../shared/schedule'
import { Store, id } from './store'

const saveRequest = z.object({
  draft: eventDraftSchema,
  id: idSchema.optional(),
  rev: z.number().int().optional(),
  conflicts: z.string().max(100000).optional(),
  single: z.string().optional()
})
const target = z.object({
  id: idSchema,
  rev: z.number().int(),
  day: z.string().regex(/^\d{4}-\d\d-\d\d$/)
})
const focusSchema = z.object({
  owner: idSchema,
  title: z.string().max(120).trim(),
  minutes: z.number().int().min(1).max(240)
})
export class Planner {
  call = false
  private previous = 0
  private deferred = new Set<string>()
  private cached?: { key: string; list: ReturnType<typeof between> }
  private checkedMinute = ''
  constructor(
    readonly store: Store,
    readonly emit: (e: AppEvent) => void,
    private deadlines?: (day: string) => { today: number; late: number }
  ) {
    for (const alert of store.list('alerts', undefined, 500))
      if (alert.held && !alert.seen) this.deferred.add(alert.id)
  }
  invalidate() {
    this.cached = undefined
  }
  save(payload: unknown, source?: string) {
    const req = saveRequest.parse(payload)
    const e = req.id ? this.store.require('events', req.id) : undefined
    if (e && e.rev !== req.rev) throw new Error('일정이 변경됐어요. 새로 열어 다시 확인해 주세요.')
    this.store.profile(req.draft.owner)
    if (
      req.single &&
      (!e || e.repeat === 'none' || !matches(e, req.single) || e.skipped.includes(req.single))
    )
      throw new Error('변경할 일정을 다시 확인해 주세요.')
    const events = this.store.list('events')
    const old = req.single ? undefined : e
    const unchanged = old && old.day === req.draft.day && old.repeat === req.draft.repeat
    const now = Date.now()
    const draft: CalendarEvent = {
      ...req.draft,
      id: old?.id ?? id(),
      rev: (old?.rev ?? 0) + 1,
      created: old?.created ?? now,
      updated: now,
      source: source ?? old?.source,
      skipped: unchanged ? old.skipped : [],
      done: unchanged ? old.done : []
    }
    if (req.single) draft.repeat = 'none'
    let split: CalendarEvent | undefined
    if (e && req.single) {
      split = { ...e, rev: e.rev + 1, updated: now, skipped: [...e.skipped, req.single] }
      events[events.findIndex((x) => x.id === e.id)] = split
    }
    const warning = conflicts(events, draft, this.store.settings.timezone)
    if (warning.length && req.conflicts !== conflictKey(warning))
      return { conflicts: warning, event: null }
    this.store.tx(() => {
      if (split) this.store.put('events', split)
      this.store.put('events', draft)
    })
    this.cached = undefined
    return { conflicts: [], event: draft }
  }
  change(op: string, payload: unknown) {
    const req = target.extend({ single: z.boolean().optional() }).parse(payload)
    const e = this.store.require('events', req.id)
    if (e.rev !== req.rev || !matches(e, req.day) || e.skipped.includes(req.day))
      throw new Error('일정이 바뀌었어요. 다시 열어 확인해 주세요.')
    this.cached = undefined
    if (op === 'calendar:delete' && (!req.single || e.repeat === 'none')) {
      this.store.remove('events', e.id)
      return
    }
    const item = { ...e, rev: e.rev + 1, updated: Date.now() }
    if (op === 'calendar:toggle')
      item.done = e.done.includes(req.day)
        ? e.done.filter((d) => d !== req.day)
        : [...e.done, req.day]
    else item.skipped = [...e.skipped, req.day]
    this.store.put('events', item)
  }
  start(payload: unknown, now = Date.now()) {
    if (this.store.timer) throw new Error('이미 진행 중인 집중 시간이 있어요.')
    const req = focusSchema.parse(payload)
    this.store.profile(req.owner)
    const focus: Focus = {
      ...req,
      id: id(),
      title: req.title || '집중 시간',
      started: now,
      until: now + req.minutes * 60000
    }
    this.store.tx(() => {
      this.store.put('focus', focus)
      this.store.set('timer', focus.id)
    })
    this.emit({ kind: 'gesture', owner: req.owner, mood: 'focus', text: '같이 집중해요.' })
    return focus
  }
  finish(now = Date.now()) {
    const f = this.store.timer
    if (!f) return
    this.store.tx(() => {
      this.store.put('focus', { ...f, finished: now })
      this.store.set('timer', '')
    })
    this.send(
      {
        key: 'timer:' + f.id,
        title: '집중 시간 끝',
        owner: f.owner,
        body: f.title + ' · ' + f.minutes + '분을 함께했어요.',
        target: { view: 'focus' }
      },
      now
    )
    this.emit({
      kind: 'gesture',
      owner: f.owner,
      mood: 'celebrate',
      text: '잘했어요! 잠깐 쉬어 가요.'
    })
  }
  focusAction(op: string, payload: unknown, now = Date.now()) {
    if (op === 'focus:start') return this.start(payload, now)
    const f = this.store.timer
    if (!f || f.id !== z.object({ id: idSchema }).parse(payload).id)
      throw new Error('이미 종료한 집중 시간이에요.')
    if (op === 'focus:stop') {
      this.store.tx(() => {
        this.store.remove('focus', f.id)
        this.store.set('timer', '')
      })
    } else if (op === 'focus:pause' && f.remaining === undefined) {
      if (f.until <= now) return this.finish(now)
      this.store.put('focus', { ...f, remaining: f.until - now })
    } else if (op === 'focus:resume' && f.remaining !== undefined) {
      this.store.put('focus', { ...f, until: now + f.remaining, remaining: undefined })
    } else throw new Error('집중 타이머가 이미 변경됐어요.')
  }
  /** Store the badge even in quiet mode. Only the interruption is deferred. */
  send(input: Omit<Alert, 'id' | 'at' | 'seen'>, now = Date.now()) {
    const a = { ...input, id: id(), at: now, seen: false, held: this.quiet(now) }
    if (
      !this.store.tx(() => {
        if (!this.store.claim('alert:' + input.key, a.id)) return false
        this.store.put('alerts', a)
        return true
      })
    )
      return
    this.store.afterCommit(() => this.deliver(a))
  }
  private quiet(now: number) {
    const f = this.store.timer
    if (this.call) return true
    const {
      timezone,
      remindersInFocus,
      workspace: { interruptions: rules }
    } = this.store.settings
    if (f && f.remaining === undefined && !remindersInFocus) return true
    if (!rules.calm) return false
    const time = clock(now, timezone)
    return rules.from < rules.until
      ? time >= rules.from && time < rules.until
      : time >= rules.from || time < rules.until
  }
  private checkDeadlines(day: string, now: number) {
    const {
      timezone,
      workspace: { interruptions }
    } = this.store.settings
    if (!this.deadlines || !interruptions.deadlines) return
    const time = clock(now, timezone)
    if (time < interruptions.at || this.quiet(now)) return
    const id = 'deadlines:' + day
    const p = this.store.profile(this.store.active)
    if (!p.tools.includes('tasks')) return
    const check = [day, time, timezone, p.id, p.rev].join('|')
    if (this.checkedMinute === check) return
    this.checkedMinute = check
    if (this.store.claimed('alert:' + id)) return
    const { today, late } = this.deadlines(day)
    if (today + late === 0) return
    this.send(
      {
        owner: p.id,
        key: id,
        title: '마감이 있는 할 일을 같이 볼까요?',
        body: [
          today ? '오늘 마감 ' + today + '개' : '',
          late ? '기한이 지난 일 ' + late + '개' : ''
        ]
          .filter(Boolean)
          .join(' · '),
        target: preferences(p).parts.includes('tasks') ? { view: 'today' } : { view: 'tasks' }
      },
      now
    )
  }
  private stillApplies(a: Alert, now: number) {
    if (a.target.view === 'calendar' && a.key.startsWith('event:')) {
      const [key, day, when] = a.key.slice(6).split('@')
      const event = this.store.find('events', key)
      if (!event || event.reminder < 0 || !matches(event, day) || event.skipped.includes(day))
        return false
      const zone = this.store.settings.timezone
      const current = occurrence(event, day, zone)
      return (
        !current.complete &&
        current.end > now &&
        event.title === a.title &&
        (event.allDay ? dayTime(day, '09:00', zone) : current.start) - event.reminder * 60000 ===
          Number(when)
      )
    }
    if (a.target.view === 'team') {
      const j = this.store.find('jobs', a.target.jobId)
      if (!j) return false
      if (a.key.startsWith('due:')) return j.state !== 'done' && j.state !== 'cancelled'
      if (a.key.startsWith('job:')) return a.key === 'job:' + j.id + ':' + j.run + ':' + j.state
    }
    return true
  }
  private deliver(a: Alert) {
    if (a.held) this.deferred.add(a.id)
    else this.emit({ kind: 'alert', alert: a })
    this.emit({ kind: 'refresh' })
  }
  alerts(op: string, payload: unknown, now = Date.now()) {
    if (op === 'alert:clear') {
      this.store.tx(() =>
        this.store.list('alerts').forEach((a) => {
          if (!a.seen && a.at <= now) this.store.put('alerts', { ...a, seen: true })
        })
      )
      return
    }
    const req = z
      .object({ id: idSchema, minutes: z.number().int().min(1).max(1440).optional() })
      .parse(payload)
    const a = this.store.require('alerts', req.id)
    this.deferred.delete(a.id)
    if (op === 'alert:seen') this.store.put('alerts', { ...a, seen: true })
    else if (op === 'alert:snooze') {
      this.store.put('alerts', {
        ...a,
        seen: false,
        held: false,
        snoozed: true,
        at: now + (req.minutes ?? 10) * 60000
      })
    } else throw new Error('알 수 없는 알림 기능이에요.')
  }
  tick(now = Date.now()) {
    const last = this.previous || this.store.get('lastTick') || now - 1000
    const focus = this.store.timer
    if (focus && focus.remaining === undefined && focus.until <= now) this.finish(now)
    if (this.deferred.size && !this.quiet(now)) {
      const waiting = [...this.deferred]
        .map((i) => this.store.find('alerts', i))
        .filter((a): a is Alert => !!a && !a.seen && a.held === true && a.at <= now)
      const queued: Alert[] = []
      this.store.tx(() => {
        for (const a of waiting) {
          const current = this.store.put('alerts', {
            ...a,
            held: false,
            seen: !this.stillApplies(a, now)
          })
          if (!current.seen) queued.push(current)
        }
      })
      this.deferred.clear()
      if (waiting.length) this.emit({ kind: 'refresh' })
      if (queued.length) {
        const a = queued.at(-1)!
        this.emit({
          kind: 'alert',
          alert:
            queued.length === 1
              ? a
              : {
                  ...a,
                  title: '보류했던 알림 ' + queued.length + '개',
                  body: '알림함에서 함께 확인해요.'
                }
        })
      }
    }
    if (!this.previous || now - last >= 5000 || now < last) {
      const zone = this.store.settings.timezone
      const day = dayOf(now, zone)
      this.checkDeadlines(day, now)
      const key = day + zone
      if (!this.cached || this.cached.key !== key)
        this.cached = {
          key,
          list: between(this.store.list('events'), shift(day, -1), shift(day, 8), zone)
        }
      for (const o of this.cached.list) {
        const e = o.event
        if (e.reminder < 0 || o.complete) continue
        const at = (e.allDay ? dayTime(o.day, '09:00', zone) : o.start) - e.reminder * 60000
        if (at > now || o.end <= now) continue
        this.send(
          {
            key: 'event:' + o.key + '@' + at,
            owner: e.owner,
            title: e.title,
            body: prettyDay(o.localDay) + ' · ' + (e.allDay ? '종일' : o.time),
            target: { view: 'calendar', day: o.localDay }
          },
          now
        )
      }
      for (const j of this.store.list('jobs'))
        if (j.due && j.due <= now && j.state !== 'done' && j.state !== 'cancelled')
          this.send(
            {
              key: 'due:' + j.id,
              owner: j.owner,
              title: '작업 기한이 됐어요',
              body: j.brief.slice(0, 100),
              target: { view: 'team', jobId: j.id }
            },
            now
          )
      for (const a of this.store.list('alerts', undefined, 500))
        if (!a.seen && a.snoozed && a.at <= now) {
          const current = this.store.put('alerts', {
            ...a,
            snoozed: false,
            held: this.quiet(now),
            seen: !this.stillApplies(a, now)
          })
          if (!current.seen) this.deliver(current)
        }
      this.previous = now
      this.store.set('lastTick', now)
    }
  }
}

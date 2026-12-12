import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  calendarImportLifetime,
  calendarImportMaximum,
  needsReview,
  overlap,
  type CalendarPreview,
  type ImportSelection,
  type ImportResult
} from '../../shared/ical'
import { dayOf, type CalendarEvent } from '../../shared/schedule'
import type { Desk } from '../desk'
import { CalendarError, ensure, invalid, readCalendar } from './content'
import { candidates, type Candidate } from './parse'
import { overlaps } from './conflicts'

type Host = Pick<Desk, 'store' | 'closed'> & { planner: Pick<Desk['planner'], 'invalidate'> }
type Picker = () => Promise<string | undefined>
const choose: Picker = async () => {
  const { dialog } = await import('electron')
  const selected = await dialog.showOpenDialog({
    title: '이 기기의 일정 파일 선택',
    filters: [{ name: 'iCalendar 일정', extensions: ['ics'] }],
    properties: ['openFile', 'noResolveAliases', 'dontAddToRecent']
  })
  return !selected.canceled && selected.filePaths.length === 1 ? selected.filePaths[0] : undefined
}
const ticket = z.strictObject({ token: z.uuid() })
const pick = ticket.extend({ owner: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/) })
const save = ticket.extend({
  selected: z
    .array(z.uuid())
    .nonempty()
    .max(calendarImportMaximum)
    .refine((a) => new Set(a).size === a.length),
  notes: z.boolean(),
  reviewed: z.boolean(),
  allowOverlap: z.boolean(),
  approved: z.literal(true)
})
const expired = '미리보기가 끝났어요. 일정 파일을 다시 선택해 주세요.'
const changed = '캐릭터, 시간대 또는 기존 일정이 바뀌었어요. 파일을 다시 열어 확인해 주세요.'
const invalidSelection = '가져올 수 있는 일정을 선택하고 저장 내용을 확인해 주세요.'
const stamp = (events: CalendarEvent[]) => {
  const fingerprint = createHash('sha256')
  for (const e of events)
    fingerprint.update(
      JSON.stringify([
        e.id,
        e.rev,
        e.title,
        e.zone,
        e.day,
        e.time,
        e.allDay,
        e.duration,
        e.repeat,
        e.until,
        e.skipped,
        e.done,
        e.source
      ])
    )
  return fingerprint.digest('hex')
}
type Review = {
  token: string
  expires: number
  owner: string
  zone: string
  stamp: string
  accepted: Map<string, Candidate>
}

/** Only the native picker returns a path. The renderer can select opaque preview IDs, never submit an event or path. */
export class CalendarImport {
  private closed = false
  private current?: { token: string; control: AbortController }
  private review?: Review
  private expiry?: NodeJS.Timeout
  private choosing = false
  constructor(
    private readonly desk: Host,
    private readonly picker: Picker = choose
  ) {}

  private context(owner: string, zone: string) {
    ensure(!this.closed && !this.desk.closed, expired)
    const store = this.desk.store
    ensure(store.active === owner && zone === store.settings.timezone, changed)
    const who = store.find('characters', owner)
    ensure(who && !who.archived, changed)
    ensure(who.tools.includes('schedule'), '이 캐릭터의 일정 도구를 먼저 켜 주세요.')
  }

  private async open({ token, owner }: z.infer<typeof pick>): Promise<CalendarPreview | null> {
    ensure(!this.choosing, '파일 선택 창에서 먼저 선택하거나 취소해 주세요.')
    const store = this.desk.store
    const zone = store.settings.timezone
    this.context(owner, zone)
    this.release()
    const control = new AbortController()
    const { signal } = control
    this.current = { token, control }
    try {
      this.choosing = true
      let path: string | undefined
      try {
        path = await this.picker()
      } finally {
        this.choosing = false
      }
      ensure(!signal.aborted, expired)
      if (!path) {
        this.release()
        return null
      }
      this.context(owner, zone)
      const bytes = await readCalendar(path)
      ensure(!signal.aborted, expired)
      this.context(owner, zone)
      const stored = store.list('events')
      const parsed = await candidates(bytes, stored, owner, zone, signal)
      const accepted = parsed.filter((x): x is Candidate => 'event' in x)
      ensure(
        stored.length + accepted.length <= 100000,
        '보관할 일정 수를 초과했어요. 기존 일정을 정리해 주세요.'
      )
      await overlaps(accepted, stored, zone, signal)
      ensure(!signal.aborted, expired)
      this.context(owner, zone)
      const version = stamp(stored)
      ensure(version === stamp(store.list('events')), changed)
      const expires = Date.now() + calendarImportLifetime
      this.review = {
        token,
        owner,
        zone,
        expires,
        stamp: version,
        accepted: new Map(accepted.map((c) => [c.row.id, c]))
      }
      this.expiry = setTimeout(() => this.release(), calendarImportLifetime)
      this.expiry.unref()
      return { token, zone, owner, expires, items: structuredClone(parsed.map((c) => c.row)) }
    } catch (e) {
      if (this.current?.control === control) this.release()
      throw e
    }
  }
  private commit(req: ImportSelection): ImportResult {
    const review = this.review
    ensure(review && review.token === req.token, expired)
    if (Date.now() >= review.expires) {
      this.release()
      invalid(expired)
    }
    const { owner, zone, accepted } = review
    const selected = new Set(req.selected)
    const rows = req.selected.map((id) => {
      const c = accepted.get(id)
      ensure(c, invalidSelection)
      ensure(req.reviewed || !needsReview(c.row, zone), '시간대와 반복 조건을 먼저 확인해 주세요.')
      ensure(
        req.allowOverlap || !overlap(c.row, selected),
        '겹치는 일정을 함께 저장할지 확인해 주세요.'
      )
      return c
    })
    const day = dayOf(Math.min(...rows.map((x) => x.row.start)), zone)
    const store = this.desk.store
    store.tx(() => {
      this.context(owner, zone)
      ensure(stamp(store.list('events')) === review.stamp, changed)
      const now = Date.now()
      for (const { event } of rows) {
        ensure(!store.find('events', event.id), changed)
        store.put('events', {
          ...event,
          created: now,
          updated: now,
          notes: req.notes ? event.notes : ''
        })
      }
    })
    this.release()
    this.desk.planner.invalidate()
    return { saved: rows.length, day }
  }
  async invoke(op: string, data: unknown): Promise<unknown> {
    ensure(!this.closed && !this.desk.closed, expired)
    try {
      if (op === 'ical:pick') {
        const req = pick.safeParse(data)
        ensure(req.success, '이 기기에서 일정 파일을 직접 선택해 주세요.')
        return await this.open(req.data)
      }
      if (op === 'ical:discard') {
        const req = ticket.safeParse(data)
        ensure(req.success, expired)
        if (this.current?.token === req.data.token) this.release()
        return true
      }
      if (op === 'ical:commit') {
        const req = save.safeParse(data)
        ensure(req.success, invalidSelection)
        return this.commit(req.data)
      }
      invalid('지원하지 않는 일정 가져오기 요청이에요.')
    } catch (e) {
      if (e instanceof CalendarError) throw e
      invalid(
        op === 'ical:commit'
          ? '일정을 저장하지 못했어요. 파일 선택과 저장 공간을 확인해 주세요.'
          : '파일을 읽지 못했어요. 형식과 이 기기의 파일 접근 권한을 확인해 주세요.'
      )
    }
  }
  release() {
    clearTimeout(this.expiry)
    this.current?.control.abort()
    this.current = undefined
    this.review = undefined
  }
  close() {
    this.closed = true
    this.release()
  }
}

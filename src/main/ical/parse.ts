import { createHash, randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import {
  eventDraftSchema,
  dayTime,
  shift,
  type EventDraft,
  type CalendarEvent
} from '../../shared/schedule'
import type { ExcludedEvent, ImportEvent } from '../../shared/ical'
import {
  CalendarError,
  calendarComponents,
  ensure,
  invalid,
  one,
  type Component,
  type Property
} from './content'
import { schedule } from './dates'

export type Candidate = { row: ImportEvent; event: CalendarEvent }
export type Parsed = Candidate | { row: ExcludedEvent }

const clean = (input: string) => input.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '').trim()
const text = (p?: Property) =>
  p
    ? clean(p.value.replace(/\\([,;\\nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)))
    : ''
const label = (c: Component) => text(one(c, 'SUMMARY')).replace(/\s+/gu, ' ')
const reason = (error: unknown) =>
  error instanceof CalendarError ? error.message : '날짜, 시간대 또는 반복 조건을 확인해 주세요.'
const hash = (key: string) => 'ical:' + createHash('sha256').update(key, 'utf8').digest('hex')
const nameKey = (title: string) => title.trim().normalize('NFC').toLowerCase().replace(/\s+/gu, ' ')
const equivalent = (e: CalendarEvent) =>
  JSON.stringify([
    nameKey(e.title),
    e.allDay,
    e.allDay ? e.day : dayTime(e.day, e.time, e.zone),
    e.allDay ? 0 : e.duration,
    e.repeat,
    e.repeat !== 'none' ? (e.until ?? '') : '',
    e.repeat !== 'none' && !e.allDay ? e.zone : '',
    [...e.skipped].sort()
  ])
function parse(
  c: Component,
  uid: string,
  defaultZone: string,
  zone: string,
  owner: string,
  id: string,
  title: string
): Candidate {
  if (c.bad) invalid(c.bad)
  ensure(title && title.length <= 120, '일정 제목은 1자에서 120자까지 입력해 주세요.')
  const guidance: string[] = []
  const status = one(c, 'STATUS')?.value.toUpperCase() ?? 'CONFIRMED'
  ensure(
    status === 'TENTATIVE' || status === 'CONFIRMED',
    status === 'CANCELLED' ? '취소한 일정이에요.' : '지원하지 않는 일정 상태예요.'
  )
  if (status === 'TENTATIVE') guidance.push('미확정 일정이에요. 가져오면 일반 일정으로 저장돼요.')
  if (one(c, 'TRANSP')?.value.toUpperCase() === 'TRANSPARENT')
    guidance.push('원본에서 비어 있음으로 표시했어요. 가져오면 일반 일정으로 저장돼요.')
  if (!uid) guidance.push('원본 식별자가 없어 제목과 일시로 중복을 확인해요.')
  const description = text(one(c, 'DESCRIPTION')),
    location = text(one(c, 'LOCATION'))
  let notes = [location ? '장소 · ' + location : '', description].filter(Boolean).join('\n')
  if (notes.length > 8000) {
    guidance.push('장소와 설명이 너무 길어 가져오지 않아요.')
    notes = ''
  }
  const draft: EventDraft = {
    owner,
    title,
    notes,
    day: '',
    time: '',
    zone,
    duration: 0,
    repeat: 'none',
    allDay: false,
    reminder: -1,
    color: 1
  }
  const { start, skipped, firstDay } = schedule(c, defaultZone, zone, guidance, draft)
  const parsed = eventDraftSchema.safeParse(draft)
  ensure(parsed.success, '일정 날짜, 시간대, 반복 범위가 아이보에서 지원하는 형식과 맞지 않아요.')
  const event: CalendarEvent = {
    ...parsed.data,
    id,
    rev: 1,
    created: 0,
    updated: 0,
    done: [],
    skipped,
    ...(uid && { source: hash(uid) })
  }
  const { time, allDay, repeat, until } = event
  return {
    row: {
      id,
      title,
      line: c.line,
      kind: 'event',
      day: firstDay,
      time,
      zone: event.zone,
      start: allDay ? dayTime(firstDay, '00:00', zone) : start,
      end: allDay ? dayTime(shift(firstDay, 1), '00:00', zone) : start + event.duration * 60000,
      allDay,
      repeat,
      until,
      skipped,
      notes,
      guidance,
      existing: 0,
      related: []
    },
    event
  }
}

export async function candidates(
  bytes: Buffer,
  stored: CalendarEvent[],
  owner: string,
  zone: string,
  signal: AbortSignal
): Promise<Parsed[]> {
  const data = calendarComponents(bytes)
  const blocked = new Set<string>()
  const ids = new Map<Component, string>()
  const titles = new Set<string>()
  const first = new Map<string, Component>()
  const duplicate = new Set<Component>()
  for (const c of data.events) {
    try {
      const uid = one(c, 'UID')?.value.trim() ?? ''
      ensure(uid.length <= 2048, '일정 식별자가 너무 길어요.')
      ids.set(c, uid)
      const original = first.get(uid)
      if (uid && original) {
        if (JSON.stringify([...original.fields]) === JSON.stringify([...c.fields])) duplicate.add(c)
        else blocked.add(uid)
      }
      if (c.fields.has('RECURRENCE-ID')) {
        if (uid) blocked.add(uid)
        else c.bad = '별도로 변경한 반복 회차는 가져올 수 없어요.'
      }
      if (uid && !original) first.set(uid, c)
      titles.add(nameKey(label(c)))
    } catch (e) {
      c.bad = reason(e)
    }
  }
  const known = new Set<string>(),
    content = new Set<string>()
  for (const [i, e] of stored.entries()) {
    if (i % 128 === 0) {
      await setImmediate()
      signal.throwIfAborted()
    }
    const exported = e.id + '@aibo.local'
    if (first.has(exported)) known.add(hash(exported))
    if (e.source) known.add(e.source)
    if (titles.has(nameKey(e.title))) content.add(equivalent(e))
  }
  const result: Parsed[] = []
  const found = new Set<string>(),
    imported = new Set<string>()
  let recurring = 0
  for (const c of data.events) {
    if (result.length % 12 === 0) {
      await setImmediate()
      signal.throwIfAborted()
    }
    const id = randomUUID(),
      uid = ids.get(c) ?? ''
    let title = '제목이 없는 일정'
    try {
      const name = label(c)
      if (name) title = Array.from(name).slice(0, 120).join('')
      ensure(
        !blocked.has(uid),
        '같은 식별자에 다른 내용이나 개별 변경 회차가 있어 묶음 전체를 제외했어요.'
      )
      const item = parse(c, uid, data.zone ?? zone, zone, owner, id, name)
      const { source, repeat } = item.event,
        key = equivalent(item.event)
      let duplicateReason = ''
      if (source && known.has(source))
        duplicateReason = '같은 원본을 이전에 가져왔어요. 기존 일정은 변경하지 않아요.'
      else if (content.has(key)) duplicateReason = '제목과 일시, 반복이 같은 일정이 이미 있어요.'
      else if (duplicate.has(c) || found.has(key) || (source && imported.has(source)))
        duplicateReason = '이 파일에 같은 일정이 있어요.'
      if (duplicateReason) {
        result.push({
          row: { id, title, line: c.line, kind: 'duplicate', reason: duplicateReason }
        })
        continue
      }
      if (source) imported.add(source)
      found.add(key)
      if (repeat !== 'none') recurring++
      result.push(item)
    } catch (e) {
      result.push({ row: { id, title, kind: 'invalid', reason: reason(e), line: c.line } })
    }
    ensure(
      recurring <= 80,
      '한 번에 반복 일정을 80개까지 확인할 수 있어요. 기간을 나누어 내보내 주세요.'
    )
  }
  return result
}

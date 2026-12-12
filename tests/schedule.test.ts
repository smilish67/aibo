import test from 'node:test'
import assert from 'node:assert/strict'
import {
  asEvent,
  between,
  blankEvent,
  clock,
  conflicts,
  dayTime,
  eventDraftSchema,
  exportIcs,
  weekStart,
  monthShift
} from '../src/shared/schedule'
const zone = 'Asia/Seoul'
const e = asEvent({
  ...blankEvent('mori', zone, '2026-01-31', '23:30'),
  title: '다음 달 기획',
  duration: 90
})
test('month gaps are skipped; overnight events exist in both views', () => {
  const item = { ...e, repeat: 'monthly' as const }
  assert.deepEqual(
    between([item], '2026-02-01', '2026-03-31', zone).map((o) => o.day),
    ['2026-01-31', '2026-03-31']
  )
  assert.equal(
    between([{ ...item, skipped: ['2026-03-31'] }], '2026-03-01', '2026-03-31', zone).length,
    0
  )
  assert.equal(weekStart('2026-02-01', 1), '2026-01-26')
  assert.equal(monthShift(e.day, 1), '2026-02-28')
})
test('timezone conversions and DST ambiguity', () => {
  const ny = 'America/New_York'
  assert.equal(clock(dayTime('2026-03-03', '12:30', ny), zone), '02:30')
  assert.equal(
    eventDraftSchema.safeParse({ ...e, zone: ny, day: '2026-03-08', time: '02:15' }).success,
    false
  )
  assert.equal(
    eventDraftSchema.safeParse({ ...e, zone: ny, day: '2026-11-01', time: '01:15' }).success,
    false
  )
  const times = between(
    [{ ...e, day: '2026-03-07', zone: ny, time: '09:00', repeat: 'daily' }],
    '2026-03-07',
    '2026-03-08',
    ny
  )
  assert.equal(times[1].start - times[0].start, 23 * 3600000)
})
test('overlaps exclude adjacent, completed, self, all-day entries', () => {
  const meeting = { ...e, id: 'other', day: '2026-02-01', time: '00:59' }
  assert.equal(conflicts([meeting], e, zone).length, 1)
  for (const d of [
    { ...meeting, time: '01:00' },
    { ...meeting, done: [meeting.day] },
    e,
    { ...meeting, allDay: true }
  ])
    assert.equal(conflicts([d], e, zone).length, 0)
})
test('ICS has UTC, safe escaping, UTF-8 line folds and recurrence exceptions', () => {
  const ics = exportIcs(
    [
      e,
      {
        ...e,
        id: 'other',
        title: '가'.repeat(90) + ';\nEND:VEVENT',
        skipped: ['2026-02-07'],
        repeat: 'weekly'
      }
    ],
    zone
  )
  assert.match(ics, /DTSTART:20260131T143000Z/)
  assert.match(ics, /EXDATE;TZID=Asia\/Seoul:20260207T233000/)
  assert.equal(ics.split('\r\n').filter((s) => s === 'END:VEVENT').length, 2)
  assert.ok(ics.split('\r\n').every((s) => Buffer.byteLength(s) <= 75))
})

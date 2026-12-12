import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { CalendarImport } from '../src/main/ical'
import { validatePath } from '../src/main/ical/content'
import { between, clock, dayOf, exportIcs } from '../src/shared/schedule'
import type { ImportEvent, ImportItem } from '../src/shared/ical'
import { setup, calendar, event, timed, allDay, zone } from './ical-fixture'

function valid(item: ImportItem): ImportEvent {
  assert.equal(item.kind, 'event', JSON.stringify(item))
  return item
}

test('only a chosen bounded regular .ics file can be opened, with no renderer path or implicit read', async (t) => {
  const a = await setup(t)
  assert.equal(a.calls(), 0)
  await assert.rejects(
    a.imports.invoke('ical:pick', { owner: a.owner, token: randomUUID(), path: a.path })
  )
  await assert.rejects(a.imports.invoke('ical:pick', { owner: 'not-active', token: randomUUID() }))
  assert.equal(a.calls(), 0)
  a.select()
  assert.equal(await a.pick(), null)
  for (const p of [
    '//server/share/calendar.ics',
    '\\\\server\\share\\file.ics',
    'relative.ics',
    'https://invalid.test/plan.ics',
    '/home/fixture/other.txt',
    '/proc/self/fd/10.ics'
  ])
    assert.throws(() => validatePath(p))
  const other = join(a.root, 'file.txt')
  await writeFile(other, calendar(timed('a', '초안')))
  a.select(other)
  await assert.rejects(a.pick(), /일반/)
  if (process.platform !== 'win32') {
    const link = join(a.root, 'calendar.ics')
    await symlink(other, link)
    a.select(link)
    await assert.rejects(a.pick(), /일반/)
  }
  a.select(a.path)
  await assert.rejects(a.preview(Buffer.alloc(2 * 1024 * 1024 + 1)), /2 MiB/)
  await assert.rejects(a.preview(Buffer.from([0xfe, 0xff])), /UTF-8/)
  await assert.rejects(
    a.preview(calendar(...Array.from({ length: 501 }, (_, i) => timed(String(i), '파일')))),
    /500/
  )
  await assert.rejects(a.preview(calendar('METHOD:CANCEL', timed('1', '취소'))), /취소/)
  await assert.rejects(
    a.preview(calendar(timed('a', '조작')).replace('END:VEVENT', 'END:VALARM')),
    /구조/
  )
  assert.deepEqual(a.store.list('events'), [])
})

test('preview nodes never expose paths, raw UID, attendees or alarm input. Explicit selected IDs only, optional notes and no reminders', async (t) => {
  const a = await setup(t)
  const data = calendar(
    timed(
      'sensitive-token',
      '한글\\, 일정\\; 테스트',
      '090000',
      'PT45M',
      'LOCATION:가상 장소',
      'DESCRIPTION;ALTREP="https://example.invalid/ignored":줄1\\n줄2',
      'URL:https://example.invalid/ignored',
      'ATTENDEE:mailto:secret@example.invalid',
      'ATTACH:file:///hidden',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT10M',
      'DESCRIPTION:비공개 알림',
      'END:VALARM'
    ),
    allDay('b', '기념일'),
    timed('c', '취소한 일정', '100000', 'PT1H', 'STATUS:CANCELLED')
  )
  const initial = Buffer.from(data)
  const split = initial.indexOf(Buffer.from('한글')) + 1
  const bytes = Buffer.concat([
    initial.subarray(0, split),
    Buffer.from('\r\n '),
    initial.subarray(split)
  ])
  const p = await a.preview(bytes)
  assert.equal(p.items.length, 3)
  const first = valid(p.items[0])
  assert.equal(first.title, '한글, 일정; 테스트')
  assert.equal(first.notes, '장소 · 가상 장소\n줄1\n줄2')
  assert.equal(first.end - first.start, 45 * 60000)
  assert.equal(p.items[2].kind, 'invalid')
  assert.doesNotMatch(
    JSON.stringify(p),
    /synthetic\.ics|sensitive-token|example\.invalid|hidden|비공개 알림/
  )
  assert.deepEqual(a.store.list('events'), [])
  for (const patch of [
    { approved: false },
    { selected: [] },
    { selected: [first.id, first.id] },
    { selected: [p.items[2].id] },
    { selected: [randomUUID()] },
    { token: randomUUID() },
    { title: '변조' }
  ]) {
    await assert.rejects(a.save(p, patch))
  }
  assert.deepEqual(a.store.list('events'), [])
  first.title = '변조한 제목'
  const [selected] = p.items
  assert.deepEqual(await a.save(p, { selected: [selected.id] }), { saved: 1, day: '2026-05-08' })
  const [stored] = a.store.list('events')
  assert.equal(stored.title, '한글, 일정; 테스트')
  assert.equal(stored.notes, '')
  assert.equal(stored.reminder, -1)
  assert.equal(stored.owner, a.owner)
  assert.match(stored.source!, /^ical:[\da-f]{64}$/)
  await assert.rejects(a.save(p), /미리보기/)
  assert.deepEqual(await readFile(a.path), bytes)
  const p2 = await a.pick()
  assert.equal(p2.items[0].kind, 'duplicate')
  assert.equal(valid(p2.items[1]).allDay, true)
  assert.equal((await a.save(p2)).saved, 1)
  assert.equal(a.store.list('events').length, 2)
})

test('UTC, Olson and floating wall times have distinct explicit semantics. DST gaps, folds and unknown zones are not guessed', async (t) => {
  const a = await setup(t)
  const p = await a.preview(
    calendar(
      'X-WR-TIMEZONE:America/New_York',
      event('z', 'UTC', 'DTSTART:20260507T184500Z', 'DTEND:20260507T191500Z'),
      event('ny', '현지', 'DTSTART;TZID="America/New_York":20260508T090000', 'DURATION:PT1H'),
      event('d', '시간대 없음', 'DTSTART:20260508T100000', 'DURATION:PT2H'),
      event('w', '윈도우', 'DTSTART;TZID=Korea Standard Time:20260508T083000', 'DURATION:PT30M'),
      event(
        'bad',
        '유효하지 않은 시각',
        'DTSTART;TZID=America/New_York:20260308T023000',
        'DURATION:PT30M'
      ),
      event(
        'bad2',
        '두 번 있는 시각',
        'DTSTART;TZID=America/New_York:20261101T013000',
        'DURATION:PT30M'
      ),
      event(
        'bad3',
        '잘못된 시간대',
        'DTSTART;TZID=Invalid/Fixture:20260508T141500',
        'DURATION:PT30M'
      ),
      event('bad4', '종료 시각 없음', 'DTSTART:20260508T104000Z'),
      event('bad5', '잘못된 날짜', 'DTSTART:20260230T104000Z', 'DURATION:PT1H'),
      event('bad6', '잘못된 초', 'DTSTART:20260505T104013Z', 'DURATION:PT1H'),
      event('bad7', '역순', 'DTSTART:20260505T104000Z', 'DTEND:20260505T100000Z')
    )
  )
  const [utc, ny, float, win] = p.items.slice(0, 4).map(valid)
  assert.equal(utc.zone, 'UTC')
  assert.equal(clock(utc.start, zone), '03:45')
  assert.equal(dayOf(utc.start, zone), '2026-05-08')
  assert.equal(clock(ny.start, zone), '22:00')
  assert.equal(float.zone, 'America/New_York')
  assert.equal(clock(float.start, zone), '23:00')
  assert.equal(win.zone, zone)
  assert(float.guidance.length && win.guidance.length)
  assert(p.items.slice(4).every((i) => i.kind === 'invalid'))
  await assert.rejects(a.save(p), /시간대/)
  const saved = await a.save(p, { reviewed: true })
  assert.equal(saved.saved, 4)
})

test('simple COUNT, UNTIL and exact EXDATE survive a roundtrip through the Aibo planner', async (t) => {
  const a = await setup(t)
  const p = await a.preview(
    calendar(
      timed(
        'a',
        '평일',
        '090000',
        'PT30M',
        'RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR;COUNT=5',
        'EXDATE;TZID=Asia/Seoul:20260511T090000,20260512T090000'
      ),
      timed('b', '매주', '093000', 'PT30M', 'RRULE:FREQ=WEEKLY;BYDAY=FR;UNTIL=20260521T235959Z'),
      allDay('c', '월말', '20260131', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=31;COUNT=3'),
      allDay('d', '윤년', '20240229', 'RRULE:FREQ=YEARLY;BYMONTH=2;COUNT=2'),
      allDay(
        'e',
        '연속',
        '20260503',
        'RRULE:FREQ=DAILY;UNTIL=20260506',
        'EXDATE;VALUE=DATE:20260504'
      )
    )
  )
  const [weekday, weekly, monthly, yearly, daily] = p.items.map(valid)
  assert.equal(weekday.until, '2026-05-14')
  assert.equal(weekday.repeat, 'workdays')
  assert.deepEqual(weekday.skipped, ['2026-05-11', '2026-05-12'])
  assert.equal(weekly.until, '2026-05-21')
  assert.equal(monthly.until, '2026-05-31')
  assert.equal(yearly.until, '2028-02-29')
  assert.equal(daily.until, '2026-05-06')
  await assert.rejects(a.save(p), /반복/)
  await a.save(p, { reviewed: true })
  const saved = a.store.list('events')
  assert.deepEqual(
    between(saved, '2026-05-01', '2026-05-31', zone)
      .filter((o) => o.event.title === '평일')
      .map((o) => o.day),
    ['2026-05-08', '2026-05-13', '2026-05-14']
  )
  const exported = exportIcs(saved, zone)
  const repeated = await a.preview(exported)
  assert(repeated.items.every((x) => x.kind === 'duplicate'))
  const b = await setup(t)
  const fresh = await b.preview(exported)
  assert.equal(fresh.items.map(valid).length, 5)
  await b.save(fresh, { reviewed: true })
  assert.deepEqual(
    between(b.store.list('events'), '2026-05-01', '2026-05-31', zone)
      .map((e) => [e.day, e.time, e.event.title])
      .sort(),
    between(saved, '2026-05-01', '2026-05-31', zone)
      .map((e) => [e.day, e.time, e.event.title])
      .sort()
  )
})

test('cancelled exceptions, overrides and unsupported recurrences do not become extra meetings', async (t) => {
  const a = await setup(t)
  const p = await a.preview(
    calendar(
      timed('a', '반복 원본', '090000', 'PT1H', 'RRULE:FREQ=WEEKLY'),
      timed('a', '일부 변경', '100000', 'PT1H', 'RECURRENCE-ID;TZID=Asia/Seoul:20260508T090000'),
      timed('b', '오류', '090000', 'PT30M', 'RRULE:FREQ=WEEKLY;INTERVAL=2'),
      timed('c', '오류', '090000', 'PT30M', 'RRULE:FREQ=DAILY;COUNT=2;UNTIL=20260520'),
      timed('d', '오류', '090000', 'PT30M', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE'),
      timed(
        'e',
        '오류',
        '090000',
        'PT30M',
        'RRULE:FREQ=DAILY;COUNT=3',
        'EXDATE;TZID=Asia/Seoul:20260508T140000'
      ),
      timed('f', '오류', '090000', 'PT30M', 'RDATE:20260511T090000'),
      timed('g', '오류', '090000', 'PT30M', 'RRULE:FREQ=DAILY;COUNT=200000000'),
      timed('h', '오류', '090000', 'PT30M', 'DTEND:20260508T020000Z'),
      allDay('i', '하루보다 긴 종일 일정', '20260510', 'DTEND;VALUE=DATE:20260515'),
      timed('j', '정상')
    )
  )
  assert(p.items.slice(0, -1).every((i) => i.kind === 'invalid'))
  for (const invalid of p.items.slice(0, -1))
    await assert.rejects(a.save(p, { selected: [invalid.id], reviewed: true, allowOverlap: true }))
  assert.equal((await a.save(p)).saved, 1)
  assert.equal(a.store.list('events')[0].title, '정상')
})

test('file-internal and existing overlaps require specific consent, accounting for done, skipped, all-day and exact endpoints', async (t) => {
  const a = await setup(t)
  a.existing({ time: '11:15', duration: 30 })
  a.existing({ allDay: true })
  const done = a.existing({ time: '09:30' })
  a.store.put('events', { ...done, done: ['2026-05-08'] })
  const skip = a.existing({ time: '09:00', repeat: 'weekly', until: '2026-05-10' })
  a.store.put('events', { ...skip, skipped: ['2026-05-08'] })
  const p = await a.preview(
    calendar(
      timed('a', '새 일정', '090000'),
      timed('b', '겹친 일정', '093000', 'PT30M'),
      timed('c', '맞닿는 일정', '100000'),
      timed('d', '이전 일정과 겹침', '110000'),
      timed('dd', '겹친 일정', '093000', 'PT30M'),
      timed('e', '기존 가상 일정', '111500', 'PT30M')
    )
  )
  const [x, y, z, w] = p.items.slice(0, 4).map(valid)
  assert.equal(x.existing, 0)
  assert.deepEqual(x.related, [y.id])
  assert.deepEqual(y.related, [x.id])
  assert.deepEqual(z.related, [])
  assert.equal(w.existing, 1)
  assert.equal(clock(w.firstOverlap!, zone), '11:15')
  assert.deepEqual(
    p.items.slice(4).map((i) => i.kind),
    ['duplicate', 'duplicate']
  )
  await assert.rejects(a.save(p, { selected: [x.id, y.id], reviewed: true }), /겹치는/)
  await assert.rejects(a.save(p, { selected: [w.id] }), /겹치는/)
  assert.equal((await a.save(p, { selected: [x.id, z.id] })).saved, 2)
  const next = await a.pick()
  assert.equal(valid(next.items[1]).existing, 1)
  assert.equal((await a.save(next, { allowOverlap: true })).saved, 2)
})

test('recurring collisions use real instants across DST, respect EXDATE, and do not confuse same-day UTC times', async (t) => {
  const a = await setup(t)
  a.existing({ title: '기준', zone: 'UTC', day: '2026-03-09', time: '13:05', duration: 10 })
  const p = await a.preview(
    calendar(
      event(
        'a',
        '뉴욕 월요일',
        'DTSTART;TZID=America/New_York:20260302T090000',
        'DURATION:PT30M',
        'RRULE:FREQ=WEEKLY;COUNT=3'
      ),
      event(
        'b',
        '제외된 월요일',
        'DTSTART;TZID=America/New_York:20260302T090000',
        'DURATION:PT30M',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'EXDATE:20260309T130000Z'
      ),
      event('c', '다른 시각', 'DTSTART:20260309T140000Z', 'DURATION:PT30M')
    )
  )
  assert.equal(valid(p.items[0]).existing, 1)
  assert.equal(valid(p.items[1]).existing, 0)
  assert.equal(valid(p.items[2]).existing, 0)
  await assert.rejects(a.save(p, { selected: [p.items[0].id], reviewed: true }), /겹치는/)
  assert.equal((await a.save(p, { selected: [p.items[1].id], reviewed: true })).saved, 1)
})
test('the entire approved set rolls back on failure and the same preview can retry without overwriting edits', async (t) => {
  const a = await setup(t)
  const p = await a.preview(
    calendar(
      timed('a', '원본', '090000', 'PT30M', 'DESCRIPTION:첨부한 설명'),
      timed('b', '실패 대상', '120000')
    )
  )
  const invalidate = t.mock.method(a.planner, 'invalidate')
  a.store.db.exec(
    "CREATE TEMP TRIGGER import_fail BEFORE INSERT ON records WHEN new.kind='events' AND (SELECT count(*) FROM records WHERE kind='events')>0 BEGIN SELECT RAISE(ABORT,'sensitive db detail'); END"
  )
  await assert.rejects(
    a.save(p),
    (e) => e instanceof Error && e.message.includes('저장') && !e.message.includes('sensitive')
  )
  assert.equal(invalidate.mock.callCount(), 0)
  assert.equal(a.store.list('events').length, 0)
  a.store.db.exec('DROP TRIGGER import_fail')
  await a.write(calendar(timed('other', '바꾼 파일')))
  assert.equal((await a.save(p, { notes: true })).saved, 2)
  assert.equal(invalidate.mock.callCount(), 1)
  const rows = a.store.list('events')
  assert.equal(rows.find((e) => e.title === '원본')?.notes, '첨부한 설명')
  const item = rows[0]
  a.store.put('events', { ...item, title: '사용자 편집', rev: item.rev + 1 })
  const fresh = await a.preview(calendar(timed('b', '서버 편집', '130000')))
  assert.equal(fresh.items[0].kind, 'duplicate')
  assert.equal(a.store.find('events', item.id)?.title, '사용자 편집')
})
test('preview expiry, release, changed profile, changed zone or calendar revision prevent stale writes', async (t) => {
  const a = await setup(t)
  const p = await a.preview(calendar(timed('a', '초안')))
  a.existing({ day: '2026-06-03' })
  await assert.rejects(a.save(p), /바뀌/)
  const next = await a.pick()
  a.store.set('settings', { ...a.store.settings, timezone: 'UTC' })
  await assert.rejects(a.save(next), /바뀌/)
  a.store.set('settings', { ...a.store.settings, timezone: zone })
  const changed = await a.pick()
  a.store.activate(a.store.list('characters').find((c) => c.id !== a.owner)!.id)
  await assert.rejects(a.save(changed), /바뀌/)
  a.store.activate(a.owner)
  const d = await a.pick()
  await a.imports.invoke('ical:discard', { token: d.token })
  await assert.rejects(a.save(d), /미리보기/)
  const r = await a.pick()
  a.imports.release()
  await assert.rejects(a.save(r), /미리보기/)
  const expired = await a.pick()
  const now = t.mock.method(Date, 'now', () => expired.expires + 1)
  await assert.rejects(a.save(expired), /미리보기/)
  now.mock.restore()
  assert.equal(a.store.list('events').length, 1)
})
test('late native file selection is discarded without reading the file after a renderer release', async (t) => {
  const a = await setup(t)
  let finish!: (value: string) => void
  const selector = new CalendarImport(
    { store: a.store, closed: false, planner: a.planner },
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  t.after(() => selector.close())
  const req = { owner: a.owner, token: randomUUID() }
  const pending = selector.invoke('ical:pick', req)
  await assert.rejects(selector.invoke('ical:pick', req), /파일 선택/)
  selector.release()
  finish(a.path)
  await assert.rejects(pending, /미리보기/)
  assert.equal(a.store.list('events').length, 0)
})

test('an excluded initial occurrence opens the first real date, keeps the recurrence anchor and excludes empty series', async (t) => {
  const a = await setup(t)
  const p = await a.preview(
    calendar(
      allDay(
        'a',
        '첫 행사',
        '20260508',
        'RRULE:FREQ=MONTHLY;COUNT=3',
        'EXDATE;VALUE=DATE:20260508,20260608'
      ),
      timed(
        'b',
        '첫 모임',
        '093000',
        'PT30M',
        'RRULE:FREQ=WEEKLY;COUNT=2',
        'EXDATE;TZID=Asia/Seoul:20260508T093000'
      ),
      timed(
        'c',
        '비어 있는 일정',
        '110000',
        'PT30M',
        'RRULE:FREQ=WEEKLY;COUNT=1',
        'EXDATE;TZID=Asia/Seoul:20260508T110000'
      )
    )
  )
  assert.equal(valid(p.items[0]).day, '2026-07-08')
  assert.equal(valid(p.items[1]).day, '2026-05-15')
  assert.equal(p.items[2].kind, 'invalid')
  const saved = await a.save(p, { reviewed: true })
  assert.equal(saved.day, '2026-05-15')
  assert(a.store.list('events').every((e) => e.day === '2026-05-08'))
  assert.deepEqual(
    between(a.store.list('events'), '2026-05-01', '2026-08-01', zone).map((o) => o.day),
    ['2026-05-15', '2026-07-08']
  )
})

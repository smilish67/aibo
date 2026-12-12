import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { CalendarImport } from '../src/main/ical'
import { Planner } from '../src/main/planner'
import { Store } from '../src/main/store'
import type { CalendarPreview, ImportSelection, ImportResult } from '../src/shared/ical'
import { asEvent, blankEvent, type EventDraft } from '../src/shared/schedule'

export const zone = 'Asia/Seoul'
export const calendar = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Synthetic//Test//KO',
    ...events,
    'END:VCALENDAR',
    ''
  ].join('\r\n')
export const event = (id: string, title: string, ...lines: string[]) =>
  ['BEGIN:VEVENT', 'UID:' + id, 'SUMMARY:' + title, ...lines, 'END:VEVENT'].join('\r\n')
export const timed = (
  id: string,
  title: string,
  clock = '090000',
  duration = 'PT1H',
  ...more: string[]
) => event(id, title, 'DTSTART;TZID=Asia/Seoul:20260508T' + clock, 'DURATION:' + duration, ...more)
export const allDay = (id: string, title: string, day = '20260510', ...more: string[]) =>
  event(id, title, 'DTSTART;VALUE=DATE:' + day, ...more)
export async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-ical-'))
  const path = join(root, 'synthetic.ics')
  const store = new Store(':memory:')
  store.set('settings', { ...store.settings, timezone: zone })
  const owner = store.active
  const planner = new Planner(store, () => {})
  let selected: string | undefined = path,
    calls = 0
  const imports = new CalendarImport({ store, planner, closed: false }, async () => {
    calls++
    return selected
  })
  t.after(async () => {
    imports.close()
    store.close()
    await rm(root, { recursive: true, force: true })
  })
  const write = (text: Buffer | string) => writeFile(path, text)
  const pick = () =>
    imports.invoke('ical:pick', { token: randomUUID(), owner }) as Promise<CalendarPreview>
  const preview = async (text: Buffer | string) => {
    await write(text)
    return await pick()
  }
  const save = (p: CalendarPreview, options: Partial<ImportSelection> = {}) =>
    imports.invoke('ical:commit', {
      token: p.token,
      selected: p.items.filter((y) => y.kind === 'event').map((y) => y.id),
      approved: true,
      allowOverlap: false,
      reviewed: false,
      notes: false,
      ...options
    }) as Promise<ImportResult>
  const existing = (patch: Partial<EventDraft> = {}) =>
    store.put('events', {
      ...asEvent({
        ...blankEvent(owner, zone, '2026-05-08', '09:00'),
        title: '기존 가상 일정',
        ...patch
      }),
      id: randomUUID(),
      rev: 1
    })
  return {
    root,
    path,
    owner,
    store,
    planner,
    imports,
    preview,
    pick,
    write,
    save,
    existing,
    select: (file?: string) => {
      selected = file
    },
    calls: () => calls
  }
}

import type { AreaRecords } from './model'

export function localDate(day: Date): string {
  return [
    String(day.getFullYear()).padStart(4, '0'),
    String(day.getMonth() + 1).padStart(2, '0'),
    String(day.getDate()).padStart(2, '0')
  ].join('-')
}
export function calendarRows(records: AreaRecords) {
  return [
    ...records.appointments.map(({ id, title, date, time }) => ({
      kind: 'calendar' as const,
      id,
      title,
      date,
      time
    })),
    ...records.tickets.flatMap(({ id, title, due, status }) =>
      due
        ? [
            {
              kind: 'tickets' as const,
              id,
              title,
              date: due,
              time: undefined,
              done: status === 'done'
            }
          ]
        : []
    )
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
}

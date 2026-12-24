import { locale, tr } from '@aibo/words'

export const dayName = (value: string) =>
  new Date(value.length === 10 ? value + 'T00:00' : value).toLocaleDateString(locale(), {
    month: 'long',
    day: 'numeric'
  })

/** What stands above the first line of each day. As long as all of it is from today, nothing does. */
export function dayMarks(times: (string | undefined)[]): (string | undefined)[] {
  const now = new Date()
  const before = new Date(now)
  before.setDate(before.getDate() - 1)
  let last = now.toDateString()
  return times.map((time) => {
    if (!time) return
    const at = new Date(time)
    const day = at.toDateString()
    if (day === last) return
    last = day
    if (day === now.toDateString()) return tr('Today')
    if (day === before.toDateString()) return tr('Yesterday')
    return at.toLocaleDateString(locale(), { month: 'long', day: 'numeric', weekday: 'short' })
  })
}

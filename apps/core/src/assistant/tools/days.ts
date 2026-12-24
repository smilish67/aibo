import { z } from 'zod'
import { tr, word } from '@aibo/words'
import { localDay } from '../../apps/clock.ts'
import { readPersonal } from '../../security/google.ts'
import type { Observation } from '../turn.ts'
import { scrub } from '../../secrets.ts'
import type { Running } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

const missing = {
  google_not_configured:
    "Google isn't set up on the server, so nothing could be read. Once it is, the user connects the account in the inbox.",
  google_reauth:
    "Google isn't connected, so nothing could be read. The user connects the account in the inbox or in the briefing on the phone.",
  google_unavailable: "Google can't be reached now, so nothing could be read. Try again in a moment."
}
const periods = {
  today: 'today',
  tomorrow: 'tomorrow',
  this_week: 'week',
  next_week: 'nextWeek'
} as const
const longest = 100

type Agenda = Extract<Awaited<ReturnType<typeof readPersonal>>, { kind: 'agenda' }>
type Event = Agenda['items'][number]

const title = (value: string) => scrub(value.replace(/\s+/g, ' ').trim()).slice(0, 120)
const nextDay = (day: string) => new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10)

function clockOf(timeZone: string) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  return {
    day: (value: string) => (value.length === 10 ? value : day.format(Date.parse(value))),
    time: (value: string) => time.format(Date.parse(value))
  }
}
/** How an appointment fills one day, or nothing when it is not on that day. */
function on(day: string, event: Event, clock: ReturnType<typeof clockOf>) {
  const whole = event.start.length === 10
  const first = clock.day(event.start)
  // The end is exclusive: what ends at midnight does not reach into the next day.
  const final = new Date(Date.parse(event.end) - 1).toISOString()
  // A date without a time stays as it is, whatever the time zone.
  const last = clock.day(whole ? final.slice(0, 10) : final)
  if (day < first || day > last) return
  if (whole || (day > first && day < last)) return 'all day'
  if (day > first) return 'until ' + clock.time(event.end)
  return (
    clock.time(event.start) +
    '–' +
    (last === first ? '' : clock.day(event.end) + ' ') +
    clock.time(event.end)
  )
}

function days({ items, from, until, timeZone }: Agenda) {
  const clock = clockOf(timeZone)
  const lines: string[] = []
  for (let day = from; day < until; day = nextDay(day)) {
    const found = items.flatMap((event) => {
      const when = on(day, event, clock)
      return when ? [`${day} ${when} ${title(event.title)}`] : []
    })
    lines.push(...(found.length ? found : [day + ' nothing']))
  }
  const last = new Date(Date.parse(until) - 864e5).toISOString().slice(0, 10)
  const rest = lines.length - longest
  return [
    `=== Calendar ${from}${last === from ? '' : ' to ' + last} (${timeZone}) ===`,
    ...lines.slice(0, longest),
    ...(rest > 0 ? [`${rest} more lines. Ask for a single day to see them.`] : [])
  ].join('\n')
}

export const dayTools = ({ ctx }: Shared) => {
  const read = ({ a, p }: Running, query: Parameters<typeof readPersonal>[3]) =>
    readPersonal(ctx, a, p, query)
  const denied = () => refused('The user did not allow this source.')

  async function appointments(run: Running, when: keyof typeof periods | 'next'): Promise<Observation> {
    if (!run.p) return refused('Open or create a project first.')
    const at = Date.now()
    const look = async (period: (typeof periods)[keyof typeof periods]) => {
      const result = await read(run, { period, at })
      if (result.kind === 'agenda') return result
      return refused(missing[result.kind === 'error' ? result.code : 'google_unavailable'])
    }
    let agenda = await look(when === 'next' ? 'week' : periods[when])
    if ('status' in agenda) return agenda
    const calendar = {
      id: 'calendar',
      name: tr('Calendar'),
      what: tr('Titles and times on the calendar for the days you asked about')
    }
    if (!(await run.input.reading.permit('calendar', [calendar]))) return denied()
    if (when !== 'next') return { status: 'result', text: days(agenda) }
    const upcoming = ({ items, timeZone }: Agenda) => {
      const today = clockOf(timeZone).day(new Date(at).toISOString())
      return items.find(({ start }) => (start.length === 10 ? start > today : Date.parse(start) >= at))
    }
    let event = upcoming(agenda)
    if (!event) {
      agenda = await look('nextWeek')
      if ('status' in agenda) return agenda
      event = upcoming(agenda)
    }
    if (!event) return { status: 'result', message: 'Nothing new starts before the end of next week.' }
    const clock = clockOf(agenda.timeZone)
    const day = clock.day(event.start)
    return {
      status: 'result',
      text: `=== Next on the calendar (${agenda.timeZone}) ===\n${day} ${on(day, event, clock)} ${title(event.title)}`
    }
  }

  return {
    read_calendar: tool({
      with: 'google',
      own: true,
      doing: word('Looking at the calendar'),
      description:
        'The appointments of the user from their Google calendar. When they ask about their day, or a plan has to fit around it.',
      args: z.strictObject({
        when: z
          .enum(['today', 'tomorrow', 'this_week', 'next_week', 'next'])
          .describe('next: the next one')
      }),
      run: (run, { when }) => appointments(run, when)
    }),
    recent_drive_files: tool({
      with: 'google',
      own: true,
      doing: word('Looking at Google Drive'),
      description: 'Names of the latest files in the Google Drive of the user.',
      args: z.strictObject({}),
      async run(run) {
        if (!run.p) return refused('Open or create a project first.')
        const result = await read(run, 'drive')
        if (result.kind !== 'drive')
          return refused(missing[result.kind === 'error' ? result.code : 'google_unavailable'])
        const drive = {
          id: 'drive',
          name: 'Google Drive',
          what: tr('Names of the latest files in Google Drive')
        }
        if (!(await run.input.reading.permit('file', [drive]))) return denied()
        if (!result.items.length)
          return { status: 'result', message: 'There are no recent files in Google Drive.' }
        const lines = result.items.map(({ name, modifiedTime }) =>
          [title(name), modifiedTime && 'changed ' + localDay(new Date(modifiedTime))]
            .filter(Boolean)
            .join(' · ')
        )
        return { status: 'result', text: ['=== Latest files in Google Drive ===', ...lines].join('\n') }
      }
    })
  }
}

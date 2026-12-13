import type { Readings } from '../records/attachment-plan'
import { getIntlLocale } from '@/i18n/i18n'
import type { Destination } from '../area-navigation'
import type { Area } from '../area-store'
import { outcomeChanges } from '../records/impact'
import { pendingReviews } from '../records/citation'
import type { SharedChannels } from '../records/model'
import type { SessionSnapshot } from '../session-archive/metadata'

export const sections = [
  'questions',
  'impact',
  'changes',
  'overdue',
  'today',
  'drafts',
  'schedule',
  'areas',
  'tickets',
  'decisions',
  'people',
  'sessions',
  'dispatches',
  'files',
  'channels',
  'calendar',
  'automation',
  'app'
] as const
export type Section = (typeof sections)[number]
export type Entry = {
  areaId: string
  location: string
  kind: Destination
  item?: string
  title: string
  detail?: string
  section: Section
  key: string
  session?: SessionSnapshot
}

type IndexedEntry = Entry & { searchable: string; attention?: Section }
const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

export function inboxIndex(
  areas: Area[],
  channels: SharedChannels,
  today: string,
  untitled: string,
  readings: Readings
) {
  const index: IndexedEntry[] = []
  const threads = new Map<string, string>()
  const byArea = new Map<string, { id: string; title: string }[]>()
  for (const channel of channels.channels) {
    for (const { id } of channel.threads) {
      threads.set(id, `#${channel.title}`)
    }
    for (const id of channel.areaIds) {
      const group = byArea.get(id) ?? []
      if (!byArea.has(id)) {
        byArea.set(id, group)
      }
      group.push(channel)
    }
  }
  for (const area of areas) {
    if (area.archived) {
      continue
    }
    const location = [area.project, area.title].filter(Boolean).join(' / ')
    const add = (
      section: Section,
      kind: Destination,
      title: string,
      item?: string,
      detail?: string,
      attention?: Section,
      key = item
    ) => {
      index.push({
        section,
        areaId: area.id,
        location,
        kind,
        item,
        title,
        detail,
        attention,
        key: JSON.stringify([area.id, section, key]),
        searchable: normalize([location, title, detail].join(' '))
      })
    }
    add('areas', 'home', area.title)
    const changed = new Set(
      pendingReviews(area.records, channels).map((row) => `${row.kind}/${row.id}`)
    )
    const impacts = outcomeChanges(area.id, area.records, channels, { files: area.files, readings })
    const tickets = new Map<string, string>()
    for (const ticket of area.records.tickets) {
      tickets.set(ticket.id, ticket.title)
      const { due, status } = ticket
      const deadline =
        status !== 'done' && due && due <= today ? (due === today ? 'today' : 'overdue') : undefined
      const reason = impacts.get(`tickets/${ticket.id}`)?.message
      const review = changed.has(`tickets/${ticket.id}`)
      if (reason) {
        add('impact', 'tickets', ticket.title, ticket.id, reason, 'impact')
      }
      add(
        'tickets',
        'tickets',
        ticket.title,
        ticket.id,
        due,
        deadline ?? (review && !reason ? 'changes' : undefined)
      )
      if (deadline && review && !reason) {
        add('changes', 'tickets', ticket.title, ticket.id, due, 'changes')
      }
    }
    for (const note of area.records.notes) {
      if (note.draft) {
        add('drafts', 'arcadia', note.draft.title.trim() || untitled, note.id, undefined, 'drafts')
      }
      const confirmed = note.versions.at(-1)
      if (confirmed) {
        const reason = impacts.get(`arcadia/${note.id}`)?.message
        add(
          'decisions',
          'arcadia',
          confirmed.title,
          note.id,
          reason,
          reason ? 'impact' : changed.has(`arcadia/${note.id}`) ? 'changes' : undefined
        )
      }
    }
    for (const event of area.records.appointments) {
      add(
        'calendar',
        'calendar',
        event.title,
        event.id,
        [event.date, event.time].filter(Boolean).join(' '),
        event.date >= today ? 'schedule' : undefined
      )
    }
    for (const person of area.people) {
      add('people', 'sessions', person.name, undefined, person.agent, undefined, person.id)
    }
    // Saved titles exclude live terminal commands and chat previews.
    for (const [i, session] of area.history.entries()) {
      const detail = [session.agent, session.workspaceTitle].join(' · ')
      add('sessions', 'sessions', session.title, undefined, detail, undefined, String(i))
    }
    for (const row of area.dispatches) {
      const from = row.origin
      const label = from && (from.kind === 'tickets' ? tickets : threads).get(from.id)
      const title = [row.sender, label ?? row.directLabel].filter(Boolean).join(' · ')
      const detail = [row.agent, new Date(row.at).toLocaleString(getIntlLocale())].join(' · ')
      add(
        'dispatches',
        from && label ? from.kind : 'sessions',
        title,
        label ? from?.id : undefined,
        detail,
        undefined,
        row.token
      )
    }
    for (const file of area.files) {
      add('files', 'files', file.title, file.id)
    }
    for (const channel of byArea.get(area.id) ?? []) {
      add('channels', 'channels', `#${channel.title}`, channel.id)
    }
    for (const rule of area.records.rules) {
      add('automation', 'automation', rule.title, rule.id)
    }
    for (const app of area.apps) {
      add('app', 'app', app.title, app.id)
    }
  }
  return index
}

export function collectSections(index: IndexedEntry[], questions: Entry[], query: string) {
  const terms = normalize(query).split(/\s+/u).filter(Boolean)
  const groups = new Map<Section, Entry[]>()
  const append = (entry: Entry, key: Section) => {
    const rows = groups.get(key) ?? []
    if (!groups.has(key)) {
      groups.set(key, rows)
    }
    rows.push(entry)
  }
  const matches = (title: string) => terms.every((term) => title.includes(term))
  for (const item of questions) {
    if (matches(normalize([item.location, item.title, item.detail].join(' ')))) {
      append(item, item.section)
    }
  }
  for (const item of index) {
    if (terms.length) {
      if (item.section !== 'changes' && item.section !== 'impact' && matches(item.searchable)) {
        append(item, item.section)
      }
    } else if (item.attention) {
      append(item, item.attention)
    }
  }
  for (const section of ['overdue', 'schedule', 'calendar'] as const) {
    groups.get(section)?.sort((a, b) => (a.detail ?? '').localeCompare(b.detail ?? ''))
  }
  return groups
}

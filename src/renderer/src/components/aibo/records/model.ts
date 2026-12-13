import { noteLinkLimit } from './note-links'
import { watch } from './watch'
import type { Area } from '../area-store'
import type { RequestOrigin } from '../sessions/delegation'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { createNonSecureContextUuid as newId } from '../../../../../shared/identifiers/non-secure-context-uuid'

export { newId }
export type RecordKind = 'tickets' | 'calendar' | 'arcadia' | 'channels' | 'automation'

const id = z.string().min(1)
const title = z.string().trim().min(1)
const link = z.object({ id, title })
const date = z.iso.date()
const time = z.iso.time({ precision: -1 })
const reference = z.object({
  kind: z.enum(['channels', 'tickets']),
  id,
  title,
  quote: z.string(),
  replyCount: z.number().int().nonnegative().optional(),
  at: z.number()
})
const comment = z.object({ id, text: title, at: z.number(), author: title.optional() })
const message = comment.extend({
  file: link.extend({ areaId: id }).optional(),
  reviewReceipt: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
})
const channelsSchema = z.object({
  channels: z.array(
    link.extend({
      areaIds: z.array(id),
      threads: z.array(message.extend({ replies: z.array(message) }))
    })
  )
})

export const ticketStatuses = {
  todo: '할 일',
  doing: '진행 중',
  review: '검토',
  done: '완료'
} as const
const ticket = link.extend({
  watch: watch.optional(),
  status: z.enum(['todo', 'doing', 'review', 'done']),
  due: date.optional(),
  details: z.string(),
  owner: z.string(),
  file: link.optional(),
  source: reference.optional(),
  comments: z.array(comment)
})
export const ticketStatusOrder = ticket.shape.status.options
const appointment = link.extend({
  date,
  time: time.optional(),
  ticketId: id.optional(),
  details: z.string()
})

const noteLink = z.object({ noteId: id, version: z.number().int().positive() })
const draft = z.object({
  title: z.string(),
  body: z.string(),
  citation: z.string(),
  file: link.optional(),
  source: reference.optional(),
  links: z.array(noteLink).max(noteLinkLimit).optional()
})
const edition = draft
  .extend({ title, body: title, approvedAt: z.number() })
  .refine((d) => d.citation.trim() || d.source)
const note = z
  .object({
    id,
    draft: draft.optional(),
    standard: id.optional(),
    watch: watch.optional(),
    versions: z.array(edition)
  })
  .refine((item) => item.draft || item.versions.length > 0)
const rule = link.extend({
  enabled: z.boolean(),
  action: z.enum(['create', 'due', 'review']),
  repeat: z.enum(['daily', 'weekdays', 'weekly']),
  time,
  from: date,
  until: date.optional(),
  lastDay: date.optional()
})
const run = z.object({
  id,
  ruleId: id,
  title,
  at: z.number(),
  manual: z.boolean(),
  kind: z.enum(['tickets', 'arcadia']),
  items: z.array(link)
})
const recordsSchema = z.object({
  tickets: z.array(ticket),
  appointments: z.array(appointment),
  notes: z.array(note),
  rules: z.array(rule),
  runs: z.array(run)
})

export type FileRef = z.infer<typeof link>
export type Watch = z.infer<typeof watch>
export type Source = z.infer<typeof reference>
export type AreaRecords = z.infer<typeof recordsSchema>
export type Ticket = z.infer<typeof ticket>
export type Appointment = z.infer<typeof appointment>
export type Draft = z.infer<typeof draft>
export type Note = z.infer<typeof note>
export type Rule = z.infer<typeof rule>
export type SharedChannels = z.infer<typeof channelsSchema>
export type Message = z.infer<typeof message>
export type Channel = SharedChannels['channels'][number]
export type Thread = Channel['threads'][number]
export type RecordArea = {
  areaId: string
  title: string
  records: AreaRecords
  files?: FileRef[]
}
export type RecordsViewProps = RecordArea & {
  kind: RecordKind
  compact: boolean
  channels: SharedChannels
  onChange: (records: AreaRecords) => void
  onChannels: (channels: SharedChannels) => void
  onOpen: (kind: RecordKind, id?: string) => void
  focusId?: string
  files: FileRef[]
  onFile: (id: string) => void
  onRequest: (prompt: string, origin?: RequestOrigin) => void
  assignment?: { area: Area; worktreeId: string }
  renderDispatch?: (kind: 'channels' | 'tickets', id: string) => ReactNode
  areas?: RecordArea[]
  onAreaOpen?: (areaId: string, kind: RecordKind, id?: string) => void
  onAreaFile?: (areaId: string, id: string) => void
}

export function parseRecords(input: unknown): AreaRecords | undefined {
  return recordsSchema.safeParse(input).data
}
export function parseChannels(input: unknown): SharedChannels | undefined {
  return channelsSchema.safeParse(input).data
}
export function defaultRecords(): AreaRecords {
  return { tickets: [], appointments: [], notes: [], rules: [], runs: [] }
}
export function defaultChannels(): SharedChannels {
  return { channels: [] }
}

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
function summary({ id, title }: FileRef): FileRef {
  return { id, title }
}
export function recordContext(records: AreaRecords) {
  return {
    tickets: records.tickets.map(summary),
    calendar: records.appointments.map(summary),
    arcadia: records.notes.flatMap(({ id, versions }) => {
      const current = versions.at(-1)
      return current ? [{ id, title: current.title }] : []
    })
  }
}

export function newMessage(text: string, file?: Message['file']): Message {
  return { id: newId(), text, at: Date.now(), file }
}

export function newTicket(title: string): Ticket {
  return { id: newId(), title: title.trim(), owner: '', details: '', status: 'todo', comments: [] }
}
export function saveItem<T extends { id: string }>(all: T[], item: T): T[] {
  return [item, ...all.filter(({ id }) => id !== item.id)]
}
export function promoteDraft(item: Note, approvedAt: number): Note {
  const approved = item.draft && edition.safeParse({ ...item.draft, approvedAt }).data
  if (!approved) {
    return item
  }
  return {
    id: item.id,
    watch:
      item.watch &&
      approved.source?.kind === 'channels' &&
      item.versions.at(-1)?.source?.id === approved.source.id
        ? { ...item.watch, auto: undefined, files: undefined }
        : undefined,
    versions: [...item.versions, approved]
  }
}
export function noteTitle(item: Note): string {
  return item.draft?.title.trim() || item.versions.at(-1)?.title || '제목 없는 초안'
}
export function newDraft(): Note {
  return { id: newId(), draft: { title: '', body: '', citation: '' }, versions: [] }
}

export function sourceDraft(source: Source): Note {
  return {
    id: newId(),
    versions: [],
    draft: { title: source.title, body: source.quote, citation: '', source }
  }
}

export function runRule(records: AreaRecords, rule: Rule, now: Date, manual: boolean): AreaRecords {
  const day = localDate(now)
  const added = rule.action === 'create' ? { ...newTicket(rule.title), due: day } : undefined
  const items = added
    ? [summary(added)]
    : rule.action === 'due'
      ? records.tickets.filter((t) => t.due && t.due <= day && t.status !== 'done').map(summary)
      : records.notes.filter((n) => n.draft).map((n) => ({ id: n.id, title: noteTitle(n) }))
  const run = {
    id: newId(),
    ruleId: rule.id,
    title: rule.title,
    items,
    at: now.getTime(),
    manual,
    kind: rule.action === 'review' ? ('arcadia' as const) : ('tickets' as const)
  }
  return {
    ...records,
    tickets: added ? [added, ...records.tickets] : records.tickets,
    rules: manual
      ? records.rules
      : records.rules.map((r) => (r.id === rule.id ? { ...r, lastDay: day } : r)),
    runs: [run, ...records.runs].slice(0, 200)
  }
}

export function advanceRules(records: AreaRecords, now = new Date()): AreaRecords {
  if (!records.rules.length) {
    return records
  }
  const day = localDate(now)
  let next = records
  for (const rule of records.rules) {
    if (
      !rule.enabled ||
      rule.from > day ||
      (rule.until && rule.until < day) ||
      (rule.lastDay && rule.lastDay >= day)
    ) {
      continue
    }
    if (rule.repeat === 'weekdays' && [0, 6].includes(now.getDay())) {
      continue
    }
    if (rule.repeat === 'weekly' && new Date(`${rule.from}T12:00`).getDay() !== now.getDay()) {
      continue
    }
    if (rule.time > now.toTimeString().slice(0, 5)) {
      continue
    }
    next = runRule(next, rule, now, false)
  }
  return next
}

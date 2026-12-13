import { z } from 'zod'
import {
  approvedKnowledge,
  parseEditionKey,
  sentEdition,
  type KnowledgeEntry
} from '../knowledge/model'
import type { AreaRecords, Ticket } from './model'

export type NoteTaskSource = NonNullable<Ticket['fromNote']>
type NoteTaskResult =
  | { ok: true; records: AreaRecords; ticket: Ticket }
  | { ok: false; reason: 'stale' | 'invalid' | 'duplicate' }

const fields = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .regex(/^[^\r\n]+$/u),
  details: z.string(),
  due: z.union([z.iso.date(), z.literal('')]).optional()
})

function latestApproval(records: AreaRecords, noteId: string) {
  const notes = records.notes.filter((item) => item.id === noteId)
  return notes.length === 1 ? approvedKnowledge(notes)[0] : undefined
}

export function noteTaskSource(records: AreaRecords, noteId: string): NoteTaskSource | undefined {
  const entry = latestApproval(records, noteId)
  return entry ? { noteId, version: entry.version, key: entry.key } : undefined
}

function checkedEdition(records: AreaRecords, source: NoteTaskSource | undefined) {
  if (!source || typeof source.key !== 'string') {
    return
  }
  const identity = parseEditionKey(source.key)
  if (!identity || identity.id !== source.noteId || identity.version !== source.version) {
    return
  }
  return sentEdition(records.notes, source.key)
}

export function resolveNoteTask(
  records: AreaRecords,
  source: NoteTaskSource | undefined
): 'current' | 'previous' | 'unavailable' {
  const edition = checkedEdition(records, source)
  return !edition ? 'unavailable' : edition.current ? 'current' : 'previous'
}

// A filtered title never falls back to a draft or source excerpt.
function readingLink(records: AreaRecords, noteId: string, entry: KnowledgeEntry) {
  const note = records.notes.find((item) => item.id === noteId)
  const original = note?.versions[entry.version - 1].source?.title
  const title =
    entry.title.trim() === original?.trim()
      ? ''
      : entry.title.replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim()
  return { noteId, version: entry.version, title }
}

export function noteTaskTitle(records: AreaRecords, source: NoteTaskSource | undefined): string {
  const edition = checkedEdition(records, source)
  return source && edition ? readingLink(records, source.noteId, edition.entry).title : ''
}

export function noteTaskVersions(records: AreaRecords, source: NoteTaskSource | undefined) {
  const edition = checkedEdition(records, source)
  if (!source || !edition) {
    return
  }
  const { noteId } = source
  const latest = edition.current ? undefined : latestApproval(records, noteId)
  return {
    linked: readingLink(records, noteId, edition.entry),
    previous: !edition.current,
    latest: latest && readingLink(records, noteId, latest)
  }
}

export function noteTaskTickets(records: AreaRecords, noteId: string): Ticket[] {
  const counts = new Map<string, number>()
  for (const { id } of records.tickets) {
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  // Several follow-ups may cite one long reply. Verify its fingerprint once per edition.
  const editions = new Map<string, number>()
  return records.tickets.filter(({ id, fromNote }) => {
    if (counts.get(id) !== 1 || !fromNote || fromNote.noteId !== noteId) {
      return false
    }
    if (!editions.has(fromNote.key)) {
      const match = checkedEdition(records, fromNote)
      if (!match) {
        return false
      }
      editions.set(fromNote.key, match.entry.version)
    }
    return editions.get(fromNote.key) === fromNote.version
  })
}

function normalized(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

export function createNoteTask(
  records: AreaRecords,
  source: NoteTaskSource | undefined,
  input: z.input<typeof fields>,
  ticketId: string
): NoteTaskResult {
  if (!source || resolveNoteTask(records, source) !== 'current') {
    return { ok: false, reason: 'stale' }
  }
  const data = fields.safeParse(input).data
  if (
    !data ||
    typeof ticketId !== 'string' ||
    !ticketId ||
    ticketId !== ticketId.trim() ||
    ticketId === 'new'
  ) {
    return { ok: false, reason: 'invalid' }
  }
  const { noteId, version, key } = source
  const due = data.due || undefined
  const title = normalized(data.title)
  const details = normalized(data.details)
  const duplicate = records.tickets.some(
    (item) =>
      item.id === ticketId ||
      (item.fromNote?.noteId === noteId &&
        item.fromNote.version === version &&
        item.fromNote.key === key &&
        item.due === due &&
        normalized(item.title) === title &&
        normalized(item.details) === details)
  )
  if (duplicate) {
    return { ok: false, reason: 'duplicate' }
  }
  const ticket: Ticket = {
    id: ticketId,
    title: data.title,
    details: data.details,
    ...(due ? { due } : {}),
    owner: '',
    comments: [],
    status: 'todo',
    fromNote: { noteId, version, key }
  }
  return { ok: true, ticket, records: { ...records, tickets: [ticket, ...records.tickets] } }
}

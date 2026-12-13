import type { WorkspaceLink } from '../area-catalog'
import type { Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import type { SharedChannels } from '../records/model'
import { dispatchSchema, samePerson } from '../sessions/delegation'
import { approvedKnowledge, parseEditionKey, type KnowledgeEntry } from './model'
import { availableNotes, standardKeys } from './standards'

export type RepeatedRecord = { entry: KnowledgeEntry; dates: number[] }

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
}

function hiddenKeys(area: Area, person: Colleague): Set<string> | undefined {
  const hidden = new Set<string>()
  const hints = area.recordHints
  if (hints === undefined) {
    return hidden
  }
  if (hints?.disabled !== false || !Array.isArray(hints.hidden)) {
    return
  }
  for (const item of hints.hidden) {
    if (!validId(item?.personId) || !validId(item.key)) {
      return
    }
    if (item.personId === person.id) {
      hidden.add(item.key)
    }
  }
  return hidden
}

function sendDates(area: Area, person: Colleague, workspace: WorkspaceLink) {
  // A conflicting receipt is ambiguous even if only one of its rows matches this recipient.
  const tokens = Map.groupBy(area.dispatches, (row) => row?.token)
  const receipts = Map.groupBy(area.dispatches, (row) => row?.clientMessageId)
  const sent = new Map<string, number[]>()
  for (const raw of area.dispatches) {
    const row = dispatchSchema.safeParse(raw).data
    if (
      !row?.directLabel ||
      (row.acceptance !== undefined && row.acceptance !== 'accepted') ||
      row.origin ||
      row.groupId ||
      row.setup ||
      !row.knowledgeKeys?.length ||
      !validId(row.clientMessageId) ||
      receipts.get(row.clientMessageId)?.length !== 1 ||
      tokens.get(row.token)?.length !== 1 ||
      row.personId !== person.id ||
      row.sender !== person.name ||
      row.agent !== person.agent ||
      (row.host ?? 'local') !== workspace.host ||
      row.worktreeId !== workspace.id ||
      !validId(row.sessionId) ||
      !validId(row.tabId) ||
      row.at <= 0 ||
      new Date(row.at).getTime() !== row.at
    ) {
      continue
    }
    for (const key of new Set(row.knowledgeKeys)) {
      const dates = sent.get(key) ?? []
      dates.push(row.at)
      sent.set(key, dates)
    }
  }
  return sent
}

export function repeatedRecords(
  area: Area,
  person: Colleague,
  channels: SharedChannels,
  workspace: WorkspaceLink
): RepeatedRecord[] {
  if (
    area?.archived !== false ||
    !validId(area.id) ||
    !validId(person?.id) ||
    !validId(workspace?.host) ||
    !validId(workspace.id) ||
    !validId(workspace.key) ||
    !validId(workspace.projectId) ||
    area.binding !== workspace.key ||
    area.projectId !== workspace.projectId ||
    area.instance !== workspace.instance ||
    !Array.isArray(area.records?.notes) ||
    !Array.isArray(channels?.channels) ||
    !Array.isArray(area.people) ||
    !Array.isArray(area.dispatches) ||
    area.dispatches.length > 60 ||
    area.dispatches.length < 2
  ) {
    return []
  }
  const members = area.people.filter((member) => member?.id === person.id)
  const hidden = hiddenKeys(area, person)
  if (!hidden || members.length !== 1 || !samePerson(members[0], person)) {
    return []
  }
  const sent = sendDates(area, person, workspace)
  const candidates = new Set<string>()
  for (const [key, dates] of sent) {
    if (dates.length >= 2 && !hidden.has(key)) {
      const id = parseEditionKey(key)?.id
      if (id) {
        candidates.add(id)
      }
    }
  }
  if (!candidates.size) {
    return []
  }
  // Retain every note with a candidate ID until availableNotes rejects ambiguous matches.
  const notes = availableNotes(
    area.records.notes.filter((note) => candidates.has(note.id)),
    channels
  )
  const pinned = notes.filter((note) => note.standard)
  const standards = new Set(standardKeys(pinned, channels))
  const repeated: RepeatedRecord[] = []
  for (const entry of approvedKnowledge(notes)) {
    const dates = sent.get(entry.key)
    if (dates && dates.length >= 2 && !hidden.has(entry.key) && !standards.has(entry.key)) {
      repeated.push({ entry, dates: dates.sort((a, b) => b - a) })
    }
  }
  return repeated.sort((a, b) => b.dates[0] - a.dates[0] || b.dates.length - a.dates.length)
}

import type { EventDraft } from './schedule'

export const calendarImportLifetime = 10 * 60 * 1000
export const calendarImportMaximum = 500
export const calendarConflictDays = 93

interface Label {
  id: string
  title: string
  line: number
}
export interface ExcludedEvent extends Label {
  kind: 'invalid' | 'duplicate'
  reason: string
}
export interface ImportEvent extends Label {
  kind: 'event'
  day: string
  time: string
  zone: string
  start: number
  end: number
  allDay: boolean
  repeat: EventDraft['repeat']
  until?: string
  skipped: string[]
  notes: string
  guidance: string[]
  existing: number
  firstOverlap?: number
  related: string[]
}
export type ImportItem = ImportEvent | ExcludedEvent
export interface CalendarPreview {
  token: string
  expires: number
  owner: string
  zone: string
  items: ImportItem[]
}
export interface ImportSelection {
  token: string
  selected: string[]
  notes: boolean
  reviewed: boolean
  allowOverlap: boolean
  approved: boolean
}
export interface ImportResult {
  saved: number
  day: string
}

export function overlap(item: ImportEvent, selected?: ReadonlySet<string>) {
  return item.existing > 0 || item.related.some((id) => !selected || selected.has(id))
}
export function needsReview(item: ImportEvent, zone: string) {
  return item.repeat !== 'none' || item.guidance.length > 0 || (!item.allDay && item.zone !== zone)
}

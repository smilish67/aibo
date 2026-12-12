import type { FileRef } from './domain'
import type { Hit, Source } from './guide'

export const evidenceLimit = 8
export type EvidenceItem = {
  query: string
  source: Source
  id: string
  message?: string
}
export type EvidencePreview = {
  token: string
  expires: number
  body: string
  hits: Hit[]
}
export type EvidenceResult = {
  file: FileRef
  hits: Hit[]
}

/** Search results are locators. Main resolves their visibility again at both steps. */
export function canCite(hit: Hit): boolean {
  switch (hit.source) {
    case 'chats':
      return !!hit.message
    case 'files':
      return (
        !!hit.file &&
        hit.file.id === hit.id &&
        ['text', 'table', 'pdf', 'document'].includes(hit.file.kind)
      )
    case 'tasks':
    case 'knowledge':
    case 'team':
    case 'focus':
    case 'activity':
    case 'schedule':
      return true
    default:
      return false
  }
}

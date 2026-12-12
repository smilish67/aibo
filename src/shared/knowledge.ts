export const KNOWLEDGE_TITLE = 120
export const KNOWLEDGE_BODY = 36_000
export const WIKI_EDIT_LIMIT = 60_000
export const MAKARA_PORT = 18765
export const noteKinds = {
  note: '노트',
  decision: '결정',
  evidence: '출처·근거',
  memory: '기억',
  bookmark: '북마크'
} as const
export const noteStates = {
  unsure: '미확인',
  observed: '관찰',
  inferred: '추론',
  confirmed: '직접 확인'
} as const
export type NoteKind = keyof typeof noteKinds
export type NoteState = keyof typeof noteStates
export type NoteDraft = {
  title: string
  body: string
  project: string
  kind: NoteKind
  state: NoteState
  reason: string
  source: string
  pinned: boolean
  private: boolean
}
export type NoteHit = { id: string; title: string; excerpt: string; revision?: number }
export type NoteCard = Omit<NoteDraft, 'body' | 'source' | 'reason'> &
  NoteHit & {
    revision: number
    created: number
    updated: number
    trashed: boolean
  }
export type LocalNote = NoteDraft & NoteCard
export type NoteList = { items: NoteCard[]; total: number; projects: string[] }
export type NoteRevision = { revision: number; updated: number; title: string }
export function newDraft(): NoteDraft {
  return {
    title: '',
    body: '',
    project: '',
    kind: 'note',
    state: 'unsure',
    reason: '',
    source: '',
    pinned: false,
    private: false
  }
}

export const wikiKinds = {
  fact: '사실',
  interest: '관심',
  goal: '목표',
  inference: '추론',
  state: '진행 상황',
  decision: '결정',
  preference: '선호'
} as const
export const wikiStates = {
  observed: '관찰',
  user_confirmed: '사용자 확인',
  unverified: '미확인'
} as const
export interface ConnectedWiki {
  connected: true
  sessionId: string
  identity: string
  provider: string
  scopes: string[]
  scope: string
  allowEdit: boolean
  memoryEnabled: boolean
}
export type WikiConnection = { connected: false } | ConnectedWiki
export interface WikiCard {
  scope: string
  key: string
  title: string
  excerpt: string
  modified: string
  kind: keyof typeof wikiKinds
  confirmation: keyof typeof wikiStates
  stale: boolean
  corrected: boolean
  truncated: boolean
}
export type WikiList = { items: WikiCard[]; truncated: boolean }
export type WikiDocument = WikiCard & {
  version: string
  body: string
  sources: string[]
  reason: string
  occurred: string
  uttered: string
  recorded: string
}
export type WikiSource = {
  id: string
  text: string
  recorded: string
  occurred: string
  uttered: string
  truncated: boolean
}
export type WikiReview = { reviewId: string; before: WikiDocument; after: string; reason: string }
export const scopeLabel = (scope: string) =>
  scope === 'me' ? '개인' : scope.replace(/^projects\//, '')

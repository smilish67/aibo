import { create } from 'zustand'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import type { Colleague } from '../colleagues/model'
import type { FolderRequest } from './folder-request'

export type ModelReview = {
  status: 'saving' | 'saved' | 'unconfirmed'
  previous: Pick<Colleague, 'agent' | 'chatModel'>
  hadRecords: boolean
  removedPaths: boolean
}

export type Draft = {
  // Preserve the need to choose the conversation even if the request is closed and reopened.
  afterEdit?: ModelReview
  folder?: FolderRequest
  recipientKey?: string
  id: string
  text: string
  fromCompanion: boolean
  fromSetup?: boolean
}
type Guide = { profileId?: string; active?: string; drafts: Draft[]; pending: boolean }

const maxDrafts = 6
export const useGuide = create<Guide>(() => ({ drafts: [], pending: false }))

// Text can change while storage flushes. Settle only this edit, even for the same recipient.
export function finishModelReview(
  profileId: string,
  id: string,
  recipientKey: string,
  review: ModelReview,
  saved: boolean
): void {
  useGuide.setState((state) => {
    const draft = state.drafts.find((item) => item.id === id)
    if (
      state.profileId !== profileId ||
      draft?.recipientKey !== recipientKey ||
      draft.afterEdit !== review
    ) {
      return state
    }
    const afterEdit: ModelReview = { ...review, status: saved ? 'saved' : 'unconfirmed' }
    return {
      drafts: state.drafts.map((item) => (item === draft ? { ...item, afterEdit } : item))
    }
  })
}

export function beginGuide(profileId: string, source?: string): void {
  const state = useGuide.getState()
  if (state.profileId !== profileId || state.pending || state.active) {
    return
  }
  const first = source ? state.drafts.find((row) => row.id === source) : state.drafts[0]
  if (source && !first) {
    return
  }
  const draft = first ?? { id: createNonSecureContextUuid(), text: '', fromCompanion: false }
  useGuide.setState({ active: draft.id, drafts: first ? state.drafts : [draft, ...state.drafts] })
}

export function addressGuide(
  profileId: string,
  recipientKey: string,
  source?: FolderRequest | { setupTask: string }
): boolean {
  const state = useGuide.getState()
  if (state.profileId !== profileId || state.pending || state.active) {
    return false
  }
  const seed =
    source && 'setupTask' in source
      ? { text: source.setupTask, fromSetup: true }
      : { text: '', folder: source }
  if (seed.fromSetup && (!seed.text.trim() || seed.text.length > maxDraftLength)) {
    return false
  }
  const prior =
    !source &&
    state.drafts.find(
      (d) => !d.folder && !d.fromCompanion && !d.fromSetup && d.recipientKey === recipientKey
    )
  if (prior) {
    beginGuide(profileId, prior.id)
    return true
  }
  if (state.drafts.length >= maxDrafts) {
    return false
  }
  const draft = {
    id: createNonSecureContextUuid(),
    recipientKey,
    fromCompanion: false,
    ...seed
  }
  useGuide.setState({ active: draft.id, drafts: [...state.drafts, draft] })
  return true
}

export function offerRequest(profileId: string, text: string) {
  const state = useGuide.getState()
  if (
    state.profileId !== profileId ||
    !text.trim() ||
    text.length > maxDraftLength ||
    state.drafts.some((draft) => draft.fromCompanion && draft.text === text)
  ) {
    return
  }
  if (state.drafts.length >= maxDrafts) {
    return 'full'
  }
  const draft = { id: createNonSecureContextUuid(), text, fromCompanion: true }
  useGuide.setState({ drafts: [...state.drafts, draft] })
  return draft.id
}

export function reviseRequest(id: string, text: string) {
  useGuide.setState((s) =>
    s.active === id && !s.pending
      ? { drafts: s.drafts.map((d) => (d.id === id ? { ...d, text } : d)) }
      : s
  )
}

export function closeGuide(remove = false) {
  useGuide.setState((s) =>
    s.pending
      ? s
      : {
          drafts: s.drafts.filter((d) => d.id !== s.active || (!remove && d.text.trim())),
          active: undefined
        }
  )
}

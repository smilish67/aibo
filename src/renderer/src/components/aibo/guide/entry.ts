import { create } from 'zustand'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import type { FolderRequest } from './folder-request'

type Draft = {
  folder?: FolderRequest
  recipientKey?: string
  id: string
  text: string
  fromCompanion: boolean
}
type Guide = { profileId?: string; active?: string; drafts: Draft[]; pending: boolean }

export const useGuide = create<Guide>(() => ({ drafts: [], pending: false }))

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
  folder?: FolderRequest
): boolean {
  const state = useGuide.getState()
  if (state.profileId !== profileId || state.pending || state.active) {
    return false
  }
  const prior =
    !folder &&
    state.drafts.find((d) => !d.folder && d.recipientKey === recipientKey && !d.fromCompanion)
  if (prior) {
    beginGuide(profileId, prior.id)
    return true
  }
  if (state.drafts.length >= 6) {
    return false
  }
  const draft = {
    id: createNonSecureContextUuid(),
    recipientKey,
    text: '',
    fromCompanion: false,
    folder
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
  if (state.drafts.length >= 6) {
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

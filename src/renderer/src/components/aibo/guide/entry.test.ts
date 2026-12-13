import { expect, it } from 'vitest'
import { finishModelReview, reviseRequest, useGuide, type ModelReview } from './entry'

it('ignores a late confirmation for the same colleague and keeps edits made during a failed write', () => {
  const previous = useGuide.getState()
  const review: ModelReview = {
    status: 'saving',
    previous: { agent: 'codex', chatModel: 'v1' },
    hadRecords: true,
    removedPaths: false
  }
  const draft = {
    id: 'request',
    recipientKey: 'reviewer',
    text: 'first',
    fromCompanion: true,
    afterEdit: review
  }
  try {
    useGuide.setState({ profileId: 'profile', active: draft.id, drafts: [draft], pending: false })
    reviseRequest(draft.id, 'revised')
    finishModelReview('profile', draft.id, draft.recipientKey, { ...review }, true)
    expect(useGuide.getState().drafts[0].afterEdit?.status).toBe('saving')
    finishModelReview('profile', draft.id, draft.recipientKey, review, false)
    finishModelReview('profile', draft.id, draft.recipientKey, review, true)
    expect(useGuide.getState().drafts[0]).toMatchObject({
      text: 'revised',
      afterEdit: { status: 'unconfirmed', hadRecords: true }
    })
  } finally {
    useGuide.setState(previous, true)
  }
})

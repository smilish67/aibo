import { expect, it } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { requestAcceptance } from './request-acceptance'

const send: AgentJournalSubmission = {
  clientMessageId: 'message',
  fence: 7,
  payloadFingerprint: 'hash',
  dispatchState: 'accepted',
  providerItemId: 'provider-echo',
  reason: null,
  submittedAt: 10,
  resolvedAt: 11,
  submittedSequence: 40,
  source: { kind: 'user' }
}
const prior = { ...send, clientMessageId: 'old', providerItemId: 'old-echo', submittedSequence: 2 }
const user: AgentJournalRenderItem = {
  itemId: 'orca:message',
  revision: 1,
  sequence: 40,
  observedAt: 11,
  body: { kind: 'message', role: 'user', blocks: [] }
}
const tail: Parameters<typeof requestAcceptance>[0] = {
  sessionId: 'chat',
  direction: 'tail',
  fence: 7,
  hasNewer: false,
  removedItemIds: [],
  items: [user],
  submissions: [send, prior]
}

it('can acknowledge a new turn before any assistant response arrives', () => {
  expect(requestAcceptance(tail, 'chat', 'message')).toBe('accepted')
  expect(requestAcceptance(tail, 'chat', 'old')).toBe('unconfirmed')
})

it('never uses a previous success to confirm the latest recorded send', () => {
  for (const dispatchState of ['pending', 'unknown', 'rejected'] as const) {
    const current = { ...send, dispatchState, providerItemId: null, resolvedAt: null }
    const page = { ...tail, submissions: [prior, current] }
    expect(requestAcceptance(page, 'chat', 'message')).toBe(
      dispatchState === 'unknown' ? 'unconfirmed' : dispatchState
    )
    expect(requestAcceptance(page, 'chat', 'old')).toBe('unconfirmed')
  }
})

it('waits across provider startup without acknowledging the previous owner', () => {
  const current = { ...tail, fence: 8 }
  const pending = { ...send, dispatchState: 'pending' as const, providerItemId: null }
  const refused = { ...pending, dispatchState: 'rejected' as const, keptAsQueuedMessageId: 'held' }
  expect(requestAcceptance({ ...current, submissions: [pending] }, 'chat', 'message')).toBe(
    'pending'
  )
  expect(requestAcceptance({ ...current, submissions: [refused] }, 'chat', 'message')).toBe(
    'rejected'
  )
  expect(requestAcceptance(current, 'chat', 'message')).toBe('unconfirmed')
  const accepted = { ...send, fence: 8 }
  expect(requestAcceptance({ ...current, submissions: [accepted] }, 'chat', 'message')).toBe(
    'accepted'
  )
  expect(requestAcceptance({ ...tail, submissions: [accepted] }, 'chat', 'message')).toBe(
    'unconfirmed'
  )
})

it('refuses mismatched, partial, ambiguous or superseded receipts', () => {
  expect(requestAcceptance(tail, 'other', 'message')).toBe('unconfirmed')
  expect(requestAcceptance(tail, 'chat', null)).toBe('unconfirmed')
  for (const page of [
    { ...tail, hasNewer: true },
    { ...tail, fence: 9 },
    { ...tail, items: [] },
    { ...tail, items: [user, { ...user, itemId: 'orca:new' }] },
    { ...tail, items: [{ ...user, agentId: 'worker' }] },
    { ...tail, submissions: [send, send] },
    { ...tail, submissions: [{ ...prior, submittedSequence: 41 }, send] },
    { ...tail, submissions: [{ ...prior, providerItemId: send.providerItemId }, send] }
  ]) {
    expect(requestAcceptance(page, 'chat', 'message')).toBe('unconfirmed')
  }
})

it('requires live user acceptance, excluding recovered, queued and agent-authored entries', () => {
  for (const patch of [
    { recovered: true as const },
    { providerItemId: null },
    { queuedMessageId: 'queued' },
    { keptAsQueuedMessageId: 'held' },
    { source: { kind: 'agent' } },
    { origin: 'host' as const }
  ]) {
    const page = { ...tail, submissions: [{ ...send, ...patch }] }
    expect(requestAcceptance(page, 'chat', 'message')).toBe('unconfirmed')
  }
})

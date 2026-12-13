import type { AgentSessionHistoryPage } from '../../../../../shared/agent-session/agent-session-wire'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { namesAgentJournalProducer } from '../../../../../shared/agent-session/journal/agent-session-journal-producer'

type Tail = Pick<
  AgentSessionHistoryPage,
  'sessionId' | 'direction' | 'hasNewer' | 'removedItemIds' | 'items' | 'submissions' | 'fence'
>
type Outcome = 'accepted' | 'pending' | 'rejected' | 'unconfirmed'

// The caller verifies the owning tab, profile and host before and after the tail read.
export function requestAcceptance(
  page: Tail,
  sessionId: string,
  clientMessageId?: string | null
): Outcome {
  if (
    !sessionId ||
    !clientMessageId?.trim() ||
    page.sessionId !== sessionId ||
    page.direction !== 'tail' ||
    page.hasNewer !== false ||
    page.removedItemIds.length
  ) {
    return 'unconfirmed'
  }
  const matches = page.submissions.filter((entry) => entry.clientMessageId === clientMessageId)
  const [send] = matches
  if (
    matches.length !== 1 ||
    !send ||
    send.recovered ||
    send.queuedMessageId ||
    send.origin === 'host' ||
    (send.source && send.source.kind !== 'user') ||
    (page.fence !== undefined && send.fence > page.fence)
  ) {
    return 'unconfirmed'
  }
  if (send.dispatchState === 'rejected') {
    return 'rejected'
  }
  if (send.keptAsQueuedMessageId) {
    return 'unconfirmed'
  }
  const sequence = send.submittedSequence
  if (
    sequence === undefined ||
    !Number.isSafeInteger(sequence) ||
    page.submissions.some(
      (other) =>
        other !== send &&
        (other.submittedSequence === undefined ||
          other.submittedSequence >= sequence ||
          other.dispatchState === 'pending' ||
          other.dispatchState === 'unknown' ||
          (!!send.providerItemId && other.providerItemId === send.providerItemId))
    )
  ) {
    return 'unconfirmed'
  }
  if (send.dispatchState === 'pending') {
    return 'pending'
  }
  // Starting a provider can advance the live fence before the pending admission
  // gets its echo. Only the resolved acceptance must match the live owner.
  if (
    send.dispatchState !== 'accepted' ||
    !send.providerItemId ||
    send.answeredInTurn ||
    (page.fence !== undefined && page.fence !== send.fence)
  ) {
    return 'unconfirmed'
  }

  const key = agentJournalSubmissionKey(clientMessageId)
  const user = page.items.findLast(
    (item) =>
      !namesAgentJournalProducer(item) && item.body.kind === 'message' && item.body.role === 'user'
  )
  if (
    !user ||
    user.recovered ||
    user.itemId !== key ||
    page.items.filter((item) => item.itemId === key).length !== 1 ||
    user.body.kind !== 'message' ||
    user.body.from ||
    user.body.origin ||
    user.body.command ||
    user.body.sentAs
  ) {
    return 'unconfirmed'
  }
  return 'accepted'
}

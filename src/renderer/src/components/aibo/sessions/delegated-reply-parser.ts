import type { AgentSessionHistoryPage } from '../../../../../shared/agent-session/agent-session-wire'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { namesAgentJournalProducer } from '../../../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { assistantProse } from '../../../../../shared/agent-session/requests/structured-agent-session-assistant-prose'
import { SessionProblem } from './session-html'

const unverified = '이 요청에 대한 답변인지 확인할 수 없습니다. 원본 채팅을 확인하세요.'
const incomplete = '전체 답변을 읽지 못했습니다. 원본 채팅을 확인하세요.'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function verifiedText(row: AgentJournalRenderItem, role: 'user' | 'assistant'): string {
  const { body } = row
  if (
    row.shortened ||
    row.recovered ||
    namesAgentJournalProducer(row) ||
    body.kind !== 'message' ||
    body.role !== role ||
    (body.state !== undefined && body.state !== 'completed') ||
    body.from ||
    body.origin ||
    body.command ||
    body.sentAs ||
    !body.blocks.every(
      (block) =>
        block.type === 'text' &&
        typeof block.text === 'string' &&
        !block.failure &&
        !block.orcaStop &&
        !block.providerFrame &&
        !block.liveRetryShown
    )
  ) {
    throw new SessionProblem(incomplete)
  }
  const text = assistantProse(body.blocks).trim()
  if (!text) {
    throw new SessionProblem(incomplete)
  }
  return text
}

function validateOpener(
  page: AgentSessionHistoryPage,
  user: AgentJournalRenderItem,
  token: string,
  clientMessageId?: string | null
): string {
  const latest = page.latestTurn
  const marker = `[[aibo:${token}]]`
  const prompt = verifiedText(user, 'user')
  if (
    !latest ||
    !uuid.test(token) ||
    (clientMessageId === undefined
      ? !prompt.endsWith(`\n${marker}`) ||
        prompt.indexOf('[[aibo:') !== prompt.lastIndexOf('[[aibo:')
      : !clientMessageId || agentJournalSubmissionKey(clientMessageId) !== user.itemId) ||
    (user.turnScope?.kind !== 'thread' &&
      !(user.turnScope?.kind === 'turn' && user.turnScope.turnItemId === latest.itemId))
  ) {
    throw new SessionProblem(unverified)
  }

  // The provider can name its own echo as opener. Orca folds it onto the submission row.
  const sends = page.submissions.filter(
    (send) => agentJournalSubmissionKey(send.clientMessageId) === user.itemId
  )
  const [send] = sends
  if (
    sends.length !== 1 ||
    !send ||
    (clientMessageId !== undefined && send.clientMessageId !== clientMessageId) ||
    send.dispatchState !== 'accepted' ||
    send.recovered ||
    !send.providerItemId ||
    send.answeredInTurn ||
    send.origin === 'host' ||
    (send.source && send.source.kind !== 'user') ||
    (latest.turn.userItemId !== user.itemId && latest.turn.userItemId !== send.providerItemId) ||
    page.submissions.some(
      (other) =>
        other !== send &&
        (other.providerItemId === send.providerItemId ||
          other.answeredInTurn?.turnItemId === latest.itemId ||
          other.dispatchState === 'pending' ||
          other.dispatchState === 'unknown' ||
          (other.submittedSequence !== undefined && other.submittedSequence > user.sequence))
    )
  ) {
    throw new SessionProblem(unverified)
  }
  return send.payloadFingerprint
}

export function delegatedReplyText(
  page: AgentSessionHistoryPage,
  token: string,
  clientMessageId?: string | null
): string {
  return delegatedReplyReceipt(page, token, clientMessageId).text
}

export function delegatedReplyReceipt(
  page: AgentSessionHistoryPage,
  token: string,
  clientMessageId?: string | null
) {
  const latest = page.latestTurn
  if (
    page.working !== false ||
    page.hasNewer !== false ||
    (page.queuedMessages !== null &&
      (!Array.isArray(page.queuedMessages) || page.queuedMessages.length !== 0)) ||
    page.nextQueuedMessageId != null ||
    page.actionablePromptIds?.length ||
    latest?.turn.state === 'running'
  ) {
    throw new SessionProblem('진행 중이거나 대기 중인 요청이 있습니다. 원본 채팅을 확인하세요.')
  }
  if (
    page.direction !== 'tail' ||
    page.removedItemIds.length ||
    !latest?.itemId ||
    !latest.turn.turnId ||
    !latest.turn.userItemId ||
    latest.turn.state !== 'completed' ||
    readAgentJournalTurnOutcome(latest.turn) !== 'success' ||
    latest.turn.steered ||
    latest.turn.originTurnItemId !== undefined
  ) {
    throw new SessionProblem('마지막 요청이 완료되지 않았습니다. 원본 채팅을 확인하세요.')
  }

  const rows = page.items.filter((row) => !namesAgentJournalProducer(row))
  const user = rows.findLast((row) => row.body.kind === 'message' && row.body.role === 'user')
  const reply = rows.findLast((row) => row.body.kind === 'message' && row.body.role === 'assistant')
  const record = rows.findLast((row) => readAgentJournalTurn(row.body) !== null)
  const turn = readAgentJournalTurn(record?.body)
  if (
    !user ||
    !record ||
    !reply ||
    !turn ||
    record.itemId !== latest.itemId ||
    record.turnScope?.kind !== 'thread' ||
    record.shortened ||
    record.recovered ||
    turn.turnId !== latest.turn.turnId ||
    turn.userItemId !== latest.turn.userItemId ||
    turn.state !== 'completed' ||
    readAgentJournalTurnOutcome(turn) !== 'success' ||
    turn.steered ||
    turn.originTurnItemId !== undefined ||
    reply.turnScope?.kind !== 'turn' ||
    reply.turnScope.turnItemId !== latest.itemId ||
    !precedes(user, reply) ||
    !precedes(user, record) ||
    rows.some((row, index) => index > 0 && precedes(row, rows[index - 1])) ||
    new Set(page.items.map((row) => row.itemId)).size !== page.items.length
  ) {
    throw new SessionProblem(unverified)
  }
  const payload = validateOpener(page, user, token, clientMessageId)
  for (const row of rows) {
    if (row === user || row.body.kind !== 'message' || row.body.role !== 'user') {
      continue
    }
    if (
      !precedes(row, user) ||
      (row.turnScope?.kind === 'turn' && row.turnScope.turnItemId === latest.itemId) ||
      row.body.blocks.some(
        (block) => block.type === 'text' && block.text.includes(`[[aibo:${token}]]`)
      )
    ) {
      throw new SessionProblem(unverified)
    }
  }
  return {
    text: verifiedText(reply, 'assistant'),
    receipt: JSON.stringify([
      page.epoch,
      payload,
      user.itemId,
      user.revision,
      latest.itemId,
      turn.turnId,
      turn.userItemId,
      record.revision,
      reply.itemId,
      reply.revision
    ])
  }
}

function precedes(first: AgentJournalRenderItem, second: AgentJournalRenderItem): boolean {
  return (
    first.sequence < second.sequence ||
    (first.sequence === second.sequence && (first.sequenceIndex ?? 0) < (second.sequenceIndex ?? 0))
  )
}

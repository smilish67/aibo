import type { AgentSessionHistoryPage } from '../../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { companionHtml } from '../../../../../shared/aibo/companion'

export class SessionProblem extends Error {}
export class ModelUnavailable extends SessionProblem {}

export function latestReply(page: AgentSessionHistoryPage): AgentJournalRenderItem {
  const latest = page.latestTurn
  if (
    page.working ||
    page.hasNewer ||
    page.queuedMessages?.length ||
    latest?.turn.state === 'running'
  ) {
    throw new SessionProblem('답변이 끝나면 HTML을 가져올 수 있습니다.')
  }
  if (
    latest &&
    (latest.turn.state !== 'completed' ||
      (latest.turn.outcome && latest.turn.outcome !== 'success'))
  ) {
    throw new SessionProblem('마지막 요청이 완료되지 않았습니다. 원본 채팅을 확인하세요.')
  }
  // A newer request must never pick up the previous turn's HTML, or a worker's example.
  const item = page.items.findLast(
    (row) =>
      !row.agentId &&
      row.body.kind === 'message' &&
      (row.body.role === 'user' || row.body.role === 'assistant')
  )
  if (
    !item ||
    item.body.kind !== 'message' ||
    item.body.role !== 'assistant' ||
    (latest && item.turnScope?.kind === 'turn' && item.turnScope.turnItemId !== latest.itemId)
  ) {
    throw new SessionProblem('마지막 요청에 대한 답변을 찾을 수 없습니다.')
  }
  return item
}

export function replyHtml(item: AgentJournalRenderItem): string {
  const { body } = item
  if (
    item.shortened ||
    item.agentId ||
    body.kind !== 'message' ||
    body.role !== 'assistant' ||
    body.state === 'running'
  ) {
    throw new SessionProblem('전체 답변을 읽지 못했습니다. 원본 채팅을 확인하세요.')
  }
  const text = body.blocks
    .flatMap((block) => (block.type === 'text' ? block.text : []))
    .join('')
    .trim()
  const html = companionHtml(text)
  if (!html) {
    throw new SessionProblem(
      '마지막 답변에서 HTML을 가져올 수 없습니다. 512 KiB 이하의 완전한 HTML 문서 한 개를 요청하세요.'
    )
  }
  return html
}

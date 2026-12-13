import { useAppStore } from '@/store'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import {
  executionHostIdForStructuredTarget,
  sameStructuredAgentSessionOwnerInputs,
  structuredAgentSessionTargetForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  type AgentSessionHistoryResult
} from '../../../../../shared/agent-session/agent-session-wire'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { currentSessionTab } from './area-session-tabs'
import { delegatedReplyReceipt } from './delegated-reply-parser'
import { SessionProblem } from './session-html'

const changed = '채팅 연결이 변경되었습니다. 세션을 다시 선택하세요.'

function owner(tab: Tab) {
  const state = useAppStore.getState()
  const current = currentSessionTab(tab.worktreeId, tab.id)
  if (
    tab.contentType !== 'agent-session' ||
    !tab.entityId ||
    current?.contentType !== 'agent-session' ||
    current.entityId !== tab.entityId ||
    current.createdAt !== tab.createdAt ||
    current.executionHostId !== tab.executionHostId ||
    current.agentSessionAgent !== tab.agentSessionAgent ||
    state.unifiedTabsByWorktree[tab.worktreeId]?.some(
      (other) =>
        other.id !== tab.id &&
        other.contentType === 'agent-session' &&
        other.entityId === tab.entityId
    )
  ) {
    throw new SessionProblem('이 작업 공간에서 원본 채팅을 찾을 수 없습니다.')
  }
  const target = structuredAgentSessionTargetForTab(state, current)
  if (!target) {
    throw new SessionProblem(changed)
  }
  const pairing =
    target.kind === 'environment' ? getRuntimeEnvironmentRevision(target.environmentId) : undefined
  if (target.kind === 'environment' && pairing === undefined) {
    throw new SessionProblem(changed)
  }
  return { target, host: executionHostIdForStructuredTarget(target), pairing }
}

export async function readDelegatedReply(
  tab: Tab,
  token: string,
  signal: AbortSignal,
  clientMessageId?: string | null
): Promise<string> {
  return (await readDelegatedReplyReceipt(tab, token, signal, clientMessageId)).text
}

export async function readDelegatedReplyReceipt(
  tab: Tab,
  token: string,
  signal: AbortSignal,
  clientMessageId?: string | null
) {
  const source = { ...tab }
  const { target, host, pairing } = owner(source)
  const invalidated = new AbortController()
  const assertOwner = () => {
    if (signal.aborted) {
      throw new SessionProblem('답변 가져오기가 취소되었습니다.')
    }
    const current = owner(source)
    if (invalidated.signal.aborted || current.host !== host || current.pairing !== pairing) {
      throw new SessionProblem(changed)
    }
  }

  // A tab can close and be restored under the same id before the read returns.
  const stop = useAppStore.subscribe((state, previous) => {
    if (state.activeWorkspaceKey !== previous.activeWorkspaceKey) {
      invalidated.abort()
    } else if (
      state.unifiedTabsByWorktree[source.worktreeId] !==
        previous.unifiedTabsByWorktree[source.worktreeId] ||
      !sameStructuredAgentSessionOwnerInputs(state, previous)
    ) {
      try {
        assertOwner()
      } catch {
        invalidated.abort()
      }
    }
  })
  try {
    assertOwner()
    const history = await callStructuredAgentSession<AgentSessionHistoryResult>(
      target,
      'agentSession.history',
      { sessionId: source.entityId, direction: 'tail', limit: AGENT_SESSION_HISTORY_MAX_LIMIT },
      {
        beforeSend: assertOwner,
        expectedEnvironmentPairingRevision: pairing,
        signal: AbortSignal.any([signal, invalidated.signal])
      }
    )
    assertOwner()
    if (!history.ok || history.page.sessionId !== source.entityId) {
      throw new SessionProblem('채팅 기록을 가져오지 못했습니다.')
    }
    const reply = delegatedReplyReceipt(history.page, token, clientMessageId)
    return { text: reply.text, receipt: JSON.stringify([host, pairing, reply.receipt]) }
  } catch (error) {
    if (invalidated.signal.aborted || signal.aborted) {
      throw new SessionProblem(signal.aborted ? '답변 가져오기가 취소되었습니다.' : changed)
    }
    if (error instanceof SessionProblem) {
      throw error
    }
    throw new SessionProblem('채팅 기록을 가져오지 못했습니다.')
  } finally {
    stop()
  }
}

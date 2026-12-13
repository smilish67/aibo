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
  type AgentSessionHistoryPage,
  type AgentSessionHistoryResult
} from '../../../../../shared/agent-session/agent-session-wire'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { currentSessionTab } from './area-session-tabs'
import { delegatedReplyReceipt } from './delegated-reply-parser'
import type { Dispatch } from './delegation'
import { requestAcceptance } from './request-acceptance'
import { SessionProblem } from './session-html'

const changed = '채팅 연결이 변경되었습니다. 세션을 다시 선택하세요.'
type RequestLookup = () => Tab | undefined

function owner(tab: Tab, requestLookup?: RequestLookup) {
  const state = useAppStore.getState()
  const current = requestLookup ? requestLookup() : currentSessionTab(tab.worktreeId, tab.id)
  if (
    tab.contentType !== 'agent-session' ||
    !tab.entityId ||
    current?.contentType !== 'agent-session' ||
    current.id !== tab.id ||
    current.worktreeId !== tab.worktreeId ||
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
  return withChatHistory(tab, signal, async (read, host, pairing) => {
    const page = await read(AGENT_SESSION_HISTORY_MAX_LIMIT)
    const reply = delegatedReplyReceipt(page, token, clientMessageId)
    return { text: reply.text, receipt: JSON.stringify([host, pairing, reply.receipt]) }
  })
}

// A background request can reveal the provider acknowledgement only.
export async function readRequestAcceptance(
  lookup: RequestLookup,
  clientMessageId: string,
  signal: AbortSignal
): Promise<NonNullable<Dispatch['acceptance']>> {
  const tab = lookup()
  if (!tab) {
    return 'unconfirmed'
  }
  const sessionId = tab.entityId
  return withChatHistory(
    tab,
    signal,
    async (read) => {
      let epoch: string | undefined
      let fence: number | undefined
      for (const ms of [0, 125, 275, 550, 1000, 1600, 1800]) {
        if (ms) {
          await new Promise<void>((resolve) => setTimeout(resolve, ms))
        }
        const page = await read(16)
        if (
          (epoch !== undefined && page.epoch !== epoch) ||
          (fence !== undefined && (page.fence === undefined || page.fence < fence))
        ) {
          return 'unconfirmed'
        }
        epoch = page.epoch
        fence = page.fence
        const status = requestAcceptance(page, sessionId, clientMessageId)
        if (status !== 'pending') {
          return status
        }
      }
      return 'unconfirmed'
    },
    lookup
  )
}

async function withChatHistory<T>(
  tab: Tab,
  signal: AbortSignal,
  inspect: (
    read: (limit: number) => Promise<AgentSessionHistoryPage>,
    host: ReturnType<typeof owner>['host'],
    pairing: ReturnType<typeof owner>['pairing']
  ) => Promise<T>,
  requestLookup?: RequestLookup
) {
  const source = { ...tab }
  const { target, host, pairing } = owner(source, requestLookup)
  const invalidated = new AbortController()
  const assertOwner = () => {
    if (signal.aborted) {
      throw new SessionProblem('답변 가져오기가 취소되었습니다.')
    }
    const current = owner(source, requestLookup)
    if (invalidated.signal.aborted || current.host !== host || current.pairing !== pairing) {
      throw new SessionProblem(changed)
    }
  }

  // A tab can close and be restored under the same id before the read returns.
  const stop = useAppStore.subscribe((state, previous) => {
    if (
      (!requestLookup && state.activeWorkspaceKey !== previous.activeWorkspaceKey) ||
      (requestLookup && !state.workspaceSessionReady) ||
      state.activeOrcaProfileId !== previous.activeOrcaProfileId ||
      state.orcaProfileSwitching
    ) {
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
  async function read(limit: number) {
    assertOwner()
    const history = await callStructuredAgentSession<AgentSessionHistoryResult>(
      target,
      'agentSession.history',
      { sessionId: source.entityId, direction: 'tail', limit },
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
    return history.page
  }
  try {
    const result = await inspect(read, host, pairing)
    assertOwner()
    return result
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

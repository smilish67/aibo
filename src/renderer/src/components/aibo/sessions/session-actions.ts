import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { useAgentMenuObservation } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { planAgentSessionLaunch } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import { worktreeLaunchWorkspace } from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { sendMessageToAgent } from '@/lib/agent-session/messaging/agent-message-send'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { getActiveExecutionHostIdForWorktree } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { supportsStructuredAgentSessionItemDetail } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { readStructuredAgentSessionItem } from '@/runtime/native-chat/journal/structured-agent-session-journal-reads'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionTargetForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { afterPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  agentMenuRowReady,
  agentMenuRowSupportsChat,
  orderAgentLaunchPickerAgents
} from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import type { AgentSessionHistoryResult } from '../../../../../shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { useAreas, type Area } from '../area-store'
import { teamWorkspace, teamChatTab } from './team-routing'
import { currentSessionTab } from './area-session-tabs'
import { latestReply, replyHtml, SessionProblem } from './session-html'

export function useSessionAgents(worktreeId: string, open: boolean) {
  const target = useAgentDetectionTargetForWorktree(worktreeId)
  const { model } = useAgentMenuObservation(worktreeId, open, target, { wakeOnOpen: true })
  if (model.state !== 'settled') {
    return null
  }
  const ready = model.rows.filter((row) => row.executionHostId && agentMenuRowReady(row))
  const chats = orderAgentLaunchPickerAgents(
    model.defaultTuiAgent,
    ready.filter(agentMenuRowSupportsChat).map((row) => row.agent)
  )
  const terminals = orderAgentLaunchPickerAgents(
    model.defaultTuiAgent,
    ready.filter((row) => model.detection.detectedIds?.includes(row.agent)).map((row) => row.agent)
  )
  return {
    chats,
    terminals,
    preferred: model.defaultTuiAgent,
    terminalPending: model.terminalPending,
    host: ready[0]?.executionHostId
  }
}

export type SessionAgents = ReturnType<typeof useSessionAgents>

type Launch = {
  worktreeId: string
  host?: ExecutionHostId
  agent: TuiAgent
  chatModel?: string
  onOpened: (id: string, sessionId?: string) => void
  canSend?: () => boolean
  teamArea?: Area
}

function launchHost({ worktreeId, host, teamArea }: Launch): ExecutionHostId {
  const state = useAppStore.getState()
  const verified = teamArea && teamWorkspace(state, teamArea)
  const active = teamArea
    ? verified?.id === worktreeId && verified.host
    : getActiveExecutionHostIdForWorktree(state, worktreeId)
  if (
    !host ||
    !active ||
    host !== getResolvedExecutionHostIdForWorktree(state, worktreeId) ||
    !isExecutionHostForWorktree(state, worktreeId, active, host)
  ) {
    throw new SessionProblem('작업 공간의 연결을 확인한 뒤 다시 시도하세요.')
  }
  return host
}

// This route deliberately accepts no prompt, even when a draft is visible.
export async function startTerminal(args: Launch): Promise<void> {
  const host = launchHost(args)
  const result = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    requestedSurface: 'terminal',
    workspaceExecutionHostId: host,
    agent: args.agent,
    worktreeId: args.worktreeId
  })
  if (!result || 'refused' in result) {
    throw new SessionProblem('에이전트 터미널을 시작하지 못했습니다.')
  }
  const receipt = result.terminalCompletion ? await result.terminalCompletion : undefined
  const tabId = result.surface.kind === 'local-terminal' ? result.surface.tabId : receipt?.tabId
  if (!tabId || receipt?.outcome.status === 'failed') {
    throw new SessionProblem('새 터미널 탭을 확인할 수 없습니다.')
  }
  const opened = await new Promise<string | null>((resolve) => afterPendingTab(tabId, resolve))
  if (!opened) {
    throw new SessionProblem('새 터미널 탭을 열 수 없습니다.')
  }
  args.onOpened(opened)
}

export class DeliveryUncertain extends SessionProblem {}

const unconfirmed = '전송 여부를 확인할 수 없습니다. 다시 보내기 전에 원본 채팅을 확인하세요.'
const notSent = '요청을 보내지 못했습니다. 원본 채팅의 연결과 권한을 확인하세요.'

export function startChat(args: Launch): Promise<void>
export function startChat(args: Launch, prompt: string): Promise<string | undefined>
export async function startChat(args: Launch, prompt?: string): Promise<string | void> {
  const host = launchHost(args)
  const model = args.chatModel
  if (model) {
    const { requireBrainModel } = await import('../colleagues/require-brain-model')
    await requireBrainModel({ agent: args.agent, host, worktreeId: args.worktreeId }, model)
    if (launchHost(args) !== host || (args.canSend && !args.canSend())) {
      throw new SessionProblem(
        translate('aibo.brain_changed', 'Check the recipient and model again before sending.')
      )
    }
  }
  const plan = planAgentSessionLaunch(useAppStore.getState(), {
    requestId: createNonSecureContextUuid(),
    workspace: worktreeLaunchWorkspace(args.worktreeId),
    requestedSurface: 'chat',
    ...(model && { chatLaunchOptions: { model } }),
    selectedExecutionHostId: host,
    agent: args.agent,
    prompt,
    promptKeptByCaller: true,
    promptDelivery: 'submit-after-ready'
  })
  const opened = Promise.withResolvers<string | null>()
  const canSend = () =>
    getResolvedExecutionHostIdForWorktree(useAppStore.getState(), args.worktreeId) === host &&
    (args.canSend?.() ?? true)
  const launch = beginStructuredAgentSessionProvisionalLaunch({
    plan,
    hooks: { beforeCreate: canSend },
    canOpenAdmitted: canSend,
    activate: !prompt,
    onHostDeclined: () => ({ opened: false }),
    onTabOpenSettled: prompt ? opened.resolve : (id) => id && args.onOpened(id)
  })
  if (!launch) {
    throw new SessionProblem('채팅을 시작할 수 없습니다.')
  }
  const settled = await launch.settlement
  if (settled.kind === 'visibility-unknown') {
    throw new DeliveryUncertain(unconfirmed)
  }
  if (settled.kind !== 'structured') {
    throw new SessionProblem('채팅을 시작하지 못했습니다. 에이전트 설정을 확인하세요.')
  }
  if (prompt) {
    const result = await launch.promptDeliveryResult
    if (!result?.delivered) {
      throw result?.unconfirmed ? new DeliveryUncertain(unconfirmed) : new SessionProblem(notSent)
    }
    const id = await opened.promise
    if (!id) {
      throw new DeliveryUncertain(unconfirmed)
    }
    args.onOpened(id, settled.sessionId)
    return result.clientMessageId
  }
}

function chatTarget(tab: Tab, teamArea?: Area) {
  const state = useAppStore.getState()
  const workspace = teamArea && teamWorkspace(state, teamArea)
  const current = teamArea
    ? workspace && teamChatTab(state, workspace, teamArea, useAreas.getState().areas, tab.id)
    : currentSessionTab(tab.worktreeId, tab.id)
  const target =
    current?.contentType === 'agent-session' &&
    current.entityId === tab.entityId &&
    current.createdAt === tab.createdAt &&
    current.worktreeId === tab.worktreeId &&
    current.executionHostId === tab.executionHostId &&
    current.agentSessionAgent === tab.agentSessionAgent &&
    structuredAgentSessionTargetForTab(state, current)
  if (!target) {
    throw new SessionProblem('이 작업 공간에서 원본 채팅을 찾을 수 없습니다.')
  }
  return target
}

export async function sendToChat(
  tab: Tab,
  prompt: string,
  teamArea?: Area
): Promise<string | undefined> {
  chatTarget(tab, teamArea)
  const state = useAppStore.getState()
  // The native sender addresses chats by session ID, which can repeat on another host.
  const addressed = state.unifiedTabsByWorktree[tab.worktreeId]?.find(
    (candidate) => candidate.contentType === 'agent-session' && candidate.entityId === tab.entityId
  )
  if (addressed?.id !== tab.id) {
    throw new SessionProblem('채팅을 구분할 수 없습니다. 원본 탭에서 요청을 보내세요.')
  }
  const status = state.agentStatusByPaneKey.get(chatPaneKey(tab.entityId))?.state
  if (status === 'waiting' || status === 'blocked' || (teamArea && status === 'working')) {
    throw new SessionProblem('원본 채팅에 응답이 필요한 항목이 있습니다.')
  }
  const result = await sendMessageToAgent({
    worktreeId: tab.worktreeId,
    target: { kind: 'structured-session', sessionId: tab.entityId },
    prompt
  })
  if (result.status !== 'sent') {
    throw result.status === 'unconfirmed'
      ? new DeliveryUncertain(unconfirmed)
      : new SessionProblem(notSent)
  }
  return result.clientMessageId
}

export async function readChatHtml(tab: Tab, signal: AbortSignal): Promise<string> {
  const target = chatTarget(tab)
  const sessionId = tab.entityId
  const history = await callStructuredAgentSession<AgentSessionHistoryResult>(
    target,
    'agentSession.history',
    { sessionId, direction: 'tail' },
    { signal }
  )
  if (!history.ok || history.page.sessionId !== sessionId) {
    throw new SessionProblem('채팅 기록을 가져오지 못했습니다.')
  }
  let item = latestReply(history.page)
  if (item.shortened && (await supportsStructuredAgentSessionItemDetail(target))) {
    signal.throwIfAborted()
    const whole = await readStructuredAgentSessionItem(target, sessionId, item.itemId)
    if (whole?.itemId === item.itemId && whole.revision === item.revision) {
      item = whole
    }
  }
  signal.throwIfAborted()
  if (
    executionHostIdForStructuredTarget(chatTarget(tab)) !==
    executionHostIdForStructuredTarget(target)
  ) {
    throw new SessionProblem('채팅 연결이 변경되었습니다. 세션을 다시 선택하세요.')
  }
  return replyHtml(item)
}

import { collectAgentPaneConversations } from '@/lib/agent-session/identity/pane-agent-conversations'
import { getActiveExecutionHostIdForWorktree } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { readStructuredChatTabSavedName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { useAppStore } from '@/store'
import type { AgentType } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { matchWorkspace, workspaceCatalog, type WorkspaceLink } from '../area-catalog'
import { currentSession } from '../sessions/area-session-tabs'
import { archiveTitle, isSessionSnapshot, mergeSessions, type SessionSnapshot } from './metadata'

export { isSessionSnapshot, type SessionSnapshot }

function snapshot(source: WorkspaceLink, id: string): SessionSnapshot | undefined {
  const session = currentSession(source.id, id)
  if (!session) {
    return
  }
  const { tab, agent } = session
  const state = useAppStore.getState()
  const chat = tab.contentType === 'agent-session'
  const terminal = chat
    ? undefined
    : state.tabsByWorktree[source.id]?.find((t) => t.id === tab.entityId)
  const binding =
    terminal &&
    collectAgentPaneConversations(
      state,
      (candidate): candidate is AgentType => candidate === agent,
      { tab: { worktreeId: source.id, tabId: terminal.id } }
    )[0]
  const providerSessionId =
    binding?.executionHostId === source.host ? binding.providerSession.id : undefined

  // The displayed label can contain a live command or a message. Only copy an
  // explicit tab title or the chat's saved name, never the live label.
  const name = chat
    ? readStructuredChatTabSavedName(tab, state)
    : terminal?.customTitle || tab.customLabel
  const row: SessionSnapshot = {
    id: tab.id,
    entityId: tab.entityId,
    ...(providerSessionId ? { providerSessionId } : {}),
    worktreeId: source.id,
    host: source.host,
    projectId: source.projectId,
    instance: source.instance,
    kind: chat ? 'chat' : 'terminal',
    agent,
    title: archiveTitle(name, chat ? '에이전트 채팅' : '에이전트 터미널'),
    workspaceTitle: archiveTitle(source.title, '작업 공간'),
    createdAt: tab.createdAt,
    capturedAt: Date.now()
  }
  return isSessionSnapshot(row) ? row : undefined
}

export function captureSessions(
  worktreeId: string,
  ids: string[],
  previous: SessionSnapshot[]
): SessionSnapshot[] {
  const state = useAppStore.getState()
  const host = getActiveExecutionHostIdForWorktree(state, worktreeId)
  if (!host || ids.length === 0) {
    return previous
  }
  const source = matchWorkspace(workspaceCatalog(state), worktreeId, host)
  if (!source) {
    return previous
  }
  const rows = Array.from(new Set(ids)).flatMap((id) => snapshot(source, id) ?? [])
  return mergeSessions(previous, rows)
}

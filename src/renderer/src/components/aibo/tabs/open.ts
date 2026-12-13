import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { cancelPendingChatOpen } from '@/lib/agent-session/open/chat-open-intent'
import { getActiveExecutionHostIdForWorktree } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { clearClientHostedBrowserRowSelection } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { openContentTabThroughLayoutOwner } from '@/runtime/workspace-layout/intents/layout-owner-content-tab-open'
import { useAppStore } from '@/store'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../../../../shared/workspace-layout/layout-owner-switch'
import { ownsActiveAiboTab } from './ownership'

export function activateAiboTab(worktreeId: string, tabId: string): boolean {
  const state = useAppStore.getState()
  const tab = state.unifiedTabsByWorktree[worktreeId]?.find((item) => item.id === tabId)
  if (
    !tab ||
    tab.worktreeId !== worktreeId ||
    tab.contentType !== 'aibo' ||
    !ownsActiveAiboTab(state, tab)
  ) {
    return false
  }
  clearClientHostedBrowserRowSelection()
  state.activateTab(tabId, { worktreeId })
  state.focusGroup(worktreeId, tab.groupId)
  state.setActiveTabType('aibo', worktreeId)
  return true
}

/** A sidebar action targets the active workspace only, including its selected host. */
export function openAiboTab(worktreeId: string, entityId: string, label: string): void {
  const state = useAppStore.getState()
  const executionHostId = getActiveExecutionHostIdForWorktree(state, worktreeId)
  if (!executionHostId || !entityId) {
    return
  }

  cancelPendingBotThreadOpen()
  cancelPendingChatOpen()
  if (state.activeView !== 'terminal') {
    state.setActiveView('terminal')
  }
  const focusExisting = (): string | undefined => {
    const current = useAppStore.getState()
    const tab = current.unifiedTabsByWorktree[worktreeId]?.find(
      (candidate) =>
        candidate.worktreeId === worktreeId &&
        candidate.contentType === 'aibo' &&
        candidate.entityId === entityId &&
        ownsActiveAiboTab(current, candidate)
    )
    if (tab) {
      if (tab.label !== label) {
        current.setTabLabel(tab.id, label)
      }
      activateAiboTab(worktreeId, tab.id)
    }
    return tab?.id
  }

  const tabId = createNonSecureContextUuid()
  const show = (id: string) => activateAiboTab(worktreeId, id)
  const drawHere = (): string | null => {
    const current = useAppStore.getState()
    if (getActiveExecutionHostIdForWorktree(current, worktreeId) !== executionHostId) {
      return null
    }
    // A second open may have completed while the layout owner chose local placement.
    const existingId = focusExisting()
    if (existingId) {
      return existingId
    }
    const drawn = current.createUnifiedTab(worktreeId, 'aibo', {
      id: tabId,
      entityId,
      executionHostId,
      label
    })
    show(drawn.id)
    return drawn.id
  }
  if (ORCA_LAYOUT_OWNER_IS_MAIN) {
    if (focusExisting()) {
      return
    }
    const groupId = state.ensureWorktreeRootGroup(worktreeId)
    if (
      openContentTabThroughLayoutOwner(state, {
        worktreeId,
        entityId,
        command: { type: 'openAiboTab', tabId, entityId, groupId },
        facts: { label },
        shown: show,
        drawHere
      })
    ) {
      return
    }
  }
  drawHere()
}

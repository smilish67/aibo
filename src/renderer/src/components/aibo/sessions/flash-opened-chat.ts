import { EDITOR_REVEAL_FLASH_MS } from '@/components/tab-group/editor-reveal/editor-reveal-flash'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { useDispatchTabFlash, type DispatchFlash } from '../tabs/DispatchTabFlash'
import { guideChat } from './guide-routing'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { WorkspaceLink } from '../area-catalog'
import { type Area, useAreas, matchesArea } from '../area-store'
import { matchesDispatch, type Dispatch } from './delegation'
import { teamChatTab } from './team-routing'

export type OnChatFlash = (flash: DispatchFlash) => (() => void) | undefined

let cancelFlash: (() => void) | undefined
let flashKey = 0

export function clearChatFlash() {
  cancelFlash?.()
}

export function flashOpenedChat(
  profileId: string,
  {
    area,
    workspace,
    row,
    tab: { groupId },
    state: { activeWorkspaceKey }
  }: {
    area: Area
    workspace: WorkspaceLink
    row: Dispatch
    tab: { groupId: string }
    state: AppState
  },
  onFlash?: OnChatFlash
) {
  const { worktreeId, tabId, sessionId } = row
  function visible(state: AppState, previous?: AppState): boolean {
    if (
      state.activeView !== 'terminal' ||
      state.activePendingCreationId ||
      state.activeWorktreeId !== worktreeId ||
      state.activeWorkspaceKey !== activeWorkspaceKey ||
      (state.activeWorkspaceExecutionHostId &&
        state.activeWorkspaceExecutionHostId !== workspace.host) ||
      state.activeOrcaProfileId !== profileId ||
      state.orcaProfileSwitching ||
      !state.workspaceSessionReady ||
      state.activeGroupIdByWorktree[worktreeId] !== groupId
    ) {
      return false
    }

    // Streaming and title changes must not rescan the workspace catalog.
    const stableOwner = previous && sameStructuredAgentSessionOwnerInputs(state, previous)
    if (
      stableOwner &&
      state.groupsByWorktree[worktreeId] === previous.groupsByWorktree[worktreeId] &&
      state.unifiedTabsByWorktree[worktreeId] === previous.unifiedTabsByWorktree[worktreeId]
    ) {
      return true
    }
    const tab = selectActiveTabForWorktree(state, worktreeId)
    if (!tab || tab.groupId !== groupId || !matchesDispatch(row, tab)) {
      return false
    }
    const data = useAreas.getState()
    if (stableOwner) {
      return teamChatTab(state, workspace, area, data.areas, tabId) === tab
    }

    const current = data.areas.find((a) => a.id === area.id)
    if (
      !data.ready ||
      data.error ||
      data.conflict ||
      data.profileId !== profileId ||
      !current ||
      current.instance !== area.instance ||
      !matchesArea(current, workspace)
    ) {
      return false
    }
    const person = current.people.find((p) => p.id === row.personId)
    const chat = person && guideChat(state, current, data.areas, person, row.token)
    return chat?.row === row && chat.tab === tab && chat.workspace.instance === workspace.instance
  }

  if (!visible(useAppStore.getState())) {
    return
  }
  clearChatFlash()
  const flash = { worktreeId, groupId, tabId, sessionId, key: ++flashKey }
  const stopGuide = onFlash?.(flash)
  function clear() {
    if (cancelFlash !== clear) {
      return
    }
    clearTimeout(timer)
    stopApp()
    stopAreas()
    cancelFlash = undefined
    stopGuide?.()
    if (useDispatchTabFlash.getState() === flash) {
      useDispatchTabFlash.setState(null, true)
    }
  }
  // A quick switch away and back must not replay the marker, even between React commits.
  const timer = setTimeout(clear, EDITOR_REVEAL_FLASH_MS)
  const stopAreas = useAreas.subscribe(() => {
    if (!visible(useAppStore.getState())) {
      clear()
    }
  })
  const stopApp = useAppStore.subscribe((next, previous) => {
    if (!visible(next, previous)) {
      clear()
    }
  })
  cancelFlash = clear
  useDispatchTabFlash.setState(flash, true)
}

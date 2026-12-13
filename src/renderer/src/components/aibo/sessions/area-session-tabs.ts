import { useMemo } from 'react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useAppStateValue, useAppStateView } from '@/store/retained-views/app-state-view'
import type { AppState } from '@/store/types'
import { recomputeOn } from '@/lib/recompute-on'
import {
  readLiveTabLabel,
  readLiveTerminalTabTitle
} from '@/store/keyed-subscriptions/live-tab-title-store'
import { useLiveTabTitlesVersion } from '@/store/keyed-subscriptions/use-keyed-store-hooks'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import {
  selectLiveAgentStatusEntriesForWorktree,
  selectTerminalLayoutsForWorktree
} from '@/components/sidebar/workspace-card/activity/worktree-agent-row-selectors'
import { resolveOpenTabOccupantAgent } from '@/lib/agent-session/tab-identity/open-tab-occupant-agent'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import {
  findDuplicateIds,
  getActiveExecutionHostIdForWorktree
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { clearClientHostedBrowserRowSelection } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { activateCyclableTab } from '@/lib/workspace/tabs/ipc-tab-switch'
import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { useWorktreeStructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-name-observation'
import {
  projectedStructuredChatTabName,
  type StructuredChatTabNames
} from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { structuredAgentSessionTargetForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isStructuredTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import { redactSecretLike } from '../../../../../shared/crash-reporting/crash-report-redaction'
import { redactString } from '../../../../../shared/observability/redactor'
import { resolveTerminalDisplayLabel } from '../../../../../shared/workspace-layout/tab-groups/terminal-display-label'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { ownsActiveAiboTab } from '../tabs/ownership'
import { translate } from '@/i18n/i18n'

export type AreaSession = { id: string; title: string }
export type SessionTab = AreaSession & { tab: Tab; agent: string }

function sessionTabs(
  state: AppState,
  worktreeId: string,
  chatNames: StructuredChatTabNames,
  onlyId?: string
): SessionTab[] {
  const tabs = state.unifiedTabsByWorktree[worktreeId]
  if (!tabs || state.activeWorktreeId !== worktreeId) {
    return []
  }
  const duplicates = findDuplicateIds(tabs)
  const terminalById = new Map(state.tabsByWorktree[worktreeId]?.map((tab) => [tab.id, tab]))
  const result: SessionTab[] = []
  for (const tab of tabs) {
    if (
      (onlyId !== undefined && tab.id !== onlyId) ||
      (tab.contentType !== 'terminal' && !isStructuredTab(tab)) ||
      tab.worktreeId !== worktreeId ||
      duplicates.has(tab.id) ||
      !ownsActiveAiboTab(state, tab)
    ) {
      continue
    }
    if (tab.contentType === 'agent-session' && tab.agentSessionAgent) {
      result.push({
        id: tab.id,
        tab,
        agent: tab.agentSessionAgent,
        title: projectedStructuredChatTabName(tab, chatNames) || '에이전트 채팅'
      })
      continue
    }
    if (tab.contentType !== 'terminal') {
      continue
    }
    const terminal = terminalById.get(tab.entityId)
    if (!terminal || terminal.worktreeId !== worktreeId) {
      continue
    }
    const title =
      readLiveTerminalTabTitle(terminal.id, terminal.title) || readLiveTabLabel(tab.id, tab.label)
    const agent = resolveOpenTabOccupantAgent({
      tabId: terminal.id,
      title,
      defaultTitle: terminal.defaultTitle,
      launchAgent: terminal.launchAgent,
      layout: state.terminalLayoutsByTabId[terminal.id],
      agentStatusByPaneKey: state.agentStatusByPaneKey,
      sleepingAgentSessionsByPaneKey: state.sleepingAgentSessionsByPaneKey,
      paneForegroundAgentByPaneKey: state.paneForegroundAgentByPaneKey
    })
    if (agent) {
      result.push({
        id: tab.id,
        tab,
        agent,
        title: resolveTerminalDisplayLabel({
          tab,
          terminalTab: terminal,
          generatedTitlesEnabled: state.settings?.tabAutoGenerateTitle === true,
          liveTitle: title,
          fallback: '에이전트 터미널'
        })
      })
    }
  }
  return result
}

export function useSessionTabs(worktreeId: string, enabled = true): SessionTab[] {
  const view = useAppStateView()
  const inputs = useAppStateValue(
    useShallow((state) => {
      const hostId = enabled && getActiveExecutionHostIdForWorktree(state, worktreeId)
      if (!hostId) {
        return null
      }
      return {
        hostId,
        tabs: state.unifiedTabsByWorktree[worktreeId],
        terminals: state.tabsByWorktree[worktreeId],
        generatedTitles: state.settings?.tabAutoGenerateTitle,
        layouts: selectTerminalLayoutsForWorktree(state, worktreeId),
        statuses: selectLiveAgentStatusEntriesForWorktree(state, worktreeId),
        sleeping: state.sleepingAgentSessionsByPaneKey,
        foreground: state.paneForegroundAgentByPaneKey
      }
    })
  )
  const names = useWorktreeStructuredChatTabNames(
    inputs ? { id: worktreeId, hostId: inputs.hostId } : null,
    inputs?.tabs,
    !!inputs
  )
  const version = useLiveTabTitlesVersion(Boolean(inputs?.terminals?.length))
  return useMemo(
    () =>
      inputs
        ? recomputeOn([inputs, version], () => sessionTabs(view.getState(), worktreeId, names))
        : [],
    [inputs, names, version, view, worktreeId]
  )
}

export function linkedTabs(sessions: SessionTab[], linkedIds: string[]): SessionTab[] {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  return Array.from(new Set(linkedIds)).flatMap((id) => byId.get(id) ?? [])
}

export function useAreaSessions(worktreeId: string, linkedIds: string[]): AreaSession[] {
  const sessions = useSessionTabs(worktreeId, linkedIds.length > 0)
  // A terminal title can contain a command. Keep credential-like values out of artifact context.
  return useMemo(
    () =>
      linkedTabs(sessions, linkedIds).map(({ id, title }) => ({
        id,
        title: redactString(redactSecretLike(title))
      })),
    [sessions, linkedIds]
  )
}

export function currentSession(worktreeId: string, id: string): SessionTab | undefined {
  return sessionTabs(useAppStore.getState(), worktreeId, new Map(), id)[0]
}

export function currentSessionTab(worktreeId: string, id: string): Tab | undefined {
  return currentSession(worktreeId, id)?.tab
}

export function openAreaSession(worktreeId: string, id: string): boolean {
  const tab = currentSessionTab(worktreeId, id)
  if (!tab) {
    toast.error(
      translate('aibo.session_not_found_in_this_5ed6ae', 'Session not found in this workspace.')
    )
    return false
  }
  const state = useAppStore.getState()
  clearClientHostedBrowserRowSelection()
  if (state.activeView !== 'terminal') {
    state.setActiveView('terminal')
  }
  if (tab.contentType === 'agent-session') {
    const target = structuredAgentSessionTargetForTab(state, tab)
    if (!target || !activateStructuredAgentSessionTab({ worktreeId, tabId: id, target })) {
      toast.error(
        translate('aibo.couldnt_open_the_original_chat_0cf4f4', 'Couldn’t open the original chat.')
      )
      return false
    }
    return true
  }
  state.focusGroup(worktreeId, tab.groupId)
  activateCyclableTab(state, { type: 'terminal', id: tab.entityId, tabId: id })
  focusTerminalTabSurface(tab.entityId, null, {
    shouldFocus: () => selectFrontTab(useAppStore.getState())?.id === id
  })
  return true
}

import type { AppState } from '@/store/types'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { recordedWorkspaceOwner } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { matchesArea, type Area } from '../area-store'
import { workspaceCatalog, type WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import { matchesDispatch, sameOrigin, type RequestOrigin } from './delegation'

export function teamWorkspace(
  state: AppState,
  area: Area,
  links: WorkspaceLink[] = workspaceCatalog(state)
) {
  if (area.archived) {
    return
  }
  const link = links.find((w) => matchesArea(area, w))
  // A background send cannot use foreground selection to distinguish same-path workspaces.
  if (
    link &&
    links.filter((w) => w.id === link.id).length === 1 &&
    recordedWorkspaceOwner(state, link.id) === link.host &&
    getResolvedExecutionHostIdForWorktree(state, link.id) === link.host &&
    resolveStructuredAgentSessionOwner(state, link.id) === link.host
  ) {
    return link
  }
  return undefined
}

export function teamChatTab(
  state: WorktreeRuntimeOwnerState & Pick<AppState, 'unifiedTabsByWorktree'>,
  workspace: WorkspaceLink,
  area: Pick<Area, 'id' | 'linkedIds' | 'dispatches'>,
  areas: readonly Pick<Area, 'id' | 'linkedIds'>[],
  id: string
): Tab | undefined {
  if (
    !area.linkedIds.includes(id) ||
    areas.some((other) => other.id !== area.id && other.linkedIds.includes(id))
  ) {
    return
  }
  const tabs = state.unifiedTabsByWorktree[workspace.id] ?? []
  const index = tabs.findIndex((t) => t.id === id)
  const tab = tabs[index]
  if (
    tab?.contentType !== 'agent-session' ||
    tab.worktreeId !== workspace.id ||
    !tab.entityId ||
    !tab.agentSessionAgent ||
    (tab.executionHostId ?? recordedWorkspaceOwner(state, workspace.id)) !== workspace.host ||
    tabs.some(
      (t, candidate) =>
        candidate !== index &&
        (t.id === id || (t.contentType === 'agent-session' && t.entityId === tab.entityId))
    )
  ) {
    return
  }
  return tab
}

export function teamResume(
  state: WorktreeRuntimeOwnerState & Pick<AppState, 'unifiedTabsByWorktree'>,
  workspace: WorkspaceLink,
  area: Pick<Area, 'id' | 'linkedIds' | 'dispatches'>,
  areas: readonly Pick<Area, 'id' | 'linkedIds'>[],
  person: Colleague,
  origin: RequestOrigin
) {
  const row = area.dispatches.find(
    (r) => r.personId === person.id && r.agent === person.agent && sameOrigin(r.origin, origin)
  )
  if (
    !row ||
    area.dispatches.find((r) => r.sessionId === row.sessionId && r.host === row.host) !== row
  ) {
    return
  }
  const tab = teamChatTab(state, workspace, area, areas, row.tabId)
  if (matchesDispatch(row, tab)) {
    return { row, tab }
  }
  return undefined
}

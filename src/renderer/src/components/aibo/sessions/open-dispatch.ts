import { translate } from '@/i18n/i18n'
import {
  activateAndRevealFolderWorkspaceWithOutcome,
  activateAndRevealWorktreeWithOutcome
} from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  currentWorkspaceId,
  matchWorkspace,
  workspaceCatalog,
  type WorkspaceLink
} from '../area-catalog'
import { openArea } from '../area-navigation'
import { type Area, useAreas, matchesArea } from '../area-store'
import type { SharedChannels } from '../records/model'
import { currentSessionTab, openAreaSession } from './area-session-tabs'
import { destinationState, matchesDispatch, type Dispatch } from './delegation'
import { clearChatFlash, flashOpenedChat, type OnChatFlash } from './flash-opened-chat'
import { SessionProblem } from './session-html'
import { teamChatTab, teamWorkspace } from './team-routing'

export type DispatchRef = {
  profileId?: string
  viewer: Area
  area: Area
  row: Dispatch
}

export function activeDispatches(areas: Area[]): Dispatch[] {
  return areas.flatMap((area) => (area.archived ? [] : area.dispatches))
}

// Navigation accepts a thread ID, so even two threads in different channels would be ambiguous.
export function channelForThread(shared: SharedChannels, item: string): string | undefined {
  const ids = shared.channels.flatMap((c) => c.threads.filter((t) => t.id === item).map(() => c.id))
  if (ids.length === 1 && shared.channels.filter((c) => c.id === ids[0]).length === 1) {
    return ids[0]
  }
  return undefined
}

function hasSource({ viewer, area, row }: DispatchRef, channels: SharedChannels) {
  const origin = row.origin
  if (origin?.kind === 'channels') {
    return !!origin.channelId && channelForThread(channels, origin.id) === origin.channelId
  }
  if (viewer.id !== area.id) {
    return false
  }
  return (
    !origin ||
    (!origin.channelId && area.records.tickets.filter((t) => t.id === origin.id).length === 1)
  )
}

export function dispatchStatus(
  state: AppState,
  links: WorkspaceLink[],
  areas: Area[],
  area: Area,
  row: Dispatch
) {
  const workspace = teamWorkspace(state, area, links)
  if (
    !workspace ||
    workspace.id !== row.worktreeId ||
    !area.linkedIds.includes(row.tabId) ||
    (row.personId &&
      !area.people.some(
        (p) => p.id === row.personId && p.name === row.sender && p.agent === row.agent
      ))
  ) {
    return 'stale'
  }
  const tab = teamChatTab(state, workspace, area, areas, row.tabId)
  if (!matchesDispatch(row, tab)) {
    const tabs = state.unifiedTabsByWorktree[row.worktreeId] ?? []
    return tabs.some(
      (t) =>
        t.id === row.tabId || (t.contentType === 'agent-session' && t.entityId === row.sessionId)
    )
      ? 'stale'
      : 'closed'
  }
  const entry = state.agentStatusByPaneKey.get(chatPaneKey(row.sessionId))
  if (
    !entry ||
    (entry.worktreeId && entry.worktreeId !== row.worktreeId) ||
    (entry.agentType && entry.agentType !== row.agent)
  ) {
    return 'open'
  }
  return entry.state
}

function changed() {
  return new SessionProblem(
    translate('aibo.team_result_changed', 'Check the original area and chat connection.')
  )
}

function currentArea(areas: Area[], expected: Area) {
  const matches = areas.filter((a) => a.id === expected.id)
  const current = matches[0]
  if (
    matches.length !== 1 ||
    current.archived ||
    current.projectId !== expected.projectId ||
    current.binding !== expected.binding ||
    current.instance !== expected.instance
  ) {
    throw changed()
  }
  return current
}

function checked(ref: DispatchRef) {
  const { profileId, viewer, row } = ref
  const { ready, error, conflict, areas, channels, profileId: active } = useAreas.getState()
  if (!ready || error || conflict || !profileId || active !== profileId) {
    throw changed()
  }
  currentArea(areas, viewer)
  const area = currentArea(areas, ref.area)
  const state = useAppStore.getState()
  if (
    state.activeOrcaProfileId !== profileId ||
    state.orcaProfileSwitching ||
    !state.workspaceSessionReady
  ) {
    throw changed()
  }
  const links = workspaceCatalog(state)
  const workspace = teamWorkspace(state, area, links)
  const peers = activeDispatches(areas)
  if (
    !workspace ||
    workspace.id !== row.worktreeId ||
    !area.dispatches.includes(row) ||
    peers.filter((r) => r.token === row.token).length !== 1 ||
    !hasSource({ ...ref, area }, channels)
  ) {
    throw changed()
  }
  const current = matchWorkspace(
    links,
    currentWorkspaceId(state),
    state.activeWorkspaceExecutionHostId
  )
  return { state, links, current, areas, area, row, workspace, channels, peers }
}

function live(ref: DispatchRef) {
  const data = checked(ref)
  const { state, links, area, areas, row } = data
  const status = dispatchStatus(state, links, areas, area, row)
  if (status === 'stale' || status === 'closed') {
    throw changed()
  }
  return { ...data, status }
}

export function activeSession(ref: DispatchRef) {
  const data = live(ref)
  const { row, current, area } = data
  const tab = currentSessionTab(row.worktreeId, row.tabId)
  if (!current || !matchesArea(area, current) || !matchesDispatch(row, tab)) {
    throw changed()
  }
  return { ...data, tab }
}

export function latestInChat(area: Area, row: Dispatch): boolean {
  return area.dispatches.find((r) => r.sessionId === row.sessionId && r.host === row.host) === row
}

// Run before and after history retrieval and again immediately before any write.
export function reviewContext(ref: DispatchRef) {
  const { area, row, channels, peers, tab, status } = activeSession(ref)
  if (
    area.id !== ref.viewer.id ||
    row.clientMessageId === null ||
    !latestInChat(area, row) ||
    status === 'working' ||
    destinationState(area, channels, row, peers)?.posted !== false
  ) {
    throw new SessionProblem(
      translate(
        'aibo.team_result_recheck',
        'Check the latest request and its source before reviewing.'
      )
    )
  }
  return { area, channels, peers, tab }
}

export function openDispatchSource(ref: DispatchRef): void {
  const { area, row } = checked(ref)
  if (row.origin) {
    openArea(area.id, row.origin.kind, row.origin.id)
  }
}

export function openDispatch(ref: DispatchRef, onFlash?: OnChatFlash): boolean {
  clearChatFlash()
  const { current, workspace, state } = live(ref)
  if (current?.key !== workspace.key || state.activeView !== 'terminal') {
    const options = {
      executionHostId: workspace.host,
      providesInitialSurface: true,
      navigationIntent: 'user-open' as const
    }
    const scope = parseWorkspaceKey(workspace.id)
    const result =
      scope?.type === 'folder'
        ? activateAndRevealFolderWorkspaceWithOutcome(scope.folderWorkspaceId, options)
        : activateAndRevealWorktreeWithOutcome(workspace.id, options)
    if ('refused' in result) {
      if (!result.refused.failureNotified) {
        throw changed()
      }
      return false
    }
  }
  // Activation can change tab ownership. Never look up by sender or create a replacement chat.
  const session = activeSession(ref)
  const { row } = session
  if (!openAreaSession(row.worktreeId, row.tabId)) {
    return false
  }
  if (ref.profileId && row.directLabel && !row.setup) {
    flashOpenedChat(ref.profileId, session, onFlash)
  }
  return true
}

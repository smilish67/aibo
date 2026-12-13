import { memo, useMemo } from 'react'
import { CornerUpLeft } from 'lucide-react'
import { toast } from 'sonner'
import type { NativeChatStructuredViewProps } from '@/components/native-chat/native-chat-view-types'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  executionHostIdForStructuredTarget,
  sameStructuredAgentSessionOwnerInputs,
  snapshotStructuredAgentSessionOwnerInputs,
  structuredAgentSessionTargetForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type { AppState } from '@/store/types'
import { currentWorkspaceId, matchWorkspace, workspaceCatalog } from '../area-catalog'
import { matchesArea, useAreas, type Area } from '../area-store'
import { destinationState, matchesDispatch } from './delegation'
import {
  activeDispatches,
  channelForThread,
  dispatchStatus,
  latestInChat,
  openDispatchSource,
  type DispatchRef
} from './open-dispatch'

type Pane = Pick<NativeChatStructuredViewProps, 'tabId' | 'sessionId' | 'agent' | 'target'> & {
  worktreeId: string
}
type Snapshot = ReturnType<typeof useAreas.getState>

// The source belongs to the latest verified delegation, never to a token pasted into chat.
function candidate(
  data: Snapshot,
  { worktreeId, tabId, sessionId, agent }: Pane
): DispatchRef | undefined {
  const { areas, channels, profileId } = data
  if (!profileId || !data.ready || data.conflict || data.error) {
    return
  }
  const linked = areas.filter((area) => area.linkedIds.includes(tabId))
  const [area] = linked
  if (
    linked.length !== 1 ||
    area.archived ||
    areas.filter((candidate) => candidate.id === area.id).length !== 1
  ) {
    return
  }
  const row = area.dispatches.find((item) => item.tabId === tabId && item.sessionId === sessionId)
  if (
    !row?.origin?.sourceRevision ||
    row.agent !== agent ||
    row.worktreeId !== worktreeId ||
    !latestInChat(area, row) ||
    areas.flatMap((a) => a.dispatches).filter((r) => r.token === row.token).length !== 1
  ) {
    return
  }
  const { origin } = row
  if (
    origin.kind === 'channels' &&
    (!origin.channelId || channelForThread(channels, origin.id) !== origin.channelId)
  ) {
    return
  }
  if (!destinationState(area, channels, row, activeDispatches(areas))) {
    return
  }
  return { profileId, viewer: area, area, row }
}

function ownsChat(state: AppState, pane: Pane, ref: DispatchRef, areas: Area[]): boolean {
  const { row, area, profileId } = ref
  const tab = selectActiveTabForWorktree(state, pane.worktreeId)
  if (
    !profileId ||
    state.activeOrcaProfileId !== profileId ||
    state.orcaProfileSwitching ||
    state.activeView !== 'terminal' ||
    !state.workspaceSessionReady ||
    !tab ||
    !matchesDispatch(row, tab) ||
    currentWorkspaceId(state) !== pane.worktreeId
  ) {
    return false
  }
  const expected = executionHostIdForStructuredTarget(pane.target)
  const actual = structuredAgentSessionTargetForTab(state, tab)
  if (!actual || executionHostIdForStructuredTarget(actual) !== expected) {
    return false
  }
  const links = workspaceCatalog(state)
  const current = matchWorkspace(links, pane.worktreeId, state.activeWorkspaceExecutionHostId)
  if (!current || current.host !== expected || !matchesArea(area, current)) {
    return false
  }
  const status = dispatchStatus(state, links, areas, area, row)
  return status !== 'closed' && status !== 'stale'
}

// Streaming status changes do not require another workspace scan.
function makeOwnerSelector(pane: Pane, ref: DispatchRef, areas: Area[]) {
  let previous: ReturnType<typeof snapshotStructuredAgentSessionOwnerInputs> | undefined
  let tabs: AppState['unifiedTabsByWorktree'][string] | undefined
  let allowed = false
  return (state: AppState) => {
    const active = selectActiveTabForWorktree(state, pane.worktreeId)
    if (
      !active ||
      !matchesDispatch(ref.row, active) ||
      state.activeView !== 'terminal' ||
      !state.workspaceSessionReady ||
      state.activeOrcaProfileId !== ref.profileId ||
      state.orcaProfileSwitching ||
      currentWorkspaceId(state) !== pane.worktreeId
    ) {
      return false
    }
    const next = state.unifiedTabsByWorktree[pane.worktreeId]
    if (!previous || !sameStructuredAgentSessionOwnerInputs(previous, state) || tabs !== next) {
      previous = snapshotStructuredAgentSessionOwnerInputs(state)
      tabs = next
      allowed = ownsChat(state, pane, ref, areas)
    }
    return allowed
  }
}

function openVerified(pane: Pane, ref: DispatchRef): boolean {
  const data = useAreas.getState()
  const current = candidate(data, pane)
  if (
    !current ||
    current.profileId !== ref.profileId ||
    current.row !== ref.row ||
    current.area.id !== ref.area.id ||
    current.area.binding !== ref.area.binding ||
    current.area.instance !== ref.area.instance ||
    current.area.projectId !== ref.area.projectId ||
    !ownsChat(useAppStore.getState(), pane, current, data.areas)
  ) {
    return false
  }
  try {
    openDispatchSource(current)
    return true
  } catch {
    return false
  }
}

function SourceAction({ pane }: { pane: Pane }) {
  const t = useTranslate()
  const data = useAreas()
  const ref = useMemo(() => candidate(data, pane), [data, pane])
  const eligible = useMemo(
    () => (ref ? makeOwnerSelector(pane, ref, data.areas) : () => false),
    [pane, ref, data.areas]
  )
  const verified = useAppStore(eligible)
  if (!ref || !verified) {
    return null
  }
  return (
    <div className="flex shrink-0 items-center px-2" data-native-chat-find-skip>
      <Button
        type="button"
        size="xs"
        variant="chat-tool"
        className="min-w-0"
        onClick={() => {
          if (!openVerified(pane, ref)) {
            toast.error(
              t(
                'aibo.team_chat_changed',
                'The source or chat connection changed. Check the area again.'
              )
            )
          }
        }}
      >
        <CornerUpLeft />
        <span className="truncate">
          {ref.row.origin?.kind === 'channels'
            ? t('aibo.team_chat_post', 'Back to channel post')
            : t('aibo.team_chat_ticket', 'Back to ticket')}
        </span>
      </Button>
    </div>
  )
}

export default memo(function ChatSource(pane: Pane) {
  const linked = useAreas(
    (s) => s.ready && s.areas.some((a) => !a.archived && a.linkedIds.includes(pane.tabId))
  )
  return linked ? <SourceAction pane={pane} /> : null
})

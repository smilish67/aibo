import { Activity, memo, Suspense, useCallback } from 'react'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { PaneCard } from '@/components/tab-group/panel/PaneCard'
import { RetainedPaneHost } from '@/components/tab-group/retained-pane/RetainedPaneHost'
import { ActivityPortalContainer } from '@/components/ui/activity-portal-container'
import { useAppStore } from '@/store'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { ownsActiveAiboTab } from './ownership'

const AiboPane = lazy(() =>
  import('@/components/aibo/AiboPane').then(({ AiboPane }) => ({ default: AiboPane }))
)

const AiboSlot = memo(function AiboSlot({
  tab,
  selected,
  unfocusedSplitGroup,
  focusGroup
}: {
  tab: Tab
  selected: boolean
  unfocusedSplitGroup: boolean
  focusGroup: (groupId: string) => void
}): React.JSX.Element | null {
  const visible = useAppStore((state) => selected && ownsActiveAiboTab(state, tab))
  // Defer restored panes until first use, then keep their local state through switches and moves.
  const visited = useLatchedOpen(visible)
  if (!visited && !visible) {
    return null
  }
  return (
    <RetainedPaneHost
      worktreeId={tab.worktreeId}
      groupId={tab.groupId}
      isVisible={visible}
      unfocusedSplitGroup={unfocusedSplitGroup}
      data-aibo-overlay-tab-id={tab.id}
      onFocusOwningGroup={focusGroup}
    >
      <PaneCard surfaceClassName="bg-background">
        <ActivityPortalContainer visible={visible}>
          <Activity mode={visible ? 'visible' : 'hidden'}>
            <Suspense fallback={null}>
              <AiboPane entityId={tab.entityId} worktreeId={tab.worktreeId} />
            </Suspense>
          </Activity>
        </ActivityPortalContainer>
      </PaneCard>
    </RetainedPaneHost>
  )
})

export default function AiboPaneOverlayLayer({
  worktreeId,
  isWorktreeActive
}: {
  worktreeId: string
  isWorktreeActive: boolean
}): React.JSX.Element {
  const tabs = useAppStore((state) => state.unifiedTabsByWorktree[worktreeId])
  const groups = useAppStore((state) => state.groupsByWorktree[worktreeId])
  const focusedGroupId = useAppStore((state) => state.activeGroupIdByWorktree[worktreeId])
  const focusGroup = useCallback(
    (id: string) => useAppStore.getState().focusGroup(worktreeId, id),
    [worktreeId]
  )
  return (
    <>
      {tabs
        ?.filter((tab) => tab.contentType === 'aibo' && tab.worktreeId === worktreeId)
        .map((tab) => (
          <AiboSlot
            key={tab.id}
            tab={tab}
            selected={
              isWorktreeActive &&
              Boolean(
                groups?.some((group) => group.id === tab.groupId && group.activeTabId === tab.id)
              )
            }
            unfocusedSplitGroup={(groups?.length ?? 0) > 1 && tab.groupId !== focusedGroupId}
            focusGroup={focusGroup}
          />
        ))}
    </>
  )
}

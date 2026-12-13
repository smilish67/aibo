import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { recordedWorkspaceOwner } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { getActiveExecutionHostIdForWorktree } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import type { AppState } from '@/store/types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'

export function ownsActiveAiboTab(state: AppState, tab: Tab): boolean {
  const host = getActiveExecutionHostIdForWorktree(state, tab.worktreeId)
  return Boolean(
    host &&
    isExecutionHostForWorktree(
      state,
      tab.worktreeId,
      host,
      tab.executionHostId ?? recordedWorkspaceOwner(state, tab.worktreeId)
    )
  )
}

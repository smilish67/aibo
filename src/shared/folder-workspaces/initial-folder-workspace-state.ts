import { SETUP_ENTITY } from '../aibo/setup'
import { loadWorkspaceLayoutWithoutReport } from '../workspace-layout/persistence/workspace-layout-load'
import { nameBasedLoadContext } from '../workspace-layout/persistence/workspace-layout-minted-ids'
import { saveWorkspaceLayout } from '../workspace-layout/persistence/workspace-layout-save'
import { applyLayoutCommand } from '../workspace-layout/workspace-layout-commands'
import type { LayoutContext } from '../workspace-layout/workspace-layout-command-types'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import type { PersistedState } from '../orca-profiles/persisted-state-types'
import { projectHostSetupProjectionFromRepos } from '../project/host-setup/project-host-setup-projection'
import type { Repo } from '../repository/repo-types'
import { getRepoMainWorktreeId } from '../worktree/id'
import { worktreeWorkspaceKey } from '../workspace/identity/workspace-scope'

export function createInitialFolderWorkspaceState(
  state: PersistedState,
  repo: Repo,
  setup?: LayoutContext
): PersistedState {
  const repos = [repo]
  const projection = projectHostSetupProjectionFromRepos(repos)
  const worktreeId = getRepoMainWorktreeId(repo)
  const initial: PersistedState = {
    ...state,
    repos,
    projects: [...projection.projects],
    projectHostSetups: [...projection.setups],
    workspaceSession: {
      ...state.workspaceSession,
      activeRepoId: repo.id,
      activeWorktreeId: worktreeId,
      activeWorkspaceKey: worktreeWorkspaceKey(worktreeId),
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      activeTabId: null
    }
  }
  if (setup) {
    initial.workspaceSession = openSetup(initial.workspaceSession, worktreeId, setup)
  }
  return initial
}

function openSetup(
  session: WorkspaceSessionState,
  workspace: string,
  context: LayoutContext
): WorkspaceSessionState {
  const loaded = loadWorkspaceLayoutWithoutReport(
    LOCAL_EXECUTION_HOST_ID,
    session,
    nameBasedLoadContext()
  )
  if (loaded.layout.workspaces[workspace]?.tabs.length) {
    return session
  }
  const tabId = context.mintId()
  const applied = applyLayoutCommand(
    loaded.layout,
    { type: 'openAiboTab', workspace, tabId, entityId: SETUP_ENTITY },
    context
  )
  if (!applied.ok) {
    return session
  }
  const group = applied.model.workspaces[workspace]?.groups.find((g) => g.tabOrder.includes(tabId))
  if (!group) {
    return session
  }
  const { desktopView: view, facts } = loaded
  return saveWorkspaceLayout({
    ...loaded,
    layout: applied.model,
    facts: { ...facts, tabLabels: { ...facts.tabLabels, [workspace]: { [tabId]: 'Aibo' } } },
    desktopView: {
      ...view,
      groups: { ...view.groups, [workspace]: { [group.id]: { activeTabId: tabId } } },
      activeGroupIdByWorktree: { ...view.activeGroupIdByWorktree, [workspace]: group.id },
      activeTabTypeByWorktree: { ...view.activeTabTypeByWorktree, [workspace]: 'aibo' }
    }
  })
}

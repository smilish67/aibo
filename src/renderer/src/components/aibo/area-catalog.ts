import { useMemo } from 'react'
import {
  selectWorktreesByRepo,
  selectFolderWorkspaces
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import {
  getActiveSidebarWorkspaceId,
  folderWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { isWorktreeRetiredByRemoval } from '../../../../shared/worktree/removal/removal-visibility'

export type WorkspaceLink = {
  key: string
  host: ExecutionHostId
  id: string
  title: string
  project: string
  projectId: string
  instance?: string
}

export function workspaceCatalog({
  repos,
  worktreesByRepo,
  folderWorkspaces,
  projectGroups
}: Pick<
  AppState,
  'repos' | 'worktreesByRepo' | 'folderWorkspaces' | 'projectGroups'
>): WorkspaceLink[] {
  const links: WorkspaceLink[] = []
  for (const trees of Object.values(worktreesByRepo)) {
    for (const tree of trees) {
      if (isWorktreeRetiredByRemoval(tree) || tree.isArchived || tree.botOwner) {
        continue
      }
      const repo = repos.find(
        (row) =>
          row.id === tree.repoId && (!tree.hostId || getRepoExecutionHostId(row) === tree.hostId)
      )
      if (!repo) {
        continue
      }
      const host = tree.hostId ?? getRepoExecutionHostId(repo)
      links.push({
        key: composeWorktreeHostIdentity(host, tree.id),
        host,
        id: tree.id,
        projectId: JSON.stringify([host, tree.projectId ?? tree.repoId]),
        project: repo.displayName,
        title: tree.displayName || repo.displayName,
        instance: tree.instanceId
      })
    }
  }
  for (const folder of folderWorkspaces) {
    if (folder.isArchived || folder.botOwner) {
      continue
    }
    const host = getFolderWorkspaceHostId(folder, projectGroups)
    const id = folderWorkspaceKey(folder.id)
    const group = projectGroups.find(
      (group) => group.id === folder.projectGroupId && getRepoExecutionHostId(group) === host
    )
    links.push({
      key: composeWorktreeHostIdentity(host, id),
      id,
      host,
      projectId: JSON.stringify([host, folder.projectId ?? folder.projectGroupId]),
      project: group?.name || folder.name,
      title: folder.name
    })
  }
  return links
}

export function currentWorkspaceId(state: AppState): string | null {
  return getActiveSidebarWorkspaceId(state.activeWorkspaceKey, state.activeWorktreeId)
}

export function matchWorkspace(
  links: WorkspaceLink[],
  id: string | null,
  host: ExecutionHostId | null
): WorkspaceLink | undefined {
  const matches = links.filter((link) => link.id === id && (!host || link.host === host))
  return matches.length === 1 ? matches[0] : undefined
}

export function useCatalog() {
  const repos = useAppStore((s) => s.repos)
  const worktreesByRepo = useAppStore((s) => selectWorktreesByRepo(s))
  const folderWorkspaces = useAppStore((s) => selectFolderWorkspaces(s))
  const projectGroups = useAppStore((s) => s.projectGroups)
  const activeId = useAppStore(currentWorkspaceId)
  const host = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const currentTab = useAppStore((s) => (activeId ? selectActiveTabForWorktree(s, activeId) : null))
  const links = useMemo(
    () => workspaceCatalog({ repos, worktreesByRepo, folderWorkspaces, projectGroups }),
    [repos, worktreesByRepo, folderWorkspaces, projectGroups]
  )
  return { links, workspace: matchWorkspace(links, activeId, host), currentTab }
}

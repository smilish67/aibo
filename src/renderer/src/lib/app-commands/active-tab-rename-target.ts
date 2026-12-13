import type { AppState } from '@/store/types'

export function resolveActiveTabRenameTarget(
  activeWorktreeId: string | null,
  store: Pick<AppState, 'activeTabId' | 'activeTabType' | 'getActiveTab'>
): string | null {
  if (store.activeTabType === 'terminal') {
    return store.activeTabId
  }
  if (
    (store.activeTabType !== 'agent-session' && store.activeTabType !== 'aibo') ||
    !activeWorktreeId
  ) {
    return null
  }
  const activeTab = store.getActiveTab(activeWorktreeId)
  return activeTab?.contentType === store.activeTabType ? activeTab.id : null
}

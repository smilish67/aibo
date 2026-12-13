import type { RefObject } from 'react'
import { getActiveSidebarWorkspaceId } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { BrowserContextMenuRequestedEvent } from '../../../../../../shared/browser/guest-lifecycle/browser-guest-events'
import { webClipContent } from '@/components/aibo/web-clip/clip-content'
import { resolveBrowserSourceUnifiedTab } from '@/lib/browser/workspace/browser-workspace-source-resolution'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { resolveWorktreeOperationRoute } from '@/lib/workspace/ownership/worktree-operation-route'
import { workspaceIsProvenLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import {
  cachedBrowserGuestMetadata,
  subscribeBrowserGuestMetadata
} from '../../host-guest/metadata/browser-guest-metadata-cache'
import { registeredWebContentsIds, webviewRegistry } from '../../host-guest/webview-registry'

type View = RefObject<Electron.WebviewTag | null>

function localPageKey(state: AppState, worktreeId: string, pageId: string): string | undefined {
  const route = resolveWorktreeOperationRoute(state, worktreeId)
  if (
    route?.executionHostId !== 'local' ||
    route.runtimeEnvironmentId !== null ||
    getResolvedExecutionHostIdForWorktree(state, worktreeId) !== 'local' ||
    state.activePendingCreationId ||
    state.browserCertificateFailuresByPageId[pageId] ||
    !state.workspaceSessionReady ||
    !state.activeOrcaProfileId ||
    state.orcaProfileSwitching ||
    state.activeView !== 'terminal' ||
    getActiveSidebarWorkspaceId(state.activeWorkspaceKey, state.activeWorktreeId) !== worktreeId ||
    (state.activeWorkspaceExecutionHostId != null &&
      state.activeWorkspaceExecutionHostId !== 'local') ||
    state.remoteBrowserPageHandlesByPageId[pageId] ||
    !workspaceIsProvenLocal(state, worktreeId)
  ) {
    return
  }

  const tab = resolveBrowserSourceUnifiedTab(state, pageId, worktreeId)
  if (
    !tab ||
    tab.worktreeId !== worktreeId ||
    (tab.executionHostId && tab.executionHostId !== 'local')
  ) {
    return
  }
  // A visible split can own the click even if the adjacent split has keyboard focus.
  const group = state.groupsByWorktree[worktreeId]?.find((item) => item.id === tab.groupId)
  const workspace = state.browserTabsByWorktree[worktreeId]?.find(
    (item) => item.id === tab.entityId
  )
  const pages = state.browserPagesByWorkspace[tab.entityId] ?? []
  const matching = pages.filter((page) => page.id === pageId)
  const page = matching[0]
  if (
    group?.activeTabId !== tab.id ||
    !workspace ||
    workspace.worktreeId !== worktreeId ||
    workspace.clientHost ||
    workspace.activePageId !== pageId ||
    matching.length !== 1 ||
    page.workspaceId !== workspace.id ||
    page.worktreeId !== worktreeId ||
    page.docLocation ||
    page.browserRuntimeEnvironmentId ||
    page.remoteBrowserPageId ||
    page.remoteBrowserPageClientHosted ||
    page.loadError
  ) {
    return
  }
  return JSON.stringify([
    state.activeOrcaProfileId,
    tab.id,
    tab.createdAt,
    tab.groupId,
    workspace.id,
    workspace.createdAt,
    workspace.sessionProfileId,
    workspace.sessionPartition,
    page.createdAt
  ])
}

export function captureBrowserQuote(
  event: BrowserContextMenuRequestedEvent,
  worktreeId: string,
  ref: View
) {
  const { aiboSource, browserPageId: pageId } = event
  const view = ref.current
  if (!aiboSource || !view || event.editable) {
    return
  }
  const content = webClipContent(event.pageUrl, event.selectionText)
  const owner = localPageKey(useAppStore.getState(), worktreeId, pageId)
  if (!content || !owner || cachedBrowserGuestMetadata(view)?.url !== event.pageUrl) {
    return
  }
  // Keep the page identity, never the original event or the full URL, while the draft is reviewed.
  return bindSelection(view, ref, worktreeId, pageId, owner, aiboSource, content)
}

function bindSelection(
  view: Electron.WebviewTag,
  ref: View,
  worktreeId: string,
  pageId: string,
  owner: string,
  source: NonNullable<BrowserContextMenuRequestedEvent['aiboSource']>,
  content: { origin: string; text: string }
) {
  const { guestId, navigationRevision } = source
  const currentPage = () => {
    const metadata = cachedBrowserGuestMetadata(view)
    return (
      ref.current === view &&
      view.isConnected &&
      webviewRegistry.get(pageId) === view &&
      registeredWebContentsIds.get(pageId) === guestId &&
      metadata?.webContentsId === guestId &&
      metadata.browserPageId === pageId &&
      metadata.navigationRevision === navigationRevision &&
      !metadata.loading &&
      !metadata.errorPage &&
      !metadata.loadError &&
      !metadata.hasCertificateFailure
    )
  }
  if (!currentPage()) {
    return
  }

  let revoked = false
  const valid = () =>
    !revoked && currentPage() && localPageKey(useAppStore.getState(), worktreeId, pageId) === owner

  function watch(onLost: () => void) {
    function revoke() {
      if (!revoked) {
        revoked = true
        onLost()
      }
    }
    function navigating(event: Electron.DidStartNavigationEvent) {
      if (event.isMainFrame) {
        revoke()
      }
    }
    view.addEventListener('did-start-navigation', navigating)
    const stopGuest = subscribeBrowserGuestMetadata(pageId, view, (snapshot) => {
      if (!snapshot || !currentPage()) {
        revoke()
      }
    })
    const stopStore = useAppStore.subscribe((state, previous) => {
      if (!samePageInputs(state, previous) && !valid()) {
        revoke()
      }
    })
    if (!valid()) {
      revoke()
    }
    return () => {
      stopStore()
      stopGuest()
      view.removeEventListener('did-start-navigation', navigating)
    }
  }
  return { clip: { ...content, capturedAt: Date.now() }, worktreeId, valid, watch }
}

function samePageInputs(a: AppState, b: AppState): boolean {
  return (
    a.activeOrcaProfileId === b.activeOrcaProfileId &&
    a.orcaProfileSwitching === b.orcaProfileSwitching &&
    a.workspaceSessionReady === b.workspaceSessionReady &&
    a.activeView === b.activeView &&
    a.activeWorkspaceKey === b.activeWorkspaceKey &&
    a.activePendingCreationId === b.activePendingCreationId &&
    a.browserCertificateFailuresByPageId === b.browserCertificateFailuresByPageId &&
    a.groupsByWorktree === b.groupsByWorktree &&
    a.unifiedTabsByWorktree === b.unifiedTabsByWorktree &&
    a.browserTabsByWorktree === b.browserTabsByWorktree &&
    a.browserPagesByWorkspace === b.browserPagesByWorkspace &&
    a.remoteBrowserPageHandlesByPageId === b.remoteBrowserPageHandlesByPageId &&
    sameStructuredAgentSessionOwnerInputs(a, b)
  )
}

export type BrowserQuote = NonNullable<ReturnType<typeof captureBrowserQuote>>

import { useAppStore } from '@/store'
import type { WorkspaceLink } from '../area-catalog'
import { useAreas, type Area } from '../area-store'
import { readRequestAcceptance } from './delegated-reply'
import type { Dispatch } from './delegation'
import { requestChatTab, teamWorkspace } from './team-routing'

type Target = {
  area: Area
  profileId?: string
  worktreeId: string
  sessionId?: string
  tabId?: string
  clientMessageId?: string
  agent: string
  createdAt?: number
}

// The native send result confirms a journal write. Only the matching provider
// acknowledgement can trigger a receipt. No request is sent from this check.
export async function confirmRequest({
  area,
  profileId,
  worktreeId,
  sessionId,
  tabId,
  clientMessageId,
  agent,
  createdAt
}: Target): Promise<NonNullable<Dispatch['acceptance']>> {
  if (!clientMessageId || !profileId || !tabId || !sessionId || area.archived) {
    return 'unconfirmed'
  }
  const sent = { tabId, sessionId, agent, createdAt }
  let initial: WorkspaceLink | undefined
  const lookup = () => {
    const app = useAppStore.getState()
    const state = useAreas.getState()
    const matches = state.areas.filter((a) => a.id === area.id)
    const [live] = matches
    if (
      state.profileId !== profileId ||
      app.activeOrcaProfileId !== profileId ||
      app.orcaProfileSwitching ||
      !app.workspaceSessionReady ||
      !state.ready ||
      state.error ||
      state.conflict ||
      matches.length !== 1 ||
      live.projectId !== area.projectId ||
      live.binding !== area.binding ||
      live.instance !== area.instance
    ) {
      return
    }
    const workspace = teamWorkspace(app, live)
    if (workspace?.id !== worktreeId) {
      return
    }
    initial ??= workspace
    if (workspace.host !== initial.host || workspace.instance !== initial.instance) {
      return
    }
    return requestChatTab(app, workspace, live, state.areas, sent)
  }
  const invalid = new AbortController()
  const stop = useAreas.subscribe(() => {
    if (!lookup()) {
      invalid.abort()
    }
  })
  try {
    const signal = AbortSignal.any([invalid.signal, AbortSignal.timeout(6000)])
    return await readRequestAcceptance(lookup, clientMessageId, signal)
  } catch {
    return 'unconfirmed'
  } finally {
    stop()
  }
}

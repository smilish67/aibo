import { toast } from 'sonner'
import { openExistingStructuredSession } from '@/lib/agent-session/open/open-existing-structured-session'
import {
  callStructuredSessionParty,
  withStructuredSessionRestoreTimeout
} from '@/lib/agent-session/open/structured-session-restore'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { getActiveExecutionHostIdForWorktree } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { matchWorkspace, workspaceCatalog } from '../area-catalog'
import { openAreaSession } from '../sessions/area-session-tabs'
import { matchesSource, tabIdentity, type SessionSnapshot } from './metadata'
import { captureSessions } from './model'
import { translate } from '@/i18n/i18n'

function visitSource(item: SessionSnapshot, worktreeId: string): boolean {
  const state = useAppStore.getState()
  const host = getActiveExecutionHostIdForWorktree(state, worktreeId)
  const links = workspaceCatalog(state)
  if (
    host !== item.host ||
    matchWorkspace(links, worktreeId, host)?.projectId !== item.projectId ||
    !matchesSource(item, matchWorkspace(links, item.worktreeId, item.host))
  ) {
    toast.error(
      translate(
        'aibo.the_original_workspace_has_changed_30dfca',
        'The original workspace has changed or disconnected.'
      )
    )
    return false
  }
  if (item.worktreeId !== worktreeId) {
    const outcome = activateAndRevealWorkspaceWithOutcome(item.worktreeId, {
      executionHostId: item.host,
      providesInitialSurface: true,
      navigationIntent: 'user-open'
    })
    if ('refused' in outcome) {
      if (!outcome.refused.failureNotified) {
        toast.error(
          translate('aibo.original_workspace_not_found_ed3b59', 'Original workspace not found.')
        )
      }
      return false
    }
  }
  return true
}

export async function reopenSession(item: SessionSnapshot, worktreeId: string): Promise<void> {
  if (item.kind === 'terminal') {
    if (!visitSource(item, worktreeId)) {
      return
    }
    // Never launch a shell or replay a command. After activation the native
    // inventory must still own the exact terminal and any known conversation.
    const [current] = captureSessions(item.worktreeId, [item.id], [])
    if (
      current &&
      tabIdentity(item) === tabIdentity(current) &&
      current.providerSessionId === item.providerSessionId
    ) {
      openAreaSession(item.worktreeId, item.id)
    } else {
      toast.error(
        translate(
          'aibo.couldnt_verify_the_original_terminal_4ea14e',
          'Couldn’t verify the original terminal. Its session history is still available.'
        )
      )
    }
    return
  }
  const target = structuredAgentSessionTargetForHost(item.host)
  if (!target) {
    toast.error(
      translate(
        'aibo.this_device_cant_open_the_bbae46',
        'This device can’t open the original chat.'
      )
    )
    return
  }
  await openExistingStructuredSession(
    { workspaceId: item.worktreeId, sessionId: item.entityId },
    {
      target,
      initialize: () => visitSource(item, worktreeId),
      locate: async (address, messageIds) => {
        const found = await withStructuredSessionRestoreTimeout(
          callStructuredSessionParty(target, 'orchestration.partyLocation', address, messageIds)
        )
        const { location } = found
        if (
          (location &&
            (location.kind !== 'chat' ||
              location.sessionId !== item.entityId ||
              location.worktreeId !== item.worktreeId)) ||
          !matchesSource(
            item,
            matchWorkspace(workspaceCatalog(useAppStore.getState()), item.worktreeId, item.host)
          )
        ) {
          return { reason: 'gone', beforeEffects: true }
        }
        return found
      },
      present: (outcome, result) => {
        if (result.kind === 'failed') {
          toast.error(
            outcome === 'gone'
              ? '원래 작업 공간에서 채팅을 찾을 수 없습니다.'
              : '원본 채팅을 열 수 없습니다. 기기 연결을 확인하세요.'
          )
        }
      }
    }
  )
}

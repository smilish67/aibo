import { useAgentMenuObservation } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { readAgentInventoryForTarget } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  getContextualAgentDetectionTargetKeyForWorktree,
  parseAgentDetectionTargetKey
} from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { useAppStore } from '@/store'
import { useAppStateValue, useAppStateViewActive } from '@/store/retained-views/app-state-view'
import type { AppState } from '@/store/types'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { normalizeDisabledTuiAgents } from '../../../../../shared/agent-launch/catalog/tui-agent-selection'
import {
  agentMenuRowReady,
  agentMenuRowSupportsChat,
  orderAgentLaunchPickerAgents
} from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { currentWorkspaceId, type WorkspaceLink } from '../area-catalog'

export type SetupBrains = {
  state: 'loading' | 'offline' | 'error' | 'ready'
  host: ExecutionHostId | undefined
  contextKey: string
  chats: TuiAgent[]
  terminals: TuiAgent[]
  detected: TuiAgent[]
  disabled: TuiAgent[]
  installable: TuiAgent[]
  preferred: TuiAgent | undefined
  refreshing: boolean
  refresh: () => Promise<void>
}

function ownerKey(state: AppState, workspace: WorkspaceLink | undefined) {
  const current = currentWorkspaceId(state)
  if (!workspace) {
    // A missing link for a selected workspace is not evidence of local ownership.
    if (current && current !== FLOATING_TERMINAL_WORKTREE_ID) {
      return undefined
    }
  } else if (
    current !== workspace.id ||
    (state.activeWorkspaceExecutionHostId &&
      state.activeWorkspaceExecutionHostId !== workspace.host) ||
    getResolvedExecutionHostIdForWorktree(state, workspace.id) !== workspace.host
  ) {
    return undefined
  }
  return getContextualAgentDetectionTargetKeyForWorktree(
    state,
    workspace?.id ?? FLOATING_TERMINAL_WORKTREE_ID
  )
}

export function useSetupBrains(workspace: WorkspaceLink | undefined, open = true): SetupBrains {
  const active = useAppStateViewActive() && open
  const id = workspace?.id ?? FLOATING_TERMINAL_WORKTREE_ID
  const key = useAppStateValue((state) => (active ? ownerKey(state, workspace) : undefined))
  const source = parseAgentDetectionTargetKey(key)
  const expected = workspace?.host ?? LOCAL_EXECUTION_HOST_ID
  const owner =
    source?.kind === 'runtime'
      ? toRuntimeExecutionHostId(source.environmentId)
      : source?.kind === 'ssh'
        ? toSshExecutionHostId(source.connectionId)
        : LOCAL_EXECUTION_HOST_ID
  const target =
    owner !== expected
      ? undefined
      : source?.kind === 'local'
        ? { ...source, worktreeId: id, contextKey: source.contextKey ?? 'host' }
        : source
  const host = target ? expected : undefined
  const revision =
    target?.kind === 'runtime' ? getRuntimeEnvironmentRevision(target.environmentId) : undefined

  const { model, detection, hostOnline, preferences, contextKey } = useAgentMenuObservation(
    id,
    Boolean(target),
    target,
    { offerAgentSetup: true }
  )
  const outcome = useAppStateValue(
    (state) => target && readAgentInventoryForTarget(state, target).state
  )
  const ssh = useAppStateValue((state) =>
    target?.kind === 'ssh' ? state.sshConnectionStates.get(target.connectionId)?.status : undefined
  )
  const refused = useAppStateValue(
    (state) => target?.kind === 'local' && state.isLocalAgentInventoryRefused(id)
  )
  const hidden = normalizeDisabledTuiAgents(preferences.disabledTuiAgents)
  const includeDisabled = target?.kind === 'local' && hidden.length > 0
  const all = useDetectedAgents(includeDisabled ? target : undefined, 'all')
  const refreshing = detection.isRefreshing || (includeDisabled && all.isRefreshing)
  const result: SetupBrains = {
    state: active && !target ? 'error' : 'loading',
    host,
    contextKey: JSON.stringify([contextKey, key, workspace?.instance]),
    chats: [],
    terminals: [],
    detected: [],
    disabled: [],
    installable: [],
    preferred: undefined,
    refreshing,
    refresh: async () => {
      if (!target || key !== ownerKey(useAppStore.getState(), workspace)) {
        return
      }
      if (
        target.kind === 'runtime' &&
        getRuntimeEnvironmentRevision(target.environmentId) !== revision
      ) {
        return
      }
      await (includeDisabled ? all.refresh() : detection.refresh())
    }
  }
  if (!target || detection.hostChecking || detection.isLoading || refreshing) {
    return result
  }
  if (
    !hostOnline ||
    refused ||
    detection.hostUnavailableReason ||
    (target.kind === 'ssh' && ssh !== 'connected')
  ) {
    return { ...result, state: 'offline' }
  }
  if (outcome === 'failed' || outcome === 'unsupported' || detection.detectionFailed) {
    return { ...result, state: 'error' }
  }
  if (model.state !== 'settled' || outcome !== 'successful' || (includeDisabled && all.isLoading)) {
    return result
  }
  if (model.pickerContext?.executionHostId !== host) {
    return { ...result, state: 'error', host: undefined }
  }

  const enabled = detection.detectedIds ?? []
  const disabled = hidden.filter((id) =>
    (includeDisabled ? all.detectedIds : enabled)?.includes(id)
  )
  const detected = orderAgentLaunchPickerAgents(model.defaultTuiAgent, [...enabled, ...disabled])
  const rows = model.rows.filter((row) => row.executionHostId === host)
  const ready = rows.filter(agentMenuRowReady)
  const chats = orderAgentLaunchPickerAgents(
    model.defaultTuiAgent,
    ready.filter(agentMenuRowSupportsChat).map((row) => row.agent)
  )
  return {
    ...result,
    state: 'ready',
    detected,
    disabled,
    chats,
    preferred: chats[0],
    terminals: model.terminalPending
      ? []
      : detected.filter((id) => ready.some((row) => row.agent === id)),
    installable: rows.filter((row) => row.kind === 'chat' && row.setup).map((row) => row.agent)
  }
}

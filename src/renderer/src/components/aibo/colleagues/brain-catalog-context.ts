// @protected-copy scope=file
import { translate } from '@/i18n/i18n'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  readChatProgram,
  resolveChatProgramContext
} from '@/lib/agent-session/launch/inventory/host-chat-program'
import {
  buildAgentLaunchRouteInput,
  worktreeLaunchWorkspace
} from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import { structuredAgentLaunchSupported } from '@/lib/agent-session/launch/routing/agent-launch-routing'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { isInheritedAgentLaunchPreferences } from '@/runtime/agent-launch-settings/host-agent-launch-preferences-resource'
import { readAnsweredAgentLaunchPreferencesForWorkspace } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import { readHostStructuredAgentAvailability } from '@/runtime/native-chat/agent-catalogs/host-structured-agent-availability'
import { modelMenuRequestContext } from '@/runtime/native-chat/model-catalogs/model-menu-invalidation'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getRuntimeEnvironmentRegistration } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { useAppStore } from '@/store'
import {
  readRuntimeHostStatusEntry,
  readRuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import { selectWorkspaceByHostTarget } from '@/store/workspaces/selection/workspace-host-target'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgentEnabled } from '../../../../../shared/agent-launch/catalog/tui-agent-selection'
import { isNativeChatAgent } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY,
  AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY
} from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import {
  AGENT_SESSION_CREATE_MESSAGE_RUNTIME_CAPABILITY,
  AGENT_SESSION_CREATE_OPTIONS_MODE_RUNTIME_CAPABILITY
} from '../../../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import { independentAgentModelCatalog } from '../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { runtimeHostContactForEntry } from '../../../../../shared/remote-runtime/host-status/runtime-host-contact'
import { hostWorktreeTarget } from '../../../../../shared/worktree/host-qualified-identity'
import { useAreas } from '../area-store'
import { SessionProblem } from '../sessions/session-html'

export type BrainCatalogQuery = { agent: TuiAgent; worktreeId: string; host: ExecutionHostId }

export function workspaceProblem() {
  return new SessionProblem(
    translate('aibo.team_route_unlinked', 'Check the connected workspace and host.')
  )
}

export function profileProblem() {
  return new SessionProblem(
    translate('aibo.brain_catalog_profile', 'Check the active Aibo profile and try again.')
  )
}

// Other ACP chats can omit the model write even after a successful listing.
export function sessionFreeListing(agent: TuiAgent): boolean {
  return independentAgentModelCatalog(agent) || agent === 'pi'
}

export function brainCatalogContext({ agent, worktreeId, host }: BrainCatalogQuery) {
  const state = useAppStore.getState()
  const { profileId, ready, conflict, error } = useAreas.getState()
  if (
    !profileId ||
    !ready ||
    conflict ||
    error ||
    state.orcaProfileSwitching ||
    state.activeOrcaProfileId !== profileId
  ) {
    throw profileProblem()
  }
  if (typeof host !== 'string' || typeof worktreeId !== 'string') {
    throw workspaceProblem()
  }
  const parsed = parseRoutableExecutionHostId(host)
  const worktree = toRuntimeWorktreeSelector(worktreeId)
  if (
    !parsed ||
    parsed.id !== host ||
    !state.workspaceSessionReady ||
    !worktreeId ||
    (state.activeWorktreeId === worktreeId &&
      state.activeWorkspaceExecutionHostId != null &&
      state.activeWorkspaceExecutionHostId !== host) ||
    worktree !== `id:${worktreeId}`
  ) {
    throw workspaceProblem()
  }
  const tree = selectWorkspaceByHostTarget(
    state,
    hostWorktreeTarget({ id: worktreeId, hostId: host })
  )
  if (
    !tree?.path?.trim() ||
    tree.removing ||
    tree.isArchived ||
    tree.botOwner ||
    getResolvedExecutionHostIdForWorktree(state, worktreeId) !== host
  ) {
    throw workspaceProblem()
  }
  if (parsed.kind === 'ssh') {
    return
  }
  const workspace = worktreeLaunchWorkspace(worktreeId)
  const owner = resolveChatProgramContext(state, workspace)
  const { target, hostCapabilities, runtimeId, pairingRevision } = owner
  if (
    !target ||
    owner.executionHostId !== host ||
    executionHostIdForStructuredTarget(target) !== host
  ) {
    throw workspaceProblem()
  }
  const registration =
    target.kind === 'environment'
      ? getRuntimeEnvironmentRegistration(target.environmentId)
      : undefined
  if (target.kind === 'environment') {
    const entry = readRuntimeHostStatusEntry(target.environmentId)
    if (
      !registration ||
      registration.revision !== pairingRevision ||
      !runtimeId ||
      (entry?.snapshot && entry.snapshot.pairingRevision !== pairingRevision) ||
      runtimeHostContactForEntry(entry).verdict !== 'live'
    ) {
      throw workspaceProblem()
    }
  }
  if (
    !state.settings ||
    !isNativeChatAgent(agent) ||
    !sessionFreeListing(agent) ||
    !hostCapabilities?.includes(AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY) ||
    !hostCapabilities.includes(AGENT_SESSION_CREATE_MESSAGE_RUNTIME_CAPABILITY) ||
    !hostCapabilities.includes(AGENT_SESSION_CREATE_OPTIONS_MODE_RUNTIME_CAPABILITY)
  ) {
    return
  }
  const preferences = readAnsweredAgentLaunchPreferencesForWorkspace(state, workspace)
  if (
    !preferences ||
    isInheritedAgentLaunchPreferences(preferences) ||
    !isTuiAgentEnabled(agent, preferences.disabledTuiAgents)
  ) {
    return
  }
  const route = buildAgentLaunchRouteInput(state, { agent, workspace })
  const availability = readHostStructuredAgentAvailability(host, runtimeId, pairingRevision)
  if (availability.state === 'received') {
    const row = availability.byAgent.get(agent)
    if (!row || row.state === 'refused') {
      return
    }
    route.hostStructuredAgents = [...availability.byAgent.keys()]
  }
  if (
    !structuredAgentLaunchSupported(route) ||
    (target.kind === 'environment' &&
      (!route.clientCapabilities?.includes(AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY) ||
        !route.clientCapabilities.includes(AGENT_SESSION_CREATE_MESSAGE_RUNTIME_CAPABILITY)))
  ) {
    return
  }
  const detected = readDetectedAgentsForWorktree(state, worktreeId)
  const program = readChatProgram(readRuntimeStatuses(), agent, owner, detected)
  if (program !== 'available' && !(program === 'unknown' && detected?.includes(agent))) {
    return
  }
  return {
    target,
    registration,
    profileId,
    worktree,
    relist: hostCapabilities.includes(AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY),
    pin:
      target.kind === 'environment'
        ? {
            expectedEnvironmentPairingRevision: pairingRevision,
            expectedEnvironmentRuntimeId: runtimeId ?? undefined
          }
        : {},
    key: JSON.stringify([
      profileId,
      tree.path,
      tree.instanceId,
      tree.createdAt,
      tree.repoId,
      tree.projectId,
      state.activeWorktreeId === worktreeId,
      route.projectRuntime,
      owner.revision,
      target.kind === 'environment' ? modelMenuRequestContext(target) : undefined
    ])
  }
}

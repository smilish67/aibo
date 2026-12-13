// @protected-copy scope=file
import { translate } from '@/i18n/i18n'
import { subscribeHostAgentLaunchSettings } from '@/runtime/agent-launch-settings/agent-launch-settings-transport'
import { subscribeModelMenuInvalidation } from '@/runtime/native-chat/model-catalogs/model-menu-invalidation'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import {
  onRuntimeEnvironmentsRetired,
  onRuntimeEnvironmentRevisionsChanged
} from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { useAppStore } from '@/store'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-wire'
import type { StructuredAgentCreateSupportReply } from '../../../../../shared/agent-session/lifecycle/operations/structured-agent-create-support-reply'
import { isPiModelOptionId } from '../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-pi'
import { AGENT_MODEL_CATALOG_REQUEST_TIMEOUT_MS } from '../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-request-timeout'
import { classifyAgentModels } from '../../../../../shared/agent-session/options/model-catalog/legacy-agent-models'
import { finishedListingIds } from '../../../../../shared/agent-session/options/model-catalog/structured-agent-session-listing-verified-ids'
import { AgentSessionSelectionSchema } from '../../../../../shared/agent-session/options/protocol/agent-session-execution-options'
import { structuralValuesEqual } from '../../../../../shared/collections/structural-value-equality'
import {
  throwIfSignalAborted,
  waitForPromiseWithSignal
} from '../../../../../shared/concurrency/abort-signal-reason'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { hasRuntimeRpcErrorCode } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import { useAreas } from '../area-store'
import { SessionProblem } from '../sessions/session-html'
import {
  brainCatalogContext,
  type BrainCatalogQuery,
  profileProblem,
  workspaceProblem
} from './brain-catalog-context'

type BrainModel = { id: string; label: string }

function changed() {
  return new SessionProblem(
    translate(
      'aibo.brain_catalog_changed',
      'The chat settings or connection changed. Check the models again.'
    )
  )
}

function catalogFailure() {
  return new SessionProblem(
    translate('aibo.brain_catalog_failed', 'Could not read chat models from this host. Try again.')
  )
}

const localSettings = [
  'agentDefaultArgs',
  'agentLaunchChoices',
  'agentPermissionDefault',
  'agentPermissionOverrides',
  'httpProxyUrl',
  'httpProxyBypassRules',
  'terminalWindowsShell',
  'nativeChatPermissionMode',
  'disabledTuiAgents',
  'nativeChatSessionOptions',
  'nativeChatInheritShellEnvironment',
  'nativeChatShellEnvironmentVariables'
] as const

const workspaceInputs = [
  'worktreesByRepo',
  'folderWorkspaces',
  'repos',
  'projectGroups',
  'projects',
  'restoredRuntimeHostIdByWorkspaceSessionKey'
] as const

function captureBrainCatalogContext(query: BrainCatalogQuery, caller: AbortSignal) {
  throwIfSignalAborted(caller)
  const initial = brainCatalogContext(query)
  if (!initial) {
    return
  }
  const retired = new AbortController()
  const signal = AbortSignal.any([caller, retired.signal])
  const timeout = setTimeout(
    () => retired.abort(catalogFailure()),
    AGENT_MODEL_CATALOG_REQUEST_TIMEOUT_MS
  )
  const check = () => {
    throwIfSignalAborted(signal)
    const next = brainCatalogContext(query)
    if (!next || next.registration !== initial.registration || next.key !== initial.key) {
      throw changed()
    }
  }
  const invalidate = () => retired.abort(changed())
  const releases = [
    subscribeModelMenuInvalidation(initial.target, invalidate),
    useAreas.subscribe((data) => {
      if (data.profileId !== initial.profileId || !data.ready || data.error || data.conflict) {
        retired.abort(profileProblem())
      }
    }),
    useAppStore.subscribe((state, previous) => {
      if (state.orcaProfileSwitching || state.activeOrcaProfileId !== initial.profileId) {
        retired.abort(profileProblem())
      } else if (
        !state.workspaceSessionReady ||
        (state.activeWorktreeId === query.worktreeId) !==
          (previous.activeWorktreeId === query.worktreeId) ||
        (state.activeWorktreeId === query.worktreeId &&
          state.activeWorkspaceExecutionHostId !== previous.activeWorkspaceExecutionHostId)
      ) {
        retired.abort(workspaceProblem())
      } else if (
        initial.target.kind === 'local' &&
        state.settings !== previous.settings &&
        localSettings.some(
          (key) => !structuralValuesEqual(state.settings?.[key], previous.settings?.[key])
        )
      ) {
        invalidate()
      } else if (workspaceInputs.some((key) => state[key] !== previous[key])) {
        // A workspace removed and restored between replies is still a different request.
        try {
          check()
        } catch (error) {
          retired.abort(error instanceof SessionProblem ? error : workspaceProblem())
        }
      }
    })
  ]
  const { target } = initial
  if (target.kind === 'environment') {
    releases.push(
      onRuntimeEnvironmentsRetired((ids) => {
        if (ids.includes(target.environmentId)) {
          retired.abort(workspaceProblem())
        }
      }),
      onRuntimeEnvironmentRevisionsChanged((ids) => {
        if (ids.includes(target.environmentId)) {
          invalidate()
        }
      }),
      subscribeHostAgentLaunchSettings((owner) => {
        if (owner.environmentId === target.environmentId) {
          invalidate()
        }
      })
    )
  }
  return {
    ...initial,
    signal,
    check,
    release: () => {
      clearTimeout(timeout)
      releases.forEach((release) => release())
    }
  }
}

const unsafeText = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u

function listedModels(agent: TuiAgent, catalog: AgentSessionModelCatalogResult): BrainModel[] {
  if (
    (catalog?.origin !== 'probe' && catalog?.origin !== 'live-session') ||
    !Number.isFinite(catalog.fetchedAt) ||
    catalog.fetchedAt < 0 ||
    catalog.waitExpired ||
    !finishedListingIds(catalog)
  ) {
    return []
  }
  const { hidden } = classifyAgentModels(agent, catalog.models)
  const rows = new Map<string, BrainModel>()
  for (const { id, label } of catalog.models) {
    if (
      !id ||
      id !== id.trim() ||
      id === 'default' ||
      id.startsWith('-') ||
      unsafeText.test(id) ||
      hidden.has(id) ||
      rows.has(id) ||
      !AgentSessionSelectionSchema.safeParse({ model: id }).success ||
      (agent === 'pi' && !isPiModelOptionId(id)) ||
      typeof label !== 'string' ||
      !label.trim() ||
      label.length > 512 ||
      unsafeText.test(label)
    ) {
      continue
    }
    rows.set(id, { id, label: label.trim() })
  }
  return [...rows.values()]
}

/** A user-requested new-chat lookup. Never infer membership from launch seeds or terminal models. */
export async function readBrainModels(input: {
  agent: TuiAgent
  worktreeId: string
  host: ExecutionHostId
  signal: AbortSignal
  refresh?: boolean
}): Promise<readonly BrainModel[]> {
  const { agent, worktreeId, host, refresh } = input
  const context = captureBrainCatalogContext({ agent, worktreeId, host }, input.signal)
  if (!context) {
    return []
  }
  const { target, signal, check, worktree, pin } = context
  const read = <T>(
    method: 'agentSession.createSupport' | 'agentSession.modelCatalog',
    flags?: { waitForListing: true; relist?: true }
  ) => {
    return waitForPromiseWithSignal(
      callStructuredAgentSession<T>(
        target,
        method,
        { agent, worktree, ...flags },
        {
          ...pin,
          signal,
          abortableLocal: true,
          beforeSend: check
        }
      ),
      signal
    )
  }
  try {
    const support = await read<StructuredAgentCreateSupportReply>('agentSession.createSupport')
    check()
    if (support?.reason === 'workspace-access') {
      throw workspaceProblem()
    }
    if (support?.supported !== true || support.reason !== undefined) {
      return []
    }
    // A relist must wait for the listing it starts. Subsequent reads only follow that listing.
    const relist = refresh === true && context.relist
    // Match agent models' bound of 16 progress reads within one deadline.
    for (let attempt = 0; attempt <= 16; attempt++) {
      const result = await read<AgentSessionModelCatalogResult>(
        'agentSession.modelCatalog',
        attempt > 0
          ? { waitForListing: true }
          : relist
            ? { waitForListing: true, relist: true }
            : undefined
      )
      check()
      if (result?.listingInProgress !== true || result.waitExpired) {
        return listedModels(agent, result)
      }
    }
    return []
  } catch (error) {
    check()
    if (error instanceof SessionProblem) {
      throw error
    }
    if (
      hasRuntimeRpcErrorCode(error, 'selector_not_found') ||
      hasRuntimeRpcErrorCode(error, 'resource_server_mismatch')
    ) {
      throw workspaceProblem()
    }
    if (
      [
        'method_not_found',
        'structured_agent_session_unsupported',
        'capability_unsupported',
        'forbidden'
      ].some((code) => hasRuntimeRpcErrorCode(error, code))
    ) {
      return []
    }
    throw catalogFailure()
  } finally {
    context.release()
  }
}

import { isSafePersistedRecordKey } from '../agent-session/view/pane-key-timestamp-record'
import { LOCAL_EXECUTION_HOST_ID, type ExecutionHostId } from '../execution-host/execution-host'
import { jsonProperty } from '../json-stream/json-value-property'
import { parseBrainProposal, type BrainProposal } from './brain-proposal'

export type BrainRegistrationId = `brain:${string}`

export type BrainScope = Readonly<{
  profileId: string
  executionHostId: ExecutionHostId
  hostInstanceId: string
}>

// The host owns the selected location and the file handle. Neither is a command or a path here.
export type VerifiedBrainFile = BrainScope &
  Readonly<{
    selectionId: string
    fileId: string
    sha256: string
  }>

const reviewed = Symbol('brain-review')

export type BrainReview = Readonly<{
  [reviewed]: true
  proposal: BrainProposal
  file: VerifiedBrainFile
  replaces: BrainRegistrationId | null
}>

export type BrainDecision =
  | { decision: 'cancelled' }
  | { decision: 'approved'; review: BrainReview; registrationId: string }

type Retirement = 'revoked' | 'replaced' | 'file-changed'
type ApprovedBrain = VerifiedBrainFile & Readonly<{ state: 'approved'; proposal: BrainProposal }>
type RetiredBrain = BrainScope & Readonly<{ state: Retirement }>
type BrainRegistration = Readonly<{ registrationId: BrainRegistrationId }> &
  (ApprovedBrain | RetiredBrain)

// Host-owned snapshots include retired IDs to prevent reuse.
export type BrainRegistry = readonly BrainRegistration[]

export function isBrainKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(value) &&
    isSafePersistedRecordKey(value)
  )
}

export function isBrainRegistrationId(value: unknown): value is BrainRegistrationId {
  return typeof value === 'string' && /^brain:[0-9a-f]{32}$/u.test(value)
}

export function sameBrainScope(left: BrainScope, right: BrainScope): boolean {
  return (
    left.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    right.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    left.profileId === right.profileId &&
    left.hostInstanceId === right.hostInstanceId
  )
}

function snapshotFile(input: unknown): VerifiedBrainFile | undefined {
  const profileId = jsonProperty(input, 'profileId')
  const executionHostId = jsonProperty(input, 'executionHostId')
  const hostInstanceId = jsonProperty(input, 'hostInstanceId')
  const selectionId = jsonProperty(input, 'selectionId')
  const fileId = jsonProperty(input, 'fileId')
  const sha256 = jsonProperty(input, 'sha256')
  if (
    executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    !isBrainKey(profileId) ||
    !isBrainKey(hostInstanceId) ||
    hostInstanceId === LOCAL_EXECUTION_HOST_ID ||
    !isBrainKey(selectionId) ||
    !isBrainKey(fileId) ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(sha256)
  ) {
    return
  }
  return Object.freeze({ profileId, executionHostId, hostInstanceId, selectionId, fileId, sha256 })
}

export function prepareBrainReview(
  bytes: Uint8Array,
  selection: VerifiedBrainFile,
  replaces: BrainRegistrationId | null = null
): BrainReview | undefined {
  const proposal = parseBrainProposal(bytes)
  const file = snapshotFile(selection)
  if (!proposal || !file || (replaces !== null && !isBrainRegistrationId(replaces))) {
    return
  }
  const review = { [reviewed]: true as const, proposal, file, replaces }
  // A copy with substituted fields must not carry the original review marker.
  Object.defineProperty(review, reviewed, { enumerable: false })
  return Object.freeze(review)
}

function sameFileVersion(left: VerifiedBrainFile, right: VerifiedBrainFile): boolean {
  return left.fileId === right.fileId && left.sha256 === right.sha256
}

function retire(
  registry: BrainRegistry,
  entry: BrainRegistration,
  state: Retirement
): BrainRegistry {
  const { registrationId, profileId, executionHostId, hostInstanceId } = entry
  const retired = Object.freeze({
    registrationId,
    profileId,
    executionHostId,
    hostInstanceId,
    state
  })
  return Object.freeze(registry.map((row) => (row === entry ? retired : row)))
}

// Commit only a trusted user's decision against the same file rechecked after the dialog.
export function registerBrain(
  registry: BrainRegistry,
  decision: BrainDecision,
  rechecked: VerifiedBrainFile | undefined
): BrainRegistry | undefined {
  if (decision.decision !== 'approved') {
    return
  }
  const { review, registrationId } = decision
  const file = snapshotFile(rechecked)
  if (
    !file ||
    !review ||
    !Object.hasOwn(review, reviewed) ||
    !Object.isFrozen(review) ||
    !isBrainRegistrationId(registrationId) ||
    registry.some((row) => row.registrationId === registrationId) ||
    !sameBrainScope(file, review.file) ||
    file.selectionId !== review.file.selectionId ||
    !sameFileVersion(file, review.file)
  ) {
    return
  }
  const active = registry.filter(
    (row) =>
      row.state === 'approved' &&
      sameBrainScope(row, file) &&
      row.proposal.id === review.proposal.id
  )
  const [old] = active
  if (active.length > 1 || (old?.registrationId ?? null) !== review.replaces) {
    return
  }
  const next = old ? retire(registry, old, 'replaced') : registry
  const registration: BrainRegistration = Object.freeze({
    ...file,
    registrationId,
    proposal: review.proposal,
    state: 'approved' as const
  })
  return Object.freeze([...next, registration])
}

export function findBrainRegistration(
  registry: BrainRegistry,
  registrationId: unknown
): BrainRegistration | undefined {
  if (!isBrainRegistrationId(registrationId)) {
    return
  }
  const matches = registry.filter((row) => row.registrationId === registrationId)
  return matches.length === 1 ? matches[0] : undefined
}

export function revokeBrain(
  registry: BrainRegistry,
  scope: BrainScope,
  registrationId: BrainRegistrationId
): BrainRegistry | undefined {
  const entry = findBrainRegistration(registry, registrationId)
  if (entry?.state === 'approved' && sameBrainScope(entry, scope)) {
    return retire(registry, entry, 'revoked')
  }
  return undefined
}

export type BrainObservation = Readonly<{
  registrationId: BrainRegistrationId
  file: VerifiedBrainFile
  availability: 'ready' | 'authentication-required' | 'offline'
}>

type BrainFileState =
  | Retirement
  | 'registration-missing'
  | 'scope-mismatch'
  | 'unverified'
  | BrainObservation['availability']

export function checkBrainRegistration(
  registry: BrainRegistry,
  scope: BrainScope,
  registrationId: BrainRegistrationId,
  observation: BrainObservation | undefined
): { registry: BrainRegistry; state: BrainFileState } {
  const entry = findBrainRegistration(registry, registrationId)
  if (!entry) {
    return { registry, state: 'registration-missing' }
  }
  if (!sameBrainScope(entry, scope)) {
    return { registry, state: 'scope-mismatch' }
  }
  if (entry.state !== 'approved') {
    const state = entry.state
    return {
      registry,
      state:
        state === 'revoked' || state === 'replaced' || state === 'file-changed'
          ? state
          : 'unverified'
    }
  }
  if (!observation || observation.registrationId !== registrationId) {
    return { registry, state: 'unverified' }
  }
  const file = snapshotFile(observation.file)
  if (!file || !sameBrainScope(file, scope) || file.selectionId !== entry.selectionId) {
    return { registry, state: 'unverified' }
  }
  // Only confirmed replacement at the selected location retires this approval permanently.
  if (!sameFileVersion(file, entry)) {
    return { registry: retire(registry, entry, 'file-changed'), state: 'file-changed' }
  }
  const state = observation.availability
  return {
    registry,
    state:
      state === 'ready' || state === 'offline' || state === 'authentication-required'
        ? state
        : 'unverified'
  }
}

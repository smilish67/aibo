import { jsonProperty } from '../json-stream/json-value-property'
import type { ColleagueFolderKey } from './colleague-folder'
import {
  checkBrainRegistration,
  findBrainRegistration,
  isBrainKey,
  isBrainRegistrationId,
  sameBrainScope,
  type BrainObservation,
  type BrainRegistrationId,
  type BrainRegistry,
  type BrainScope
} from './brain-registry'

type PersonKey = Readonly<ColleagueFolderKey>
export type BrainRecipient = PersonKey & BrainScope
export type BrainBinding = PersonKey & Readonly<{ registrationId: BrainRegistrationId }>

type BlockedState =
  | 'unlinked'
  | 'invalid-binding'
  | 'recipient-mismatch'
  | 'registry-unavailable'
  | Exclude<ReturnType<typeof checkBrainRegistration>['state'], 'ready'>

export type BrainConnection =
  | { state: BlockedState; canSend: false }
  | { state: 'ready'; canSend: true; registrationId: BrainRegistrationId }

function bindingFor(key: unknown, registrationId: unknown): BrainBinding | undefined {
  const profileId = jsonProperty(key, 'profileId')
  const areaId = jsonProperty(key, 'areaId')
  const personId = jsonProperty(key, 'personId')
  if (
    isBrainKey(profileId) &&
    isBrainKey(areaId) &&
    isBrainKey(personId) &&
    isBrainRegistrationId(registrationId)
  ) {
    return Object.freeze({ profileId, areaId, personId, registrationId })
  }
  return undefined
}

// A separate user choice binds an existing colleague. Registration never calls this.
export function bindColleagueBrain(
  registry: BrainRegistry,
  recipient: BrainRecipient,
  registrationId: BrainRegistrationId
): BrainBinding | undefined {
  const entry = findBrainRegistration(registry, registrationId)
  if (entry?.state === 'approved' && sameBrainScope(entry, recipient)) {
    return bindingFor(recipient, entry.registrationId)
  }
  return undefined
}

function readBinding(value: unknown): BrainBinding | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return
  }
  const proto = Object.getPrototypeOf(value)
  if (
    (proto !== Object.prototype && proto !== null) ||
    Reflect.ownKeys(value).length !== 4 ||
    Object.keys(value).length !== 4
  ) {
    return
  }
  return bindingFor(value, jsonProperty(value, 'registrationId'))
}

// Keep the resulting registry on the host. Only connection is a display-safe projection.
export function checkBrainConnection(
  registry: BrainRegistry | undefined,
  recipient: BrainRecipient,
  savedBinding: unknown,
  observation?: BrainObservation
): { registry: BrainRegistry | undefined; connection: BrainConnection } {
  if (savedBinding === undefined) {
    return { registry, connection: { state: 'unlinked', canSend: false } }
  }
  const binding = readBinding(savedBinding)
  if (!binding) {
    return { registry, connection: { state: 'invalid-binding', canSend: false } }
  }
  if (
    binding.profileId !== recipient.profileId ||
    binding.areaId !== recipient.areaId ||
    binding.personId !== recipient.personId
  ) {
    return { registry, connection: { state: 'recipient-mismatch', canSend: false } }
  }
  if (!registry) {
    return { registry, connection: { state: 'registry-unavailable', canSend: false } }
  }
  const { registrationId } = binding
  const result = checkBrainRegistration(registry, recipient, registrationId, observation)
  const { state } = result
  return {
    registry: result.registry,
    connection:
      state === 'ready' ? { state, canSend: true, registrationId } : { state, canSend: false }
  }
}

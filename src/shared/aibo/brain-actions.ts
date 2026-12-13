import { jsonProperty } from '../json-stream/json-value-property'
import { isBrainKey, isBrainRegistrationId, type BrainRegistrationId } from './brain-registry'

export type BrainRequest = { profileId: string } & (
  | { action: 'list' | 'register' }
  | { action: 'revoke'; registrationId: BrainRegistrationId }
)

export type BrainEntry = { registrationId: BrainRegistrationId; id: string; name: string }
export type BrainResult = {
  status:
    | 'ok'
    | 'registered'
    | 'revoked'
    | 'cancelled'
    | 'invalid-proposal'
    | 'invalid-binary'
    | 'probe-failed'
    | 'background'
    | 'unavailable'
    | 'busy'
  entries?: BrainEntry[]
}

export function parseBrainRequest(raw: unknown): BrainRequest | undefined {
  if (typeof raw !== 'object' || !raw || Array.isArray(raw)) {
    return
  }
  const value = raw
  const profileId = jsonProperty(value, 'profileId')
  const action = jsonProperty(value, 'action')
  if (!isBrainKey(profileId)) {
    return
  }
  const count = Reflect.ownKeys(value).length
  if (count === 2 && (action === 'list' || action === 'register')) {
    return { profileId, action }
  }
  const registrationId = jsonProperty(value, 'registrationId')
  if (count === 3 && action === 'revoke' && isBrainRegistrationId(registrationId)) {
    return { profileId, action, registrationId }
  }
  return undefined
}

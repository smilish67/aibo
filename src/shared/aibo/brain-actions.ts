import { jsonProperty } from '../json-stream/json-value-property'
import { isBrainKey, isBrainRegistrationId, type BrainRegistrationId } from './brain-registry'

export type BrainRequest = { profileId: string } & (
  | { action: 'list' | 'register' | 'discover' }
  | { action: 'review'; digest: string }
  | { action: 'inspect' | 'revoke'; registrationId: BrainRegistrationId }
)

export type BrainEntry = { registrationId: BrainRegistrationId; id: string; name: string }
export type BrainProposals = {
  items: { id: string; name: string; digest: string }[]
  skipped: number
  truncated: boolean
}
export type BrainResult = {
  status:
    | 'ok'
    | 'registered'
    | 'revoked'
    | 'cancelled'
    | 'invalid-proposal'
    | 'stale-proposal'
    | 'invalid-binary'
    | 'probe-failed'
    | 'background'
    | 'unavailable'
    | 'busy'
  entries?: BrainEntry[]
  proposals?: BrainProposals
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
  if (count === 2 && (action === 'list' || action === 'register' || action === 'discover')) {
    return { profileId, action }
  }
  if (count === 3 && action === 'review') {
    const digest = jsonProperty(value, 'digest')
    if (typeof digest === 'string' && /^[0-9a-f]{64}$/u.test(digest)) {
      return { profileId, action, digest }
    }
  }
  const registrationId = jsonProperty(value, 'registrationId')
  if (
    count === 3 &&
    (action === 'inspect' || action === 'revoke') &&
    isBrainRegistrationId(registrationId)
  ) {
    return { profileId, action, registrationId }
  }
  return undefined
}

import { jsonObject } from '../json-stream/json-value-property'
import type { BrainBinding } from './brain-connection'
import { isBrainKey, isBrainRegistrationId } from './brain-registry'

export type BrainAsk = BrainBinding &
  Readonly<{
    requestId: string
    name: string
    prompt: string
  }>

export type BrainAnswer =
  | { status: 'answered'; requestId: string; text: string }
  | { status: 'background' | 'cancelled' | 'unavailable' | 'uncertain' | 'busy' | 'failed' }

export function isAskId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)
  )
}

// The recipient, never a command, location, model override or conversation handle.
export function parseBrainAsk(value: unknown): BrainAsk | undefined {
  const row = jsonObject(value)
  if (!row || Reflect.ownKeys(row).length !== 7 || Object.keys(row).length !== 7) {
    return
  }
  const { profileId, areaId, personId, registrationId, requestId, name, prompt } = row
  if (
    !isBrainKey(profileId) ||
    !isBrainKey(areaId) ||
    !isBrainKey(personId) ||
    !isBrainRegistrationId(registrationId) ||
    !isAskId(requestId) ||
    typeof name !== 'string' ||
    !name ||
    name !== name.trim() ||
    name.length > 80 ||
    /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(name) ||
    typeof prompt !== 'string' ||
    !prompt.trim() ||
    prompt.length > 8192 ||
    !prompt.isWellFormed() ||
    prompt.includes('\0')
  ) {
    return
  }
  return Object.freeze({ profileId, areaId, personId, registrationId, requestId, name, prompt })
}

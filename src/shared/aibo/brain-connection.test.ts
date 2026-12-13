import { expect, it } from 'vitest'
import { bindColleagueBrain, checkBrainConnection } from './brain-connection'
import {
  prepareBrainReview,
  registerBrain,
  revokeBrain,
  type BrainObservation,
  type BrainRegistrationId,
  type VerifiedBrainFile
} from './brain-registry'

const source = new TextEncoder().encode(
  '{"format":"aibo.brain","version":1,"id":"org.example.agent","name":"하늘","protocol":"acp-stdio"}'
)
const scope = {
  profileId: 'local-default',
  executionHostId: 'local',
  hostInstanceId: 'installation-a'
} as const
const recipient = { ...scope, areaId: 'area-1', personId: 'person-1' }
const file: VerifiedBrainFile = {
  ...scope,
  selectionId: 'choice-1',
  fileId: 'file-1',
  sha256: 'a'.repeat(64)
}
const first = 'brain:11111111111111111111111111111111'
const second = 'brain:22222222222222222222222222222222'
const ready: BrainObservation = { registrationId: first, file, availability: 'ready' }

function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('Expected an accepted transition')
  }
  return value
}

function approval(
  registrationId: string,
  selected = file,
  replaces: BrainRegistrationId | null = null
) {
  const review = required(prepareBrainReview(source, selected, replaces))
  return { decision: 'approved' as const, review, registrationId }
}

function linked() {
  const registry = required(registerBrain([], approval(first), file))
  const binding = required(bindColleagueBrain(registry, recipient, first))
  return { registry, binding }
}

it('requires explicit approval with a fresh registration ID and the same verified selection', () => {
  const selected = { ...file }
  const decision = approval(first, selected)
  selected.sha256 = 'b'.repeat(64)
  expect(decision.review.file).toStrictEqual(file)
  expect(Object.isFrozen(decision.review.file)).toBe(true)
  expect(registerBrain([], { decision: 'cancelled' }, file)).toBeUndefined()
  expect(registerBrain([], decision, undefined)).toBeUndefined()
  const copied = structuredClone(decision)
  Object.freeze(copied.review)
  expect(registerBrain([], copied, file)).toBeUndefined()
  const substituted = Object.freeze({ ...decision.review, file: selected })
  expect(registerBrain([], { ...decision, review: substituted }, selected)).toBeUndefined()
  for (const id of ['org.example.agent', 'codex', 'brain:1', '__proto__', '']) {
    expect(registerBrain([], approval(id), file)).toBeUndefined()
  }
  const changed: VerifiedBrainFile[] = [
    { ...file, executionHostId: 'runtime:other' },
    { ...file, profileId: 'other' },
    { ...file, hostInstanceId: 'installation-b' },
    { ...file, selectionId: 'choice-2' },
    { ...file, fileId: 'file-2' },
    selected
  ]
  for (const current of changed) {
    expect(registerBrain([], decision, current)).toBeUndefined()
  }
})

it('requires a local selection, safe opaque keys and a full SHA-256 value before review', () => {
  const invalid: VerifiedBrainFile[] = [
    { ...file, executionHostId: 'ssh:other' },
    { ...file, profileId: '../p' },
    { ...file, hostInstanceId: '' },
    { ...file, hostInstanceId: 'local' },
    { ...file, selectionId: 'file:///tmp/program' },
    { ...file, fileId: 'constructor' },
    { ...file, sha256: 'A'.repeat(64) },
    { ...file, sha256: 'a'.repeat(63) },
    Object.defineProperty({ ...file }, 'fileId', { get: () => 'file-1' })
  ]
  for (const current of invalid) {
    expect(prepareBrainReview(source, current)).toBeUndefined()
  }
  expect(prepareBrainReview(new Uint8Array(), file)).toBeUndefined()
})

it('keeps approval, explicit binding, runtime authentication and send readiness separate', () => {
  const { binding, registry } = linked()
  expect(binding).toStrictEqual({
    profileId: 'local-default',
    areaId: 'area-1',
    personId: 'person-1',
    registrationId: first
  })
  expect(Object.isFrozen(binding)).toBe(true)
  expect(Object.isFrozen(registry[0])).toBe(true)
  expect(checkBrainConnection(registry, recipient, undefined, ready).connection).toStrictEqual({
    state: 'unlinked',
    canSend: false
  })
  expect(checkBrainConnection(registry, recipient, binding).connection).toStrictEqual({
    state: 'unverified',
    canSend: false
  })
  for (const availability of ['authentication-required', 'offline'] as const) {
    const result = checkBrainConnection(registry, recipient, binding, { ...ready, availability })
    expect(result.connection).toStrictEqual({ state: availability, canSend: false })
    expect(result.registry).toBe(registry)
  }
  expect(checkBrainConnection(registry, recipient, binding, ready).connection).toStrictEqual({
    state: 'ready',
    canSend: true,
    registrationId: first
  })
})

it('blocks missing, ambiguous or malformed references without falling back to an agent', () => {
  const { binding, registry } = linked()
  for (const saved of [
    null,
    'org.example.agent',
    { ...binding, registrationId: 'org.example.agent' },
    { ...binding, personId: 'prototype' },
    { ...binding, agent: 'codex' },
    { ...binding, chatModel: 'model' },
    { ...binding, ['__proto__']: {} },
    Object.create(binding),
    Object.defineProperty({ ...binding }, 'registrationId', { enumerable: false }),
    Object.defineProperty({ ...binding }, 'registrationId', { get: () => first })
  ]) {
    expect(checkBrainConnection(registry, recipient, saved, ready).connection).toStrictEqual({
      state: 'invalid-binding',
      canSend: false
    })
  }
  expect(checkBrainConnection(undefined, recipient, binding, ready).connection).toStrictEqual({
    state: 'registry-unavailable',
    canSend: false
  })
  for (const rows of [[], [...registry, ...registry]]) {
    expect(checkBrainConnection(rows, recipient, binding, ready).connection).toStrictEqual({
      state: 'registration-missing',
      canSend: false
    })
  }
})

it('checks profile, area, person, host and the pinned registration on every send', () => {
  const { binding, registry } = linked()
  for (const change of [{ profileId: 'other' }, { areaId: 'other' }, { personId: 'other' }]) {
    const current = { ...recipient, ...change }
    expect(checkBrainConnection(registry, current, binding, ready).connection).toStrictEqual({
      state: 'recipient-mismatch',
      canSend: false
    })
  }
  const other = { ...recipient, hostInstanceId: 'installation-b' }
  expect(bindColleagueBrain(registry, other, first)).toBeUndefined()
  expect(revokeBrain(registry, other, first)).toBeUndefined()
  expect(checkBrainConnection(registry, other, binding, ready).connection).toStrictEqual({
    state: 'scope-mismatch',
    canSend: false
  })
  for (const observation of [
    { ...ready, registrationId: second } as const,
    { ...ready, file: { ...file, selectionId: 'choice-2' } },
    { ...ready, file: { ...file, profileId: 'other' } },
    { ...ready, file: { ...file, hostInstanceId: 'installation-b' } }
  ]) {
    const result = checkBrainConnection(registry, recipient, binding, observation)
    expect(result.connection).toStrictEqual({ state: 'unverified', canSend: false })
    expect(result.registry).toBe(registry)
  }
})

it('retires a changed file even if the bytes or file identity alone still match', () => {
  const { binding, registry } = linked()
  for (const changed of [
    { ...file, fileId: 'file-2' },
    { ...file, sha256: 'b'.repeat(64) }
  ]) {
    const result = checkBrainConnection(registry, recipient, binding, { ...ready, file: changed })
    expect(result.connection).toStrictEqual({ state: 'file-changed', canSend: false })
    const retired = required(result.registry)
    expect(retired).not.toBe(registry)
    expect(checkBrainConnection(retired, recipient, binding, ready).connection).toStrictEqual({
      state: 'file-changed',
      canSend: false
    })
    expect(bindColleagueBrain(retired, recipient, first)).toBeUndefined()
    expect(registerBrain(retired, approval(first), file)).toBeUndefined()
  }
  expect(registry[0].state).toBe('approved')
})

it('requires an explicit replacement and a separate relink even for identical public IDs', () => {
  const { binding, registry } = linked()
  const next = { ...file, selectionId: 'choice-2', fileId: 'file-2' }
  expect(registerBrain(registry, approval(second, next), next)).toBeUndefined()
  expect(registerBrain(registry, approval(first, next, first), next)).toBeUndefined()
  const replace = approval(second, next, first)
  const replaced = required(registerBrain(registry, replace, next))
  expect(registerBrain(replaced, replace, next)).toBeUndefined()
  expect(checkBrainConnection(replaced, recipient, binding, ready).connection).toStrictEqual({
    state: 'replaced',
    canSend: false
  })
  expect(binding.registrationId).toBe(first)
  expect(bindColleagueBrain(replaced, recipient, first)).toBeUndefined()
  const relinked = required(bindColleagueBrain(replaced, recipient, second))
  expect(checkBrainConnection(replaced, recipient, relinked, ready).connection.canSend).toBe(false)
  const current = { ...ready, registrationId: second, file: next } as const
  expect(checkBrainConnection(replaced, recipient, relinked, current).connection).toStrictEqual({
    state: 'ready',
    canSend: true,
    registrationId: second
  })
})

it('keeps revoked IDs retired across re-registration and rejects stale replacement reviews', () => {
  const { binding, registry } = linked()
  const pending = approval(second, file, first)
  const revoked = required(revokeBrain(registry, scope, first))
  expect(revoked).toStrictEqual([{ ...scope, registrationId: first, state: 'revoked' }])
  expect(registerBrain(revoked, pending, file)).toBeUndefined()
  expect(registerBrain(revoked, approval(first), file)).toBeUndefined()
  const registered = required(registerBrain(revoked, approval(second), file))
  expect(bindColleagueBrain(registered, recipient, first)).toBeUndefined()
  expect(checkBrainConnection(registered, recipient, binding, ready).connection).toStrictEqual({
    state: 'revoked',
    canSend: false
  })
})

it('keeps a second colleague linked until the shared registration itself is revoked', () => {
  const { registry } = linked()
  const other = { ...recipient, personId: 'person-2' }
  const binding = required(bindColleagueBrain(registry, other, first))
  const detached = checkBrainConnection(registry, recipient, undefined, ready)
  expect(detached.connection.canSend).toBe(false)
  expect(checkBrainConnection(detached.registry, other, binding, ready).connection.canSend).toBe(
    true
  )
  const revoked = required(revokeBrain(registry, scope, first))
  expect(checkBrainConnection(revoked, other, binding, ready).connection).toStrictEqual({
    state: 'revoked',
    canSend: false
  })
})

it('isolates registrations for the same public ID across profiles and host installations', () => {
  const { registry, binding } = linked()
  for (const change of [{ profileId: 'other-profile' }, { hostInstanceId: 'installation-b' }]) {
    const other = { ...file, ...change }
    const both = required(registerBrain(registry, approval(second, other), other))
    expect(bindColleagueBrain(both, recipient, second)).toBeUndefined()
    expect(revokeBrain(both, scope, second)).toBeUndefined()
    const remaining = required(revokeBrain(both, other, second))
    expect(checkBrainConnection(remaining, recipient, binding, ready).connection).toStrictEqual({
      state: 'ready',
      canSend: true,
      registrationId: first
    })
  }
})

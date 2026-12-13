import { expect, it } from 'vitest'
import { parseBrainRequest } from './brain-actions'

const profileId = 'local-default'
const digest = '0a'.repeat(32)

it('keeps ordinary lists, setup discovery and manual registration separate', () => {
  for (const action of ['list', 'discover', 'register']) {
    const request = { action, profileId }
    expect(parseBrainRequest(request)).toEqual(request)
    for (const extra of [{ digest }, { file: 'sample.json' }, { exec: 'review' }]) {
      expect(parseBrainRequest({ ...request, ...extra })).toBeUndefined()
    }
  }
})

it('accepts only a complete proposal digest to review, with no location or decision', () => {
  const request = { action: 'review', profileId, digest }
  expect(parseBrainRequest(request)).toEqual(request)
  for (const invalid of [
    digest.toUpperCase(),
    digest.slice(2),
    `${digest}0`,
    `${digest}\n`,
    null,
    undefined,
    [digest],
    {},
    '../review.aibo-brain.json'
  ]) {
    expect(parseBrainRequest({ ...request, digest: invalid })).toBeUndefined()
  }
  for (const extra of [{ path: 'file' }, { approved: true }, { profileId: '../other' }]) {
    expect(parseBrainRequest({ ...request, ...extra })).toBeUndefined()
  }
  const inherited = Object.create({ digest })
  expect(
    parseBrainRequest(Object.assign(inherited, { action: 'review', profileId }))
  ).toBeUndefined()
  const accessor = Object.defineProperty({ action: 'review', profileId }, 'digest', {
    get() {
      throw new Error('Unexpected accessor')
    }
  })
  expect(parseBrainRequest(accessor)).toBeUndefined()
})

it('keeps removal tied to a prior approval, independent of the proposal file', () => {
  const request = { action: 'revoke', profileId, registrationId: `brain:${'c'.repeat(32)}` }
  expect(parseBrainRequest(request)).toEqual(request)
  expect(parseBrainRequest({ ...request, digest })).toBeUndefined()
  expect(parseBrainRequest({ ...request, registrationId: digest })).toBeUndefined()
})

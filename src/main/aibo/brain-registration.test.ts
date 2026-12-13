import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { BrainProposals } from '../../shared/aibo/brain-actions'
import { localBrainScope, readApprovals, type ApprovalBook } from './brain-approval-store'
import { publishApprovals } from './brain-delivery'
import { discoverBrainProposals, resolveBrainProposal } from './brain-discovery'
import { inspectBrainExecutable, verifyBrainExecutable } from './brain-executable'
import { probeBrain } from './brain-probe'
import { manageBrains, type BrainReviewUI } from './brain-registration'

vi.mock('../filesystem/asar-transparent-fs', () => ({ lstatBigInt: vi.fn(), open: vi.fn() }))
vi.mock('./brain-approval-store', () => ({ localBrainScope: vi.fn(), readApprovals: vi.fn() }))
vi.mock('./brain-delivery', () => ({ publishApprovals: vi.fn() }))
vi.mock('./brain-discovery', () => ({
  discoverBrainProposals: vi.fn(),
  resolveBrainProposal: vi.fn()
}))
vi.mock('./brain-executable', () => ({
  inspectBrainExecutable: vi.fn(),
  verifyBrainExecutable: vi.fn()
}))
vi.mock('./brain-probe', () => ({ probeBrain: vi.fn() }))

const profileId = 'profile-a'
const scope = { profileId, executionHostId: 'local', hostInstanceId: 'a'.repeat(64) } as const
const home = process.platform === 'win32' ? 'C:\\fixture' : '/fixture'
const file = { path: join(home, 'review.exe'), identity: 'b'.repeat(64), sha256: 'c'.repeat(64) }
const proposal = {
  format: 'aibo.brain',
  version: 1,
  protocol: 'acp-stdio',
  id: 'org.example.review',
  name: 'Review'
} as const
const bytes = Buffer.from(JSON.stringify(proposal))
const digest = createHash('sha256').update(bytes).digest('hex')
const item = { id: proposal.id, name: proposal.name, digest }
const proposals = { items: [item], skipped: 2, truncated: true }
const registrationId = 'brain:0123456789abcdef0123456789abcdef'
const entry = { registrationId, id: proposal.id, name: 'Previous review' } as const
const list = { action: 'list', profileId } as const
const discover = { action: 'discover', profileId } as const
const review = { action: 'review', profileId, digest } as const
const inspect = { action: 'inspect', profileId, registrationId } as const

function fixture() {
  const former: ApprovalBook = {
    registry: [
      {
        ...scope,
        registrationId,
        state: 'approved',
        proposal: { ...proposal, name: entry.name },
        fileId: 'd'.repeat(64),
        sha256: 'e'.repeat(64),
        selectionId: 'earlier'
      }
    ],
    paths: { [registrationId]: join(home, 'previous.exe') }
  }
  const state = { book: former, active: true, matches: true }
  const controller = new AbortController()
  const effects: string[] = []
  vi.mocked(localBrainScope).mockReturnValue(scope)
  vi.mocked(readApprovals).mockImplementation(async () => state.book)
  vi.mocked(publishApprovals).mockImplementation(async (_, book, current) => {
    effects.push('publish')
    if (!(await current())) {
      throw new Error('stale')
    }
    state.book = book
  })
  vi.mocked(discoverBrainProposals).mockImplementation(async (root) => {
    effects.push('scan')
    if (root !== home) {
      throw new Error('wrong home')
    }
    return proposals
  })
  vi.mocked(resolveBrainProposal).mockImplementation(async (root, key) =>
    root === home && key === digest && state.matches ? bytes : undefined
  )
  vi.mocked(inspectBrainExecutable).mockResolvedValue(file)
  vi.mocked(verifyBrainExecutable).mockResolvedValue(file)
  vi.mocked(probeBrain).mockImplementation(async () => {
    effects.push('probe')
    return true
  })
  const ui: BrainReviewUI = {
    signal: controller.signal,
    home: () => home,
    current: async () => state.active,
    pick: async (kind) => {
      effects.push(kind)
      return kind === 'executable' ? file.path : undefined
    },
    confirm: async (choice, binary) => {
      effects.push('confirm')
      return choice.replaces === registrationId && binary.path === file.path
    },
    remove: async () => false
  }
  return { ui, state, former, controller, effects }
}

afterEach(() => {
  vi.resetAllMocks()
})

it('lists approvals without scanning and exposes only public fields', async () => {
  const { ui, effects } = fixture()
  expect(await manageBrains(list, ui)).toStrictEqual({ status: 'ok', entries: [entry] })
  expect(effects).toEqual([])
  expect(await manageBrains(discover, ui)).toStrictEqual({
    status: 'ok',
    entries: [entry],
    proposals
  })
})

it('discloses the saved path and hash only to the native sheet', async () => {
  const { ui, state, former, effects } = fixture()
  vi.mocked(inspectBrainExecutable).mockRejectedValue(new Error('missing'))
  vi.mocked(verifyBrainExecutable).mockRejectedValue(new Error('missing'))
  const shown: unknown[] = []
  ui.inspect = async (item, snapshot) => {
    shown.push([item, snapshot])
    return true
  }
  expect(await manageBrains(inspect, ui)).toStrictEqual({ status: 'ok', entries: [entry] })
  expect(shown).toStrictEqual([
    [entry, { path: join(home, 'previous.exe'), sha256: 'e'.repeat(64) }]
  ])
  expect(effects).toEqual([])
  expect(state.book).toBe(former)
})

it('withholds approval details for retired IDs, missing paths and foreign scopes', async () => {
  const { ui, state, former } = fixture()
  const shown: string[] = []
  ui.inspect = async ({ id }) => {
    shown.push(id)
    return true
  }
  const unavailable = { status: 'unavailable' }
  state.book = { ...former, paths: {} }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
  state.book = { ...former, registry: [{ ...scope, registrationId, state: 'revoked' }] }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
  state.book = { ...former, registry: [{ ...former.registry[0], profileId: 'other' }] }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
  expect(shown).toEqual([])
})

it('discards inspection results on cancellation or a profile change while reading', async () => {
  const { ui, state, controller } = fixture()
  const unavailable = { status: 'unavailable' }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
  ui.inspect = async () => {
    state.active = false
    return true
  }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
  state.active = true
  ui.inspect = async () => {
    controller.abort()
    return true
  }
  expect(await manageBrains(inspect, ui)).toStrictEqual(unavailable)
})

it('distinguishes empty and failed scans while preserving existing approvals', async () => {
  const { ui } = fixture()
  const empty = { items: [], skipped: 0, truncated: false }
  vi.mocked(discoverBrainProposals)
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error('private path'))
  expect(await manageBrains(discover, ui)).toStrictEqual({
    status: 'ok',
    entries: [entry],
    proposals: empty
  })
  expect(await manageBrains(discover, ui)).toStrictEqual({ status: 'ok', entries: [entry] })
})

it('serializes review behind discovery and discards results after a profile switch', async () => {
  const { ui, state } = fixture()
  const entered = Promise.withResolvers<void>()
  const scan = Promise.withResolvers<BrainProposals>()
  vi.mocked(discoverBrainProposals).mockImplementationOnce(() => {
    entered.resolve()
    return scan.promise
  })
  const reading = manageBrains(discover, ui)
  await entered.promise
  const concurrent = await manageBrains(review, ui)
  state.active = false
  scan.resolve(proposals)
  expect(await reading).toStrictEqual({ status: 'unavailable' })
  expect(concurrent).toStrictEqual({ status: 'busy' })
  state.active = true
  expect(await manageBrains(list, ui)).toStrictEqual({ status: 'ok', entries: [entry] })
})

it('rejects an expired digest before opening any file picker', async () => {
  const { ui, state, former, effects } = fixture()
  state.matches = false
  expect(await manageBrains(review, ui)).toStrictEqual({ status: 'stale-proposal' })
  expect(effects).toEqual([])
  expect(state.book).toBe(former)
})

it('does not execute a program when the proposal changes in the approval dialog', async () => {
  const { ui, state, former, effects } = fixture()
  ui.confirm = async () => {
    state.matches = false
    return true
  }
  expect(await manageBrains(review, ui)).toStrictEqual({ status: 'stale-proposal' })
  expect(effects).toEqual(['executable'])
  expect(state.book).toBe(former)
})

it('keeps the earlier registration when the user declines or cancels the picker', async () => {
  const { ui, effects, state, former } = fixture()
  expect(await manageBrains(review, { ...ui, pick: async () => undefined })).toStrictEqual({
    status: 'cancelled'
  })
  expect(await manageBrains(review, { ...ui, confirm: async () => false })).toStrictEqual({
    status: 'cancelled'
  })
  expect(effects).toEqual(['executable'])
  expect(state.book).toBe(former)
})

it('does not carry consent across a cancelled review', async () => {
  const { ui, controller, state, former, effects } = fixture()
  ui.confirm = async () => {
    controller.abort()
    return true
  }
  expect(await manageBrains(review, ui)).toStrictEqual({ status: 'unavailable' })
  expect(effects).toEqual(['executable'])
  expect(state.book).toBe(former)
})

it('rejects a proposal withdrawn during the probe', async () => {
  const { ui, state, former } = fixture()
  vi.mocked(probeBrain).mockImplementationOnce(async () => {
    state.matches = false
    return true
  })
  expect(await manageBrains(review, ui)).toStrictEqual({ status: 'stale-proposal' })
  expect(state.book).toBe(former)
})

it('does not publish a replaced executable after a successful probe', async () => {
  const { ui, state, former, effects } = fixture()
  vi.mocked(probeBrain).mockImplementationOnce(async () => {
    effects.push('probe')
    vi.mocked(verifyBrainExecutable).mockRejectedValue(new Error('changed'))
    return true
  })
  expect(await manageBrains(review, ui)).toStrictEqual({ status: 'invalid-binary' })
  expect(effects).toEqual(['executable', 'confirm', 'probe'])
  expect(state.book).toBe(former)
})

it('replaces only the reviewed registration after consent and a successful probe', async () => {
  const { ui, state, effects } = fixture()
  const result = await manageBrains(review, ui)
  expect(effects).toEqual(['executable', 'confirm', 'probe', 'publish'])
  const next = result.entries?.[0]?.registrationId ?? ''
  expect(next).toMatch(/^brain:[a-f0-9]{32}$/u)
  expect(result).toStrictEqual({
    status: 'registered',
    entries: [{ id: 'org.example.review', name: 'Review', registrationId: next }]
  })
  expect(next).not.toBe(registrationId)
  expect(state.book.paths).toStrictEqual({ [next]: file.path })
  expect(state.book.registry).toMatchObject([
    { registrationId, state: 'replaced' },
    {
      registrationId: next,
      state: 'approved',
      proposal,
      fileId: file.identity,
      sha256: file.sha256
    }
  ])
})

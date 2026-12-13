import { afterEach, expect, it, vi } from 'vitest'
import type { BrainBinding } from '../../shared/aibo/brain-connection'
import { readActiveOrcaProfileId } from '../orca-profiles/profile-index-store'
import {
  localBrainScope,
  readApprovals,
  writeApprovals,
  type ApprovalBook
} from './brain-approval-store'
import { BrainAuthority, type AuthorizedBrain, type BrainUse } from './brain-authority'
import { inspectBrainExecutable, type BrainExecutable } from './brain-executable'

vi.mock('../orca-profiles/profile-index-store', () => ({ readActiveOrcaProfileId: vi.fn() }))
vi.mock(import('./brain-approval-store'), async (original) => ({
  ...(await original()),
  localBrainScope: vi.fn(),
  readApprovals: vi.fn(),
  writeApprovals: vi.fn()
}))
vi.mock(import('./brain-executable'), async (original) => ({
  ...(await original()),
  inspectBrainExecutable: vi.fn()
}))

const denied = /^brain_authority_unavailable$/
const id = 'brain:0123456789abcdef0123456789abcdef'
const otherId = 'brain:11111111111111111111111111111111'
const newId = 'brain:22222222222222222222222222222222'
const scope = {
  profileId: 'profile-a',
  executionHostId: 'local',
  hostInstanceId: 'a'.repeat(64)
} as const
const person = { profileId: 'profile-a', areaId: 'office', personId: 'colleague' }
const recipient = { ...scope, ...person }
const binding = { ...person, registrationId: id } as const
const path = process.platform === 'win32' ? 'C:\\Aibo\\test agent.exe' : '/opt/aibo/test agent'
const file = { path, identity: '1'.repeat(64), sha256: '2'.repeat(64) }
const row = {
  ...scope,
  state: 'approved',
  registrationId: id,
  selectionId: 'picked',
  proposal: {
    format: 'aibo.brain',
    version: 1,
    id: 'org.example.agent',
    name: 'Agent',
    protocol: 'acp-stdio'
  },
  fileId: file.identity,
  sha256: file.sha256
} as const
const other = {
  ...row,
  registrationId: otherId,
  selectionId: 'other',
  proposal: { ...row.proposal, id: 'org.example.other' }
} as const
const paths = { [id]: path, [otherId]: path }
const active = { registry: [row, other], paths }
const revoked: ApprovalBook = {
  registry: [{ ...scope, registrationId: id, state: 'revoked' }, other],
  paths: { [otherId]: path }
}

afterEach(() => {
  vi.resetAllMocks()
})

function fixture() {
  const saved: { book: ApprovalBook; binding?: BrainBinding } = { book: active, binding }
  vi.mocked(readActiveOrcaProfileId).mockResolvedValue(scope.profileId)
  vi.mocked(localBrainScope).mockReturnValue(scope)
  vi.mocked(readApprovals).mockImplementation(async () => saved.book)
  vi.mocked(writeApprovals).mockImplementation(async (_, next, current) => {
    if (!(await current())) {
      throw new Error('brain_approval_write_failed')
    }
    saved.book = next
  })
  vi.mocked(inspectBrainExecutable).mockResolvedValue(file)
  const link = new AbortController()
  const parent = new AbortController()
  const second = new AbortController()
  const restart = () =>
    new BrainAuthority(scope.profileId, (target) => {
      if (target.personId === 'second') {
        return {
          binding: { ...person, personId: 'second', registrationId: otherId },
          signal: second.signal
        }
      }
      return saved.binding && { binding: saved.binding, signal: link.signal }
    })
  const authority = restart()
  const request: BrainUse = { recipient, registrationId: id, signal: parent.signal }
  const delivered: string[] = []
  const use = async (brain: AuthorizedBrain) => {
    delivered.push(brain.path)
    return brain.signal
  }
  return { authority, restart, saved, request, parent, link, delivered, use }
}

function pauseInspection() {
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<BrainExecutable>()
  vi.mocked(inspectBrainExecutable).mockImplementationOnce(() => {
    entered.resolve()
    return resume.promise
  })
  return { entered: entered.promise, resume: () => resume.resolve(file) }
}

it('requires a separate exact local selection for this recipient and this registration', async () => {
  const { authority, saved, request, use, delivered } = fixture()
  const attempt = (change: Partial<BrainUse> = {}) =>
    expect(authority.withApprovedBrain({ ...request, ...change }, use)).rejects.toThrow(denied)
  delete saved.binding
  await attempt()
  const extra = { ...binding, command: path }
  saved.binding = extra
  await attempt()
  saved.binding = binding
  await attempt({ registrationId: otherId })
  await attempt({ registrationId: 'brain:0123456789ABCDEF0123456789ABCDEF' })
  await attempt({ recipient: { ...recipient, executionHostId: 'ssh:remote' } })
  await attempt({ recipient: { ...recipient, hostInstanceId: 'b'.repeat(64) } })
  await attempt({ recipient: { ...recipient, personId: 'unlinked' } })
  await attempt({ recipient: { ...recipient, areaId: 'elsewhere' } })
  await attempt({ recipient: { ...recipient, profileId: 'another' } })
  expect(delivered).toEqual([])
})

it('rejects unsafe, ambiguous or unavailable approvals without exposing a path', async () => {
  const { authority, saved, request, use, delivered } = fixture()
  const invalid: ApprovalBook[] = [
    { registry: [], paths: {} },
    { registry: [row, row], paths },
    { registry: [{ ...row, profileId: 'foreign' }], paths },
    { registry: [row], paths: { [id]: 'relative.exe' } },
    { registry: [row], paths: { [id]: '//server/share/test.exe' } }
  ]
  for (const book of invalid) {
    saved.book = book
    await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  }
  saved.book = active
  vi.mocked(readApprovals).mockRejectedValueOnce(new Error(path))
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  vi.mocked(inspectBrainExecutable).mockResolvedValueOnce({ ...file, path: `${path}.exe` })
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  saved.book = revoked
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  saved.book = active
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  expect(delivered).toEqual([])
})

it('stops a session on lost file access but requires proof before permanent retirement', async () => {
  const { authority, request, parent, delivered, use } = fixture()
  const old = await authority.withApprovedBrain(request, use)
  vi.mocked(inspectBrainExecutable).mockRejectedValueOnce(new Error(path))
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  expect(old.aborted).toBe(true)
  const fresh = await authority.withApprovedBrain(request, use)
  expect(fresh.aborted).toBe(false)
  parent.abort()
  expect(fresh.aborted).toBe(true)
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  expect(delivered).toEqual([path, path])
})

it.each([{ identity: '3'.repeat(64) }, { sha256: '4'.repeat(64) }])(
  'retires a substitution at final handoff and keeps it retired after restart %j',
  async (change) => {
    const { authority, restart, saved, request, delivered, use } = fixture()
    const session = await authority.withApprovedBrain(request, async (brain) => {
      expect(brain.registrationId).toBe(id)
      expect(brain.args).toEqual([])
      return use(brain)
    })
    vi.mocked(inspectBrainExecutable)
      .mockResolvedValueOnce(file)
      .mockResolvedValueOnce({
        ...file,
        ...change
      })
    await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
    expect(session.aborted).toBe(true)
    expect(saved.book.registry[0]).toStrictEqual({
      ...scope,
      registrationId: id,
      state: 'file-changed'
    })
    expect(saved.book.paths).toEqual({ [otherId]: path })
    authority.dispose()
    await expect(restart().withApprovedBrain(request, use)).rejects.toThrow(denied)
    expect(delivered).toEqual([path])
  }
)

it('rechecks the active profile, machine, binding and approval after a suspended read', async () => {
  for (const change of [
    () => vi.mocked(readActiveOrcaProfileId).mockResolvedValue('profile-b'),
    () => vi.mocked(localBrainScope).mockReturnValue({ ...scope, hostInstanceId: 'b'.repeat(64) }),
    ({ saved }: ReturnType<typeof fixture>) => {
      delete saved.binding
    },
    ({ saved }: ReturnType<typeof fixture>) => {
      saved.book = revoked
    },
    ({ saved }: ReturnType<typeof fixture>) => {
      saved.book = { registry: [row, other], paths: { ...paths, [id]: `${path}.exe` } }
    }
  ]) {
    const context = fixture()
    const { authority, request, delivered, use } = context
    const pause = pauseInspection()
    const pending = authority.withApprovedBrain(request, use)
    await pause.entered
    change(context)
    pause.resume()
    await expect(pending).rejects.toThrow(denied)
    expect(delivered).toEqual([])
  }
})

it('cancels verification before a delayed result can reach the consumer', async () => {
  const { authority, request, delivered, use, link } = fixture()
  const pause = pauseInspection()
  const pending = authority.withApprovedBrain(request, use)
  await pause.entered
  link.abort()
  await expect(pending).rejects.toThrow(denied)
  pause.resume()
  await Promise.resolve()
  expect(delivered).toEqual([])
})

it('fences a revoke before publication without disturbing another registration', async () => {
  const { authority, request, use, delivered } = fixture()
  const otherSession = await authority.withApprovedBrain(
    { ...request, recipient: { ...recipient, personId: 'second' }, registrationId: otherId },
    use
  )
  const entered = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<void>()
  const sending = authority.withApprovedBrain(request, async ({ signal }) => {
    entered.resolve(signal)
    await finish.promise
  })
  const signal = await entered.promise
  const pause = pauseInspection()
  const opening = authority.withApprovedBrain(request, use)
  await pause.entered
  const release = Promise.withResolvers<boolean>()
  const writing = authority.publish(scope, revoked, () => release.promise)
  expect(signal.aborted).toBe(true)
  expect(otherSession.aborted).toBe(false)
  const attempts = [opening, sending, authority.withApprovedBrain(request, use)]
  await Promise.all(attempts.map((attempt) => expect(attempt).rejects.toThrow(denied)))
  pause.resume()
  finish.resolve()
  release.resolve(true)
  await writing
  expect(delivered).toEqual([path])
  authority.dispose()
  expect(otherSession.aborted).toBe(true)
})

it('does not transfer consent even to a replacement with the same path and public ID', async () => {
  const { authority, request, use, saved, delivered } = fixture()
  const session = await authority.withApprovedBrain(request, use)
  const next: ApprovalBook = {
    registry: [
      { ...scope, registrationId: id, state: 'replaced' },
      other,
      { ...row, registrationId: newId, selectionId: 'again' }
    ],
    paths: { [otherId]: path, [newId]: path }
  }
  await authority.publish(scope, next, async () => true)
  expect(session.aborted).toBe(true)
  await expect(authority.withApprovedBrain(request, use)).rejects.toThrow(denied)
  const replacement = { ...request, registrationId: newId } as const
  await expect(authority.withApprovedBrain(replacement, use)).rejects.toThrow(denied)
  saved.binding = { ...binding, registrationId: newId }
  const relinked = await authority.withApprovedBrain(replacement, use)
  expect(relinked.aborted).toBe(false)
  expect(delivered).toEqual([path, path])
})

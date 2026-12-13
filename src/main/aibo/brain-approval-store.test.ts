import { expect, it } from 'vitest'
import type { BrainScope } from '../../shared/aibo/brain-registry'
import {
  assertApprovalTransition,
  decodeApprovalBook,
  encodeApprovalBook
} from './brain-approval-store'

const scope: BrainScope = {
  profileId: 'local-default',
  executionHostId: 'local',
  hostInstanceId: 'a'.repeat(64)
}
const registrationId = 'brain:0123456789abcdef0123456789abcdef'
const otherId = 'brain:0123456789abcdef0123456789abcdee'
const path = process.platform === 'win32' ? 'C:\\Aibo\\sample.exe' : '/opt/aibo/sample'
const paths = { [registrationId]: path }
const proposal = {
  format: 'aibo.brain',
  version: 1,
  name: '조사 도우미',
  id: 'org.example.local',
  protocol: 'acp-stdio'
} as const
const approved = {
  ...scope,
  state: 'approved',
  registrationId,
  proposal,
  selectionId: 'selection-1',
  fileId: '1'.repeat(64),
  sha256: '2'.repeat(64)
} as const
const revoked = { ...scope, registrationId, state: 'revoked' } as const
const activeBook = { registry: [approved], paths }
const revokedBook = { registry: [revoked], paths: {} }

function serialized(registry: unknown[], locations: unknown = paths): string {
  return JSON.stringify({ format: 'aibo.brain-approvals.v1', scope, registry, paths: locations })
}

it('binds the entire book, including the empty state and every row, to one local profile and host', () => {
  const { text } = encodeApprovalBook(scope, activeBook)
  expect(decodeApprovalBook(scope, text)).toStrictEqual(activeBook)
  const empty = serialized([], {})
  expect(decodeApprovalBook(scope, empty)).toStrictEqual({ registry: [], paths: {} })
  for (const foreign of [
    { ...scope, profileId: 'other' },
    { ...scope, hostInstanceId: 'b'.repeat(64) },
    { ...scope, executionHostId: 'ssh:foreign' },
    { ...scope, profileId: '../local-default' }
  ] satisfies BrainScope[]) {
    expect(() => decodeApprovalBook(foreign, empty)).toThrow()
    expect(() => decodeApprovalBook(foreign, text)).toThrow()
    expect(() => decodeApprovalBook(scope, serialized([{ ...approved, ...foreign }]))).toThrow()
    expect(() => decodeApprovalBook(scope, serialized([{ ...revoked, ...foreign }], {}))).toThrow()
  }
})

it('rejects duplicate JSON keys, unknown formats, modified digests and extra authority in proposals', () => {
  const text = serialized([approved])
  const malformed = [
    text.slice(1),
    text.replace('"version":1', '"version":2,"\\u0076ersion":1'),
    text.replace('"version":1', '"version":1.00000000000000001'),
    text.replace('"paths":', '"paths":{},"paths":'),
    text.replace('aibo.brain-approvals.v1', 'aibo.brain-approvals.v2'),
    text.replace('"registry":', '"__proto__":{},"registry":'),
    serialized([{ ...approved, sha256: '2'.repeat(63) }]),
    serialized([{ ...approved, fileId: 'not-a-digest' }]),
    serialized([{ ...approved, selectionId: 'constructor' }]),
    serialized([{ ...approved, proposal: { ...proposal, protocol: 'remote' } }]),
    serialized([{ ...approved, proposal: { ...proposal, command: path } }]),
    serialized([{ ...approved, path }]),
    serialized([{ ...approved, state: 'inactive' }], {}),
    serialized([{ ...revoked, fileId: approved.fileId }], {}),
    serialized([{ ...revoked, registrationId: 'brain:untrusted' }], {})
  ]
  for (const invalid of malformed) {
    expect(() => decodeApprovalBook(scope, invalid)).toThrow()
  }
})

it('requires a single unambiguous active ID, proposal and selection', () => {
  const second = { ...approved, registrationId: otherId, selectionId: 'selection-2' }
  const all = { ...paths, [otherId]: path }
  expect(() => decodeApprovalBook(scope, serialized([approved, revoked]))).toThrow()
  expect(() => decodeApprovalBook(scope, serialized([approved, second], all))).toThrow()
  const collision = {
    ...second,
    selectionId: approved.selectionId,
    proposal: { ...proposal, id: 'org.example.other' }
  }
  expect(() => decodeApprovalBook(scope, serialized([approved, collision], all))).toThrow()
})

it('allows only one local path per active registration and none on retirement', () => {
  for (const bad of ['relative.exe', '//host/share/agent.exe', '/bin/../agent', '/dev/null', 42]) {
    expect(() =>
      decodeApprovalBook(scope, serialized([approved], { [registrationId]: bad }))
    ).toThrow()
  }
  expect(() => encodeApprovalBook(scope, { ...activeBook, paths: {} })).toThrow()
  expect(() => encodeApprovalBook(scope, { ...revokedBook, paths })).toThrow()
  expect(() =>
    decodeApprovalBook(scope, serialized([approved], { ...paths, [otherId]: path }))
  ).toThrow()
  const retired = encodeApprovalBook(scope, revokedBook)
  expect(decodeApprovalBook(scope, retired.text)).toStrictEqual(revokedBook)
  expect(retired.text).not.toContain(approved.sha256)
  expect(retired.text).not.toContain(proposal.name)
})

it('permits retirement and replacement under a fresh ID, never loss, resurrection or rebinding', () => {
  const changed = { ...approved, registrationId: otherId, sha256: '3'.repeat(64) } as const
  const replacement = encodeApprovalBook(scope, {
    registry: [{ ...revoked, state: 'replaced' }, changed],
    paths: { [otherId]: path }
  }).snapshot
  expect(() => assertApprovalTransition(activeBook, replacement)).not.toThrow()
  expect(() => assertApprovalTransition(activeBook, revokedBook)).not.toThrow()
  expect(() => assertApprovalTransition(revokedBook, activeBook)).toThrow()
  expect(() => assertApprovalTransition(revokedBook, replacement)).toThrow()
  expect(() => assertApprovalTransition(revokedBook, { registry: [], paths: {} })).toThrow()
  const moved = {
    registry: [approved],
    paths: { [registrationId]: path.replace('sample', 'moved') }
  }
  expect(() => assertApprovalTransition(activeBook, moved)).toThrow()
  for (const patch of [
    { fileId: '5'.repeat(64) },
    { sha256: changed.sha256 },
    { proposal: { ...proposal, name: '다른 도우미' } }
  ]) {
    const next = encodeApprovalBook(scope, { registry: [{ ...approved, ...patch }], paths })
    expect(() => assertApprovalTransition(activeBook, next.snapshot)).toThrow()
  }
})

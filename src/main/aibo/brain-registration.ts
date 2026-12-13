import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstatBigInt, open } from '../filesystem/asar-transparent-fs'
import { brainProposalByteLimit, parseBrainProposal } from '../../shared/aibo/brain-proposal'
import {
  findBrainRegistration,
  prepareBrainReview,
  registerBrain,
  revokeBrain,
  sameBrainScope,
  type BrainReview,
  type BrainScope,
  type VerifiedBrainFile
} from '../../shared/aibo/brain-registry'
import type { BrainEntry, BrainRequest, BrainResult } from '../../shared/aibo/brain-actions'
import { localBrainScope, readApprovals, type ApprovalBook } from './brain-approval-store'
import { publishApprovals } from './brain-delivery'
import { discoverBrainProposals, resolveBrainProposal } from './brain-discovery'
import {
  inspectBrainExecutable,
  verifyBrainExecutable,
  type BrainExecutable
} from './brain-executable'
import { probeBrain } from './brain-probe'

export type BrainReviewUI = {
  signal: AbortSignal
  home: () => string
  current: () => Promise<boolean>
  pick: (kind: 'proposal' | 'executable') => Promise<string | undefined>
  confirm: (review: BrainReview, executable: BrainExecutable) => Promise<boolean>
  inspect?: (
    entry: BrainEntry,
    approval: Pick<BrainExecutable, 'path' | 'sha256'>
  ) => Promise<boolean>
  remove: (entry: BrainEntry) => Promise<boolean>
}

const busy = new Set<string>()

async function proposalBytes(path: string) {
  if (!path.endsWith('.aibo-brain.json')) {
    return
  }
  const expected = await lstatBigInt(path)
  if (!expected.isFile() || expected.size <= 0n || expected.size > BigInt(brainProposalByteLimit)) {
    return
  }
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    const actual = await handle.stat({ bigint: true })
    if (
      !actual.isFile() ||
      actual.size !== expected.size ||
      actual.dev !== expected.dev ||
      actual.ino !== expected.ino
    ) {
      return
    }
    const data = Buffer.alloc(brainProposalByteLimit + 1)
    const { bytesRead } = await handle.read(data, 0, data.length, 0)
    return bytesRead === Number(expected.size) ? data.subarray(0, bytesRead) : undefined
  } finally {
    await handle.close()
  }
}

function entries(book: ApprovalBook): BrainEntry[] {
  return book.registry.flatMap((row) =>
    row.state === 'approved'
      ? [{ registrationId: row.registrationId, id: row.proposal.id, name: row.proposal.name }]
      : []
  )
}

async function commit(
  scope: BrainScope,
  ui: BrainReviewUI,
  book: ApprovalBook,
  status: 'registered' | 'revoked'
): Promise<BrainResult> {
  if (ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  await publishApprovals(scope, book, async () => (await ui.current()) && !ui.signal.aborted)
  return !ui.signal.aborted && (await ui.current())
    ? { status, entries: entries(book) }
    : { status: 'unavailable' }
}

function newId() {
  return randomUUID().replaceAll('-', '')
}

async function selectedProposal(ui: BrainReviewUI, digest: string | undefined) {
  if (digest !== undefined) {
    return resolveBrainProposal(ui.home(), digest).catch(() => undefined)
  }
  const file = await ui.pick('proposal')
  return file ? proposalBytes(file).catch(() => undefined) : null
}

async function install(
  scope: BrainScope,
  ui: BrainReviewUI,
  book: ApprovalBook,
  digest: string | undefined
): Promise<BrainResult> {
  const bytes = await selectedProposal(ui, digest)
  if (bytes === null) {
    return { status: 'cancelled' }
  }
  const proposal = bytes && parseBrainProposal(bytes)
  if (!proposal || !bytes) {
    return { status: digest === undefined ? 'invalid-proposal' : 'stale-proposal' }
  }
  if (ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  const path = await ui.pick('executable')
  if (!path) {
    return { status: 'cancelled' }
  }
  if (ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  const exe = await inspectBrainExecutable(path).catch(() => undefined)
  if (!exe) {
    return { status: 'invalid-binary' }
  }
  const replaced = book.registry.find(
    (row) => row.state === 'approved' && row.proposal.id === proposal.id
  )
  const selection: VerifiedBrainFile = {
    ...scope,
    selectionId: newId(),
    fileId: exe.identity,
    sha256: exe.sha256
  }
  const review = prepareBrainReview(bytes, selection, replaced?.registrationId ?? null)
  if (!review || ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  if (!(await ui.confirm(review, exe))) {
    return { status: 'cancelled' }
  }
  if (ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  // The installer can change its offer while a native picker or confirmation sheet is open.
  if (digest !== undefined && !(await selectedProposal(ui, digest))) {
    return { status: 'stale-proposal' }
  }
  if (ui.signal.aborted || !(await ui.current())) {
    return { status: 'unavailable' }
  }
  if (!(await probeBrain(exe, ui.signal))) {
    return { status: 'probe-failed' }
  }
  const checked = await verifyBrainExecutable(path, exe).catch(() => undefined)
  if (!checked) {
    return { status: 'invalid-binary' }
  }
  if (digest !== undefined && !(await selectedProposal(ui, digest))) {
    return { status: 'stale-proposal' }
  }
  const registrationId = `brain:${newId()}`
  const registry = registerBrain(
    book.registry,
    { decision: 'approved', review, registrationId },
    { ...selection, fileId: checked.identity, sha256: checked.sha256 }
  )
  if (!registry) {
    return { status: 'unavailable' }
  }
  const paths = { ...book.paths, [registrationId]: path }
  if (replaced) {
    delete paths[replaced.registrationId]
  }
  return commit(scope, ui, { registry, paths }, 'registered')
}

// Only the native sheet can supply an executable or grant consent. Serialize across app windows.
export async function manageBrains(request: BrainRequest, ui: BrainReviewUI): Promise<BrainResult> {
  const { profileId, action } = request
  if (busy.has(profileId)) {
    return { status: 'busy' }
  }
  busy.add(profileId)
  try {
    if (ui.signal.aborted || !(await ui.current())) {
      return { status: 'unavailable' }
    }
    const scope = localBrainScope(profileId)
    const book = await readApprovals(scope)
    if (ui.signal.aborted || !(await ui.current())) {
      return { status: 'unavailable' }
    }
    if (action === 'list') {
      return { status: 'ok', entries: entries(book) }
    }
    if (action === 'discover') {
      const proposals = await discoverBrainProposals(ui.home()).catch(() => undefined)
      if (ui.signal.aborted || !(await ui.current())) {
        return { status: 'unavailable' }
      }
      return { status: 'ok', entries: entries(book), ...(proposals && { proposals }) }
    }
    if (request.action === 'inspect') {
      const { registrationId } = request
      const row = findBrainRegistration(book.registry, registrationId)
      const path = book.paths[registrationId]
      if (
        !ui.inspect ||
        ui.signal.aborted ||
        row?.state !== 'approved' ||
        !sameBrainScope(row, scope) ||
        !path
      ) {
        return { status: 'unavailable' }
      }
      const entry = { registrationId, id: row.proposal.id, name: row.proposal.name }
      const shown = await ui.inspect(entry, { path, sha256: row.sha256 })
      return shown && !ui.signal.aborted && (await ui.current())
        ? { status: 'ok', entries: entries(book) }
        : { status: 'unavailable' }
    }
    if (request.action === 'revoke') {
      const { registrationId } = request
      const row = findBrainRegistration(book.registry, registrationId)
      const registry = revokeBrain(book.registry, scope, registrationId)
      if (row?.state !== 'approved' || !registry) {
        return { status: 'unavailable' }
      }
      if (!(await ui.remove({ registrationId, id: row.proposal.id, name: row.proposal.name }))) {
        return { status: 'cancelled' }
      }
      const paths = { ...book.paths }
      delete paths[registrationId]
      return await commit(scope, ui, { registry, paths }, 'revoked')
    }
    if (request.action === 'register' || request.action === 'review') {
      return await install(
        scope,
        ui,
        book,
        request.action === 'review' ? request.digest : undefined
      )
    }
    return { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  } finally {
    busy.delete(profileId)
  }
}

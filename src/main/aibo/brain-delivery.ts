import type { BrainEntry } from '../../shared/aibo/brain-actions'
import type { BrainAnswer, BrainAsk } from '../../shared/aibo/brain-ask'
import { bindColleagueBrain, type BrainRecipient } from '../../shared/aibo/brain-connection'
import { findBrainRegistration, type BrainScope } from '../../shared/aibo/brain-registry'
import { localBrainScope, readApprovals, type ApprovalBook } from './brain-approval-store'
import { BrainAuthority, type BrainSelection } from './brain-authority'
import type { BrainExecutable } from './brain-executable'
import { BrainDeliveryUncertain, promptBrain } from './brain-prompt'

type Confirmation = {
  signal: AbortSignal
  current: () => Promise<boolean>
  canReceive?: () => Promise<boolean>
  confirm: (entry: BrainEntry, exe: BrainExecutable) => Promise<boolean>
}

const requests = new Map<string, BrainSelection>()
const reserved = new Set<string>()
const authorities = new Map<string, BrainAuthority>()

export function stopBrainRequests(): void {
  for (const authority of authorities.values()) {
    authority.dispose()
  }
  authorities.clear()
}
function address({ profileId, areaId, personId }: BrainRecipient) {
  return JSON.stringify([profileId, areaId, personId])
}

function authorityFor(profileId: string) {
  const previous = authorities.get(profileId)
  if (previous && !previous.disposed) {
    return previous
  }
  const authority = new BrainAuthority(profileId, (recipient) => requests.get(address(recipient)))
  authorities.set(profileId, authority)
  return authority
}

export function publishApprovals(
  scope: BrainScope,
  book: ApprovalBook,
  current: () => Promise<boolean>
) {
  return authorityFor(scope.profileId).publish(scope, book, current)
}

async function deliver(
  request: BrainAsk,
  recipient: BrainRecipient,
  exe: BrainExecutable,
  ui: Confirmation
): Promise<BrainAnswer> {
  const { registrationId, requestId } = request
  const authority = authorityFor(request.profileId)
  const use = { recipient, registrationId, signal: ui.signal }
  let outcome: BrainAnswer = { status: 'unavailable' }
  let running: Promise<string> | undefined
  try {
    const text = await authority.withApprovedBrain(use, async (brain) => {
      if (brain.path !== exe.path || !(await ui.current()) || brain.signal.aborted) {
        throw new Error('brain_unavailable')
      }
      const beforeSend = async () =>
        (await ui.current()) &&
        authority.withApprovedBrain(
          use,
          async (current) => current.path === exe.path && !current.signal.aborted
        )
      running = promptBrain(exe, request.prompt, brain.signal, beforeSend)
      return running
    })
    if (!ui.signal.aborted && (await (ui.canReceive ?? ui.current)())) {
      return { status: 'answered', requestId, text }
    }
    return { status: 'uncertain' }
  } catch {
    // Revocation interrupts authority checks immediately. Wait for actual child cleanup too.
    if (running) {
      outcome = await running.then<BrainAnswer, BrainAnswer>(
        () => ({ status: 'uncertain' }),
        (err: unknown) => ({
          status: err instanceof BrainDeliveryUncertain ? 'uncertain' : 'failed'
        })
      )
    }
    return outcome
  }
}

export async function askApprovedBrain(request: BrainAsk, ui: Confirmation): Promise<BrainAnswer> {
  const { profileId, areaId, personId, registrationId } = request
  try {
    if (ui.signal.aborted || !(await ui.current())) {
      return { status: 'unavailable' }
    }
    const scope = localBrainScope(profileId)
    const recipient = { ...scope, areaId, personId }
    const key = address(recipient)
    const { registry, paths } = await readApprovals(scope)
    const row = findBrainRegistration(registry, registrationId)
    const binding = bindColleagueBrain(registry, recipient, registrationId)
    if (
      row?.state !== 'approved' ||
      !binding ||
      !paths[registrationId] ||
      ui.signal.aborted ||
      !(await ui.current())
    ) {
      return { status: 'unavailable' }
    }
    if (reserved.has(key)) {
      return { status: 'busy' }
    }
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, ui.signal])
    reserved.add(key)
    try {
      const exe = { path: paths[registrationId], sha256: row.sha256, identity: row.fileId }
      const entry = { registrationId, name: row.proposal.name, id: row.proposal.id }
      if (!(await ui.confirm(entry, exe))) {
        return { status: 'cancelled' }
      }
      if (signal.aborted || !(await ui.current())) {
        return { status: 'unavailable' }
      }
      requests.set(key, { binding, signal })
      return await deliver(request, recipient, exe, ui)
    } finally {
      requests.delete(key)
      reserved.delete(key)
      stop.abort()
    }
  } catch {
    return { status: 'unavailable' }
  }
}

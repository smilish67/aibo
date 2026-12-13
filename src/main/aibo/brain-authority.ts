import { addAbortListener } from 'node:events'
import {
  checkBrainConnection,
  type BrainBinding,
  type BrainRecipient
} from '../../shared/aibo/brain-connection'
import {
  findBrainRegistration,
  isBrainKey,
  isBrainRegistrationId,
  sameBrainScope,
  type BrainRegistrationId,
  type BrainScope,
  type VerifiedBrainFile
} from '../../shared/aibo/brain-registry'
import { jsonProperty } from '../../shared/json-stream/json-value-property'
import { readActiveOrcaProfileId } from '../orca-profiles/profile-index-store'
import {
  assertApprovalTransition,
  encodeApprovalBook,
  localBrainScope,
  readApprovals,
  writeApprovals,
  type ApprovalBook
} from './brain-approval-store'
import { inspectBrainExecutable, isBrainExecutablePath } from './brain-executable'

export type BrainSelection = Readonly<{ binding: BrainBinding; signal: AbortSignal }>

export type BrainUse = Readonly<{
  recipient: BrainRecipient
  registrationId: BrainRegistrationId
  signal: AbortSignal
}>

export type AuthorizedBrain = Readonly<{
  registrationId: BrainRegistrationId
  path: string
  args: readonly []
  signal: AbortSignal
}>

type Inspection =
  | { changed: ApprovalBook }
  | { path: string; registry: ApprovalBook['registry']; observed: VerifiedBrainFile }

function unavailable(): never {
  throw new Error('brain_authority_unavailable')
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) {
    unavailable()
  }
}

async function interruptible<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  const stopped = Promise.withResolvers<never>()
  const listener = addAbortListener(signal, () => stopped.reject(signal.reason))
  try {
    return await Promise.race([work, stopped.promise])
  } finally {
    listener[Symbol.dispose]()
  }
}

function snapshotRecipient(value: BrainRecipient, scope: BrainScope): BrainRecipient {
  const areaId = jsonProperty(value, 'areaId')
  const personId = jsonProperty(value, 'personId')
  requireValid(
    isBrainKey(areaId) &&
      isBrainKey(personId) &&
      jsonProperty(value, 'profileId') === scope.profileId &&
      jsonProperty(value, 'executionHostId') === scope.executionHostId &&
      jsonProperty(value, 'hostInstanceId') === scope.hostInstanceId &&
      Reflect.ownKeys(value).length === 5
  )
  return Object.freeze({ ...scope, areaId, personId })
}

export class BrainAuthority {
  private readonly scope: BrainScope
  private readonly approvals = new Map<BrainRegistrationId, AbortController>()
  private readonly retired = new Set<BrainRegistrationId>()
  private publishing?: Set<BrainRegistrationId>
  private closed = false
  get disposed(): boolean {
    return this.closed
  }

  constructor(
    profileId: string,
    private readonly selectionFor: (recipient: BrainRecipient) => BrainSelection | undefined
  ) {
    this.scope = localBrainScope(profileId)
  }

  dispose(): void {
    this.closed = true
    for (const controller of this.approvals.values()) {
      controller.abort()
    }
    this.approvals.clear()
  }

  private cancel(id: BrainRegistrationId): void {
    const controller = this.approvals.get(id)
    this.approvals.delete(id)
    controller?.abort()
  }

  private local(): boolean {
    if (!this.closed && !sameBrainScope(this.scope, localBrainScope(this.scope.profileId))) {
      this.dispose()
    }
    return !this.closed
  }

  private async current(): Promise<boolean> {
    if ((await readActiveOrcaProfileId()) !== this.scope.profileId) {
      this.dispose()
    }
    return this.local()
  }

  async publish(
    scope: BrainScope,
    book: ApprovalBook,
    current: () => Promise<boolean>
  ): Promise<void> {
    requireValid(!this.publishing && this.local() && sameBrainScope(this.scope, scope))
    const { snapshot } = encodeApprovalBook(this.scope, book)
    const retiring = new Set<BrainRegistrationId>()
    for (const row of snapshot.registry) {
      if (row.state !== 'approved') {
        retiring.add(row.registrationId)
      }
    }
    // Close admission before firing synchronous abort listeners, including reentrant callers.
    this.publishing = retiring
    try {
      for (const id of retiring) {
        this.cancel(id)
      }
      await writeApprovals(
        this.scope,
        snapshot,
        async () => (await this.current()) && (await current()) && this.local()
      )
      for (const id of retiring) {
        this.retired.add(id)
      }
    } finally {
      this.publishing = undefined
    }
  }

  private selection(recipient: BrainRecipient, id: BrainRegistrationId): BrainSelection {
    requireValid(this.local() && !this.publishing?.has(id) && !this.retired.has(id))
    const choice = this.selectionFor(recipient)
    requireValid(
      choice &&
        !choice.signal.aborted &&
        Reflect.ownKeys(choice.binding).length === 4 &&
        jsonProperty(choice.binding, 'registrationId') === id &&
        jsonProperty(choice.binding, 'profileId') === recipient.profileId &&
        jsonProperty(choice.binding, 'areaId') === recipient.areaId &&
        jsonProperty(choice.binding, 'personId') === recipient.personId
    )
    return choice
  }

  private async observe(
    request: BrainUse,
    link: AbortSignal,
    book: ApprovalBook
  ): Promise<Inspection> {
    const { registrationId: id, recipient, signal } = request
    signal.throwIfAborted()
    const row = findBrainRegistration(book.registry, id)
    if (!row || row.state !== 'approved') {
      if (row) {
        this.retired.add(id)
      }
      this.cancel(id)
      unavailable()
    }
    const path = jsonProperty(book.paths, id)
    requireValid(
      sameBrainScope(row, this.scope) &&
        row.proposal.protocol === 'acp-stdio' &&
        isBrainExecutablePath(path)
    )
    const choice = this.selection(recipient, id)
    requireValid(choice.signal === link)
    const file = await inspectBrainExecutable(path).catch(() => undefined)
    signal.throwIfAborted()
    if (!file || file.path !== path) {
      this.cancel(id)
      unavailable()
    }
    const observed = {
      ...this.scope,
      selectionId: row.selectionId,
      fileId: file.identity,
      sha256: file.sha256
    }
    // Only local executable availability is known here. ACP still owns authentication.
    const result = checkBrainConnection(book.registry, recipient, choice.binding, {
      registrationId: id,
      file: observed,
      availability: 'ready'
    })
    if (result.connection.state === 'file-changed' && result.registry) {
      const paths = { ...book.paths }
      delete paths[id]
      return { changed: { registry: result.registry, paths } }
    }
    requireValid(
      result.connection.canSend &&
        result.connection.registrationId === id &&
        file.identity === row.fileId &&
        file.sha256 === row.sha256
    )
    return { path, registry: book.registry, observed }
  }

  private async inspect(request: BrainUse, link: AbortSignal): Promise<Inspection> {
    requireValid((await this.current()) && !request.signal.aborted)
    const book = await readApprovals(this.scope)
    const first = await this.observe(request, link, book)
    if ('changed' in first) {
      return first
    }
    request.signal.throwIfAborted()
    const fresh = await readApprovals(this.scope)
    request.signal.throwIfAborted()
    try {
      assertApprovalTransition(book, fresh)
    } catch {
      this.cancel(request.registrationId)
      unavailable()
    }
    requireValid(await this.current())
    // No further asynchronous profile or store reads between the final hash and handoff.
    return this.observe(request, link, fresh)
  }

  async withApprovedBrain<T>(
    request: BrainUse,
    operation: (brain: AuthorizedBrain) => Promise<T>
  ): Promise<T> {
    try {
      const { registrationId: id, signal: parent } = request
      requireValid(isBrainRegistrationId(id) && !parent.aborted)
      const recipient = snapshotRecipient(request.recipient, this.scope)
      const { signal: link } = this.selection(recipient, id)
      const controller = this.approvals.get(id) ?? new AbortController()
      this.approvals.set(id, controller)
      const signal = AbortSignal.any([parent, link, controller.signal])
      const pinned = { registrationId: id, recipient, signal }
      const checked = await interruptible(signal, this.inspect(pinned, link))
      signal.throwIfAborted()
      if ('changed' in checked) {
        // Quarantine even if durable retirement fails or another write is in progress.
        this.retired.add(id)
        this.cancel(id)
        await this.publish(this.scope, checked.changed, async () => !this.closed)
        unavailable()
      }
      const choice = this.selection(recipient, id)
      const { connection } = checkBrainConnection(checked.registry, recipient, choice.binding, {
        registrationId: id,
        file: checked.observed,
        availability: 'ready'
      })
      requireValid(
        choice.signal === link &&
          connection.canSend &&
          connection.registrationId === id &&
          !signal.aborted
      )
      const brain = Object.freeze({
        registrationId: id,
        path: checked.path,
        args: Object.freeze([] as const),
        signal
      })
      const result = await interruptible(signal, operation(brain))
      signal.throwIfAborted()
      return result
    } catch {
      unavailable()
    }
  }
}

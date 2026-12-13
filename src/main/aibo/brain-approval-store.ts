import { createHash } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { lstat, mkdir, open, realpath, statfs } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parseBrainProposal } from '../../shared/aibo/brain-proposal'
import {
  isBrainKey,
  isBrainRegistrationId,
  sameBrainScope,
  type BrainRegistry,
  type BrainScope
} from '../../shared/aibo/brain-registry'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { assertJsonTextStructureWithinLimits } from '../../shared/json-stream/json-text-structure-limit'
import { jsonObject } from '../../shared/json-stream/json-value-property'
import { readPrivateWindowsCredentialFile } from '../../shared/secure-storage/windows-credential-file-io'
import { stageCredentialFile } from '../credentials/credential-file-io'
import {
  requireEncryptedSecretStore,
  sealProjectSecretString,
  unsealProjectSecretString
} from '../credentials/project-secrets/project-secret-sealing'
import { fileStatSignature } from '../filesystem/file-stat-signature'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { filesystemTypeIsLocalDisk } from '../orcad/instance-lock/orcad-data-root-locality'
import { cachedProfileMachineIdentity } from '../persistence/profile-state/access/profile-state-access-identity'
import { isBrainExecutablePath } from './brain-executable'

export type ApprovalBook = { registry: BrainRegistry; paths: Record<string, string> }
const format = 'aibo.brain-approvals.v1'
const maxBytes = 4 * 1024 * 1024
const maxRows = 4096

function check(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('brain_approval_invalid')
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
}

export function localBrainScope(profileId: string): BrainScope {
  check(isBrainKey(profileId))
  const identity = cachedProfileMachineIdentity()
  check(identity)
  return Object.freeze({
    profileId,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    hostInstanceId: hash(identity)
  })
}

function parseRow(scope: BrainScope, input: unknown): BrainRegistry[number] {
  const row = jsonObject(input)
  check(row)
  const { registrationId, state, selectionId, fileId, sha256 } = row
  check(isBrainRegistrationId(registrationId))
  if (state === 'approved') {
    check(isBrainKey(selectionId) && digest(fileId) && digest(sha256))
    const proposal = parseBrainProposal(new TextEncoder().encode(JSON.stringify(row.proposal)))
    check(proposal)
    return { ...scope, registrationId, state, selectionId, fileId, sha256, proposal }
  }
  check(state === 'revoked' || state === 'replaced' || state === 'file-changed')
  return { ...scope, registrationId, state }
}

export function decodeApprovalBook(scope: BrainScope, text: string): ApprovalBook {
  const { profileId, executionHostId, hostInstanceId } = scope
  check(
    executionHostId === LOCAL_EXECUTION_HOST_ID && isBrainKey(profileId) && digest(hostInstanceId)
  )
  check(isDeepStrictEqual(scope, { profileId, executionHostId, hostInstanceId }))
  check(typeof text === 'string' && Buffer.byteLength(text) <= maxBytes / 2)
  assertJsonTextStructureWithinLimits(text, { nestingDepth: 4, structuralTokens: 40 * maxRows })
  const source = jsonObject(JSON.parse(text))
  // Our writer emits compact JSON. A second occurrence of a key cannot survive this round trip.
  check(source && JSON.stringify(source) === text)
  const storedPaths = jsonObject(source.paths)
  check(storedPaths && Array.isArray(source.registry) && source.registry.length <= maxRows)
  const ids = new Set<string>()
  const proposals = new Set<string>()
  const selections = new Set<string>()
  const paths: Record<string, string> = {}
  const registry = source.registry.map((input: unknown) => {
    const row = parseRow(scope, input)
    const id = row.registrationId
    check(!ids.has(id))
    ids.add(id)
    if (row.state === 'approved') {
      check(!proposals.has(row.proposal.id) && !selections.has(row.selectionId))
      proposals.add(row.proposal.id)
      selections.add(row.selectionId)
      const path = storedPaths[id]
      check(Object.hasOwn(storedPaths, id) && isBrainExecutablePath(path))
      paths[id] = path
    }
    return Object.freeze(row)
  })
  // Reject extra fields, foreign row scopes and paths retained for retired IDs.
  check(isDeepStrictEqual(source, { format, scope, registry, paths }))
  return { registry: Object.freeze(registry), paths }
}

export function encodeApprovalBook(scope: BrainScope, book: ApprovalBook) {
  const text = JSON.stringify({ format, scope, registry: book.registry, paths: book.paths })
  return { text, snapshot: decodeApprovalBook(scope, text) }
}

export function assertApprovalTransition(previous: ApprovalBook, next: ApprovalBook): void {
  // Registration IDs are permanent. An executable change needs a new approval and ID.
  for (const [index, row] of previous.registry.entries()) {
    const current = next.registry[index]
    check(current && row.registrationId === current.registrationId)
    if (current.state === 'approved') {
      check(isDeepStrictEqual(row, current))
      check(previous.paths[row.registrationId] === next.paths[row.registrationId])
    } else {
      check(row.state === 'approved' || row.state === current.state)
    }
  }
}

async function metadata(path: string) {
  return lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
}

function owned(entry: BigIntStats, mask: bigint): boolean {
  return !process.getuid || (entry.uid === BigInt(process.getuid()) && (entry.mode & mask) === 0n)
}

async function location(scope: BrainScope, create: boolean) {
  const base = getProfileUserDataPath()
  check(isAbsolute(base) && !/^[\\/]{2}|\.asar(?:[\\/]|$)/iu.test(base))
  const root = await lstat(base, { bigint: true })
  check(root.isDirectory() && owned(root, 0o022n))
  const canonical = await realpath(base)
  if (process.platform === 'win32') {
    check(/^[a-z]:[\\/]/iu.test(canonical))
  } else {
    const volume = await statfs(canonical)
    const rootType = process.platform === 'darwin' ? (await statfs('/')).type >>> 0 : 0
    check(filesystemTypeIsLocalDisk(process.platform, volume.type >>> 0, () => rootType))
  }
  const dir = join(canonical, 'aibo-brain-approvals')
  if (create) {
    await mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') {
        throw error
      }
    })
  }
  const folder = await metadata(dir)
  if (!folder && !create) {
    return undefined
  }
  check(folder && folder.isDirectory() && folder.dev === root.dev && owned(folder, 0o077n))
  check(!relative(dir, await realpath(dir)))
  const path = join(dir, `${hash(scope.profileId)}.sealed`)
  const file = await metadata(path)
  let signature: string | undefined
  if (file) {
    check(file.isFile() && file.nlink === 1n && file.dev === folder.dev && owned(file, 0o077n))
    check(file.size > 0n && file.size <= BigInt(maxBytes) && !relative(path, await realpath(path)))
    signature = fileStatSignature(file)
  }
  return { path, signature, parent: `${folder.dev}:${folder.ino}`, size: Number(file?.size ?? 0n) }
}

type Location = Awaited<ReturnType<typeof location>>

async function readBytes(file: NonNullable<Location>): Promise<Buffer> {
  if (process.platform === 'win32') {
    const bytes = await readPrivateWindowsCredentialFile(file.path, maxBytes)
    check(bytes && bytes.length === file.size)
    return bytes
  }
  const handle = await open(
    file.path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  )
  try {
    check(fileStatSignature(await handle.stat({ bigint: true })) === file.signature)
    const bytes = Buffer.alloc(file.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      check(bytesRead)
      offset += bytesRead
    }
    check(fileStatSignature(await handle.stat({ bigint: true })) === file.signature)
    return bytes
  } finally {
    await handle.close()
  }
}

async function load(scope: BrainScope, file: Location): Promise<ApprovalBook> {
  if (!file?.signature) {
    return { registry: [], paths: {} }
  }
  const cipher = (await readBytes(file)).toString('latin1')
  check(Buffer.from(cipher, 'base64').toString('base64') === cipher)
  const book = decodeApprovalBook(scope, unsealProjectSecretString(cipher))
  check(isDeepStrictEqual(file, await location(scope, false)))
  return book
}

function verifiedScope(scope: BrainScope): BrainScope {
  const local = localBrainScope(scope.profileId)
  check(sameBrainScope(scope, local))
  requireEncryptedSecretStore()
  return local
}

export async function readApprovals(scope: BrainScope): Promise<ApprovalBook> {
  try {
    const local = verifiedScope(scope)
    return await load(local, await location(local, false))
  } catch {
    throw new Error('brain_approval_read_failed')
  }
}

export async function writeApprovals(
  scope: BrainScope,
  book: ApprovalBook,
  current: () => Promise<boolean>
): Promise<void> {
  try {
    const local = verifiedScope(scope)
    const { text, snapshot } = encodeApprovalBook(local, book)
    const cipher = await sealProjectSecretString(text)
    check(cipher.length <= maxBytes && unsealProjectSecretString(cipher) === text)
    const file = await location(local, true)
    check(file)
    assertApprovalTransition(await load(local, file), snapshot)
    const published = await stageCredentialFile(file.path, cipher, {
      durable: true,
      createDirectory: true,
      requirePrivateWindowsFile: true,
      shouldPublish: async () =>
        isDeepStrictEqual(file, await location(local, false)) && (await current())
    })
    check(published)
  } catch {
    throw new Error('brain_approval_write_failed')
  }
}

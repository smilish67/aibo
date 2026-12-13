import { isSafePersistedRecordKey } from '../agent-session/view/pane-key-timestamp-record'
import { assertJsonTextStructureWithinLimits } from '../json-stream/json-text-structure-limit'
import { jsonObject } from '../json-stream/json-value-property'

export const brainProposalByteLimit = 4096
const fields = ['format', 'version', 'id', 'name', 'protocol'] as const

export type BrainProposal = Readonly<{
  format: 'aibo.brain'
  version: 1
  id: string
  name: string
  protocol: 'acp-stdio'
}>

function publicId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 128) {
    return false
  }
  const labels = value.split('.')
  return (
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length <= 63 &&
        isSafePersistedRecordKey(label) &&
        /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(label)
    )
  )
}

function displayName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 80 &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)
  )
}

// Only the original UTF-8 bytes can reveal duplicate keys and decoding errors.
export function parseBrainProposal(bytes: unknown): BrainProposal | undefined {
  try {
    if (
      !(bytes instanceof Uint8Array) ||
      Reflect.get(Uint8Array.prototype, Symbol.toStringTag, bytes) !== 'Uint8Array' ||
      !(Reflect.get(Uint8Array.prototype, 'buffer', bytes) instanceof ArrayBuffer) ||
      Reflect.get(Uint8Array.prototype, 'byteLength', bytes) > brainProposalByteLimit
    ) {
      return
    }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    // A flat object with N members has 2 braces, N colons and N-1 commas, even for repeated keys.
    assertJsonTextStructureWithinLimits(text, {
      nestingDepth: 1,
      structuralTokens: 2 * fields.length + 1
    })
    const data = jsonObject(JSON.parse(text))
    if (
      !data ||
      Object.keys(data).length !== fields.length ||
      !fields.every((key) => Object.hasOwn(data, key))
    ) {
      return
    }
    const { format, version, id, name, protocol } = data
    if (
      format !== 'aibo.brain' ||
      version !== 1 ||
      protocol !== 'acp-stdio' ||
      !publicId(id) ||
      !displayName(name)
    ) {
      return
    }
    // Version is the only number. Reject alternate spellings and fractions that round to 1.
    const outsideStrings = text.replace(/"(?:[^"\\]|\\.)*"/gu, '""')
    if (!/:\s*1\s*[,}]/u.test(outsideStrings)) {
      return
    }
    return Object.freeze<BrainProposal>({ format, version, id, name, protocol })
  } catch {
    return undefined
  }
}

import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { z } from 'zod'
import {
  appearanceSchema,
  instructionsLimit,
  nameLimit,
  type Colleague
} from '../../colleagues/model'
import { inspectMedia } from '../assets'
import { defaultVoice } from '../voice'
import { maxVrmBytes } from '../vrm-model'

const magic = new TextEncoder().encode('AIBOCHR1')
const prefixSize = magic.length + 4
const headerLimit = 65536
const checksumSize = 32

const draftSchema = z
  .strictObject({
    name: z
      .string()
      .max(nameLimit)
      .refine((name) => !!name.trim()),
    instructions: z.string().max(instructionsLimit),
    line: appearanceSchema.shape.line,
    rate: appearanceSchema.shape.voice.shape.rate,
    pitch: appearanceSchema.shape.voice.shape.pitch
  })
  .refine(({ name, instructions, line }) =>
    [name, instructions, line].every((s) => s.isWellFormed() && !s.includes('\0'))
  )
const extension = z.enum(['vrm', 'png', 'jpg', 'gif', 'webp'])
const packageSchema = z.strictObject({
  draft: draftSchema,
  media: z.strictObject({ blob: z.instanceof(Blob), extension }).optional()
})
const headerSchema = z.strictObject({
  version: z.literal(1),
  draft: draftSchema,
  media: z
    .strictObject({
      extension,
      bytes: z.int().positive().max(maxVrmBytes),
      sha256: z.string().regex(/^[0-9a-f]{64}$/)
    })
    .nullable()
})

export type CharacterDraft = z.infer<typeof draftSchema>
export type CharacterPackage = z.infer<typeof packageSchema>

// The suggested path is a single leaf. Use the reviewed name, never a source filename.
export function characterFilename(name: string): string {
  const parts = name.normalize('NFKC').match(/[\p{L}\p{N}]+/gu)
  const label = Array.from(parts?.join('-') ?? '')
    .slice(0, 40)
    .join('')
  return `Aibo-${label || 'friend'}.aibo-character`
}

export function toCharacterDraft(person: Colleague): CharacterDraft {
  const voice = person.character?.voice ?? defaultVoice
  return {
    name: person.name,
    instructions: person.instructions,
    line: person.character?.line ?? '',
    rate: voice.rate,
    pitch: voice.pitch
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) {
    throw new Error('Invalid character package')
  }
}

async function checkedMedia(blob: Blob, ext: z.infer<typeof extension>): Promise<Blob> {
  const media = await inspectMedia(blob, `character.${ext}`)
  const actual = media.kind === 'vrm' ? 'vrm' : media.blob.type
  check(actual === (ext === 'vrm' ? 'vrm' : `image/${ext === 'jpg' ? 'jpeg' : ext}`))
  return media.blob
}

async function read(blob: Blob, start: number, size: number) {
  const bytes = new Uint8Array(await blob.slice(start, start + size).arrayBuffer())
  check(bytes.length === size)
  return bytes
}

// Hash in bounded chunks. On import the same bytes feed both checksums.
async function digest(blob: Blob, envelope?: ReturnType<typeof sha256.create>) {
  const hash = sha256.create()
  const chunk = 1024 * 1024
  for (let offset = 0; offset < blob.size; offset += chunk) {
    const bytes = await read(blob, offset, Math.min(chunk, blob.size - offset))
    hash.update(bytes)
    envelope?.update(bytes)
  }
  return new Uint8Array(hash.digest())
}

export async function encodeCharacter(value: CharacterPackage): Promise<Blob> {
  const parsed = packageSchema.safeParse(value)
  check(parsed.success)
  const { draft, media } = parsed.data
  check(!media || Object.hasOwn(value, 'media'))
  const blob = media && (await checkedMedia(media.blob, media.extension))
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      draft,
      media:
        media && blob
          ? { extension: media.extension, bytes: blob.size, sha256: bytesToHex(await digest(blob)) }
          : null
    })
  )
  check(header.length > 0 && header.length <= headerLimit)
  const prefix = new Uint8Array(prefixSize)
  prefix.set(magic)
  new DataView(prefix.buffer).setUint32(magic.length, header.length, true)
  const body = new Blob([prefix, header, ...(blob ? [blob] : [])])
  return new Blob([body, await digest(body)], { type: 'application/octet-stream' })
}

function parseHeader(bytes: Uint8Array) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const header = headerSchema.parse(JSON.parse(text))
    // JSON.parse overwrites duplicate keys. Every colon outside a string must survive as a field.
    const fields = text.replace(/"(?:[^"\\]|\\.)*"/g, '').match(/:/g)
    check(
      fields?.length ===
        Object.keys(header).length +
          Object.keys(header.draft).length +
          Object.keys(header.media ?? {}).length
    )
    return header
  } catch {
    throw new Error('Invalid character header')
  }
}

export async function decodeCharacter(file: Blob): Promise<CharacterPackage> {
  const bodySize = file.size - checksumSize
  check(bodySize > prefixSize && bodySize <= prefixSize + headerLimit + maxVrmBytes)
  const prefix = await read(file, 0, prefixSize)
  check(magic.every((byte, i) => prefix[i] === byte))
  const size = new DataView(prefix.buffer).getUint32(magic.length, true)
  const start = prefixSize + size
  check(size > 0 && size <= headerLimit && start <= bodySize)
  const header = await read(file, prefixSize, size)
  const { draft, media } = parseHeader(header)
  check(bodySize - start === (media?.bytes ?? 0))
  const hash = sha256.create().update(prefix).update(header)
  const blob = file.slice(start, bodySize)
  if (media) {
    check(bytesToHex(await digest(blob, hash)) === media.sha256)
  }
  const checksum = await read(file, bodySize, checksumSize)
  check(hash.digest().every((byte, i) => checksum[i] === byte))
  if (!media) {
    return { draft }
  }
  return {
    draft,
    media: { extension: media.extension, blob: await checkedMedia(blob, media.extension) }
  }
}

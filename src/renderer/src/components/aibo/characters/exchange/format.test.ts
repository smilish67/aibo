import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { characterFilename, decodeCharacter, encodeCharacter, toCharacterDraft } from './format'

const draft = {
  name: '하늘 🌙',
  instructions: '  대사: "꼼꼼히"\r\n반드시 검토해 주세요.  ',
  line: '반가워요!',
  rate: 1.25,
  pitch: 0.85
}
const plain = { version: 1, draft, media: null }
const png = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082',
  'hex'
)
const image = {
  extension: 'png',
  bytes: 68,
  sha256: '431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460'
}

// Recompute the outer checksum independently so malformed inputs reach the actual format checks.
function fixture(header: string | Buffer, media = Buffer.alloc(0), magic = 'AIBOCHR1') {
  const prefix = Buffer.alloc(12)
  prefix.write(magic)
  prefix.writeUInt32LE(Buffer.byteLength(header), 8)
  const body = Buffer.concat([prefix, Buffer.from(header), media])
  return new Blob([body, createHash('sha256').update(body).digest()])
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('projects only the reviewed fields, preserving their text without a brain, device or file identity', async () => {
  const person = {
    id: 'private-person-id',
    agent: 'codex' as const,
    name: draft.name,
    instructions: draft.instructions,
    workspace: '/private/project',
    history: ['private message'],
    pinned: true,
    character: {
      modelId: '5a19809a-a289-44ce-b71a-62b2154232ee',
      filename: 'private-model.vrm',
      motion: {
        name: 'private-gesture',
        steps: [{ ms: 500, nod: 4, turn: 2, tilt: 0, smile: 30 }]
      },
      playOnRequest: true,
      line: draft.line,
      voice: { uri: 'local:private-voice', rate: 1.25, pitch: 0.85, model: 'private-model' }
    }
  }
  const projected = toCharacterDraft(person)
  expect(projected).toStrictEqual(draft)
  const file = await encodeCharacter({ draft: projected })
  const bytes = Buffer.from(await file.arrayBuffer())
  expect(bytes.toString('utf8', 0, 8)).toBe('AIBOCHR1')
  expect(bytes.readUInt32LE(8)).toBe(bytes.length - 44)
  expect(bytes.toString('utf8', 12, bytes.length - 32)).toBe(JSON.stringify(plain))
  expect(bytes.subarray(-32)).toEqual(createHash('sha256').update(bytes.subarray(0, -32)).digest())
  expect(await decodeCharacter(file)).toStrictEqual({ draft })
  expect(toCharacterDraft({ ...person, character: undefined })).toStrictEqual({
    ...draft,
    line: '',
    rate: 1,
    pitch: 1
  })
})

it('round-trips the single selected original as raw bytes without the original filename or reported MIME', async () => {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const blob = new File([png], 'private-trip.png', { type: 'image/gif' })
  const file = await encodeCharacter({ draft, media: { blob, extension: 'png' } })
  const bytes = Buffer.from(await file.arrayBuffer())
  const end = 12 + bytes.readUInt32LE(8)
  expect(bytes.toString('utf8', 12, end)).toBe(JSON.stringify({ version: 1, draft, media: image }))
  expect(bytes.subarray(end, -32)).toEqual(png)
  expect(bytes.subarray(-32)).toEqual(createHash('sha256').update(bytes.subarray(0, -32)).digest())
  const decoded = await decodeCharacter(file)
  expect(decoded.draft).toStrictEqual(draft)
  expect(decoded.media?.extension).toBe('png')
  expect(decoded.media?.blob.type).toBe('image/png')
  expect(bytes.includes(Buffer.from('private-trip.png'))).toBe(false)
  expect(decoded.media?.blob && Reflect.get(decoded.media.blob, 'name')).toBeUndefined()
  expect(await decoded.media?.blob.arrayBuffer()).toEqual(new Uint8Array(png).buffer)
})

it('rejects extra properties and invalid draft values in either direction without trimming to fit', async () => {
  const extra = { draft, sourcePath: '/private/file' }
  await expect(encodeCharacter(extra)).rejects.toThrow('Invalid character package')
  for (const change of [
    { agent: 'codex' },
    { ['__proto__']: { hidden: true } },
    { name: '  ' },
    { name: `${' '.repeat(80)}a` },
    { instructions: 'a'.repeat(4001) },
    { line: 'a'.repeat(251) },
    { line: '\ud800' },
    { rate: 0.49 },
    { pitch: 2.01 }
  ]) {
    const invalid = { ...draft, ...change }
    await expect(encodeCharacter({ draft: invalid })).rejects.toThrow('Invalid character package')
    await expect(
      decodeCharacter(fixture(JSON.stringify({ ...plain, draft: invalid })))
    ).rejects.toThrow('Invalid character header')
  }
})

it('rejects ambiguous keys, unsupported schemas and malformed UTF-8 even when rechecksummed', async () => {
  const json = JSON.stringify(plain)
  const invalid = Buffer.from(json)
  invalid[invalid.indexOf('하')] = 0xff
  for (const header of [
    invalid,
    json.replace('"version":1', '"version":2,"\\u0076ersion":1'),
    JSON.stringify({ ...plain, version: 2 }),
    JSON.stringify({ ...plain, url: 'file:///private' }),
    JSON.stringify({ ...plain, draft: { ...draft, rate: '1' } }),
    JSON.stringify({ ...plain, draft: { ...draft, instructions: null } }),
    JSON.stringify({ version: 1, draft }),
    JSON.stringify({ ...plain, media: [image] }),
    JSON.stringify({ ...plain, media: { ...image, filename: 'private.png' } })
  ]) {
    await expect(decodeCharacter(fixture(header))).rejects.toThrow('Invalid character header')
  }
})

it('enforces byte lengths, the header bound and the checksum over the exact original header', async () => {
  const json = JSON.stringify(plain)
  const full = Buffer.concat([Buffer.from(json), Buffer.alloc(65536 - Buffer.byteLength(json), 32)])
  expect(await decodeCharacter(fixture(full))).toStrictEqual({ draft })
  const file = await encodeCharacter({ draft })
  const changed = Buffer.from(await file.arrayBuffer())
  changed[changed.indexOf('1.25') + 3] = 54
  for (const broken of [
    new Blob([changed]),
    fixture(json, Buffer.alloc(0), 'AIBOCHR2'),
    fixture(''),
    fixture(Buffer.concat([full, Buffer.from(' ')])),
    fixture(json, png),
    new Blob([file, 'extra']),
    file.slice(0, 11),
    file.slice(0, 45),
    file.slice(0, -1)
  ]) {
    await expect(decodeCharacter(broken)).rejects.toThrow('Invalid character package')
  }
})

it('checks the media hash, length, declared type and inspectMedia limits on both paths', async () => {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const blob = new Blob([png], { type: 'image/jpeg' })
  const bundled = (media: object) => fixture(JSON.stringify({ ...plain, media }), png)
  for (const change of [{ bytes: 67 }, { sha256: '0'.repeat(64) }]) {
    await expect(decodeCharacter(bundled({ ...image, ...change }))).rejects.toThrow(
      'Invalid character package'
    )
  }
  await expect(decodeCharacter(bundled({ ...image, extension: 'jpeg' }))).rejects.toThrow(
    'Invalid character header'
  )
  await expect(encodeCharacter({ draft, media: { blob, extension: 'jpg' } })).rejects.toThrow(
    'Invalid character package'
  )
  await expect(decodeCharacter(bundled({ ...image, extension: 'jpg' }))).rejects.toThrow(
    'Invalid character package'
  )
  await expect(encodeCharacter({ draft, media: { blob, extension: 'vrm' } })).rejects.toThrow(
    'Invalid or unsupported VRM'
  )
  await expect(decodeCharacter(bundled({ ...image, extension: 'vrm' }))).rejects.toThrow(
    'Invalid or unsupported VRM'
  )
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4097, height: 4096, close() {} }))
  await expect(encodeCharacter({ draft, media: { blob, extension: 'png' } })).rejects.toThrow(
    'Image too large'
  )
  await expect(decodeCharacter(bundled(image))).rejects.toThrow('Image too large')
})

it('suggests a bounded portable filename for the reviewed name without paths or device names', () => {
  expect(characterFilename('../유나\\날짜: 3.png')).toBe('Aibo-유나-날짜-3-png.aibo-character')
  expect(characterFilename('ＣＯＮ')).toBe('Aibo-CON.aibo-character')
  expect(characterFilename('\u202e../\\?.')).toBe('Aibo-friend.aibo-character')
  expect(characterFilename('하'.repeat(80))).toBe(
    ['Aibo-', '하'.repeat(40), '.aibo-character'].join('')
  )
})

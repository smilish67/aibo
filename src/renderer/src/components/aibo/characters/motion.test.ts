import { describe, expect, it } from 'vitest'
import { encodeMotion, parseMotion, type Motion } from './motion'

const low = { ms: 250, nod: -15, tilt: -15, turn: -15, smile: 0 }
const high = { ms: 1500, nod: 15, tilt: 15, turn: 15, smile: 100 }
const motion: Motion = {
  name: '작은 인사',
  steps: [low, { ms: 720, nod: 4, tilt: -2, turn: 9, smile: 36 }, high]
}
const file = { format: 'aibo-motion', version: 1, ...motion }

function jsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value))
}

describe('motion file exchange', () => {
  it('preserves the name, step order and numeric endpoints with only the v1 header added', () => {
    const input = structuredClone(motion)
    const bytes = encodeMotion(input)
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    expect(input).toStrictEqual(motion)
    expect(JSON.parse(text)).toStrictEqual(file)
    expect(parseMotion(bytes)).toStrictEqual(motion)
  })

  it('accepts one to six steps and counts Unicode code points in names', () => {
    const shortest = { name: '가', steps: [low] }
    const longest = { name: '🌱'.repeat(40), steps: [low, high, low, high, low, high] }
    expect(parseMotion(encodeMotion(shortest))).toStrictEqual(shortest)
    expect(parseMotion(encodeMotion(longest))).toStrictEqual(longest)
  })

  it('limits the UTF-8 view to 8192 bytes, including trailing whitespace', () => {
    const padded = new Uint8Array(8193).fill(0x20)
    padded.set(jsonBytes(file))
    expect(parseMotion(padded.subarray(0, 8192))).toStrictEqual(motion)
    expect(parseMotion(padded)).toBeUndefined()
  })

  it('rejects empty or truncated JSON and invalid UTF-8 inside a valid name', () => {
    const bytes = jsonBytes(file)
    expect(parseMotion(new Uint8Array(0))).toBeUndefined()
    expect(parseMotion(bytes.subarray(0, -1))).toBeUndefined()
    bytes[bytes.findIndex((byte) => byte > 0x7f)] = 0xff
    expect(parseMotion(bytes)).toBeUndefined()
  })

  it.each([
    motion,
    { ...file, format: 'other' },
    { ...file, version: 2 },
    { ...file, version: '1' },
    { ...file, url: 'x' },
    { ...file, steps: [{ ...low, script: 'x' }] },
    { ...file, steps: [{ ...low, ms: '250' }] },
    { ...file, steps: [{ ms: 250, nod: 0, tilt: 0, turn: 0 }] }
  ])('rejects an invalid envelope or step shape, case %#', (value) => {
    expect(parseMotion(jsonBytes(value))).toBeUndefined()
  })

  it.each([
    '',
    '가'.repeat(41),
    ' 인사',
    '인사\u3000',
    '인\u0000사',
    '인\u0085사',
    '인\u061c사',
    '인\u200f사',
    '인\u202e사',
    '인\u2066사',
    '인\ud800사'
  ])('rejects an invalid name without silently repairing it, case %#', (name) => {
    expect(parseMotion(jsonBytes({ ...file, name }))).toBeUndefined()
    expect(() => encodeMotion({ ...motion, name })).toThrow()
  })

  it.each([
    { ms: 249 },
    { ms: 1501 },
    { ms: 250.5 },
    { nod: -16 },
    { nod: 16 },
    { nod: 0.5 },
    { tilt: -16 },
    { tilt: 16 },
    { tilt: 0.5 },
    { turn: -16 },
    { turn: 16 },
    { turn: 0.5 },
    { smile: -1 },
    { smile: 101 },
    { smile: 0.5 }
  ])('rejects invalid step values on import and export, case %j', (patch) => {
    const steps = [{ ...low, ...patch }]
    expect(parseMotion(jsonBytes({ ...file, steps }))).toBeUndefined()
    expect(() => encodeMotion({ ...motion, steps })).toThrow()
  })

  it('rejects missing or excess steps in both directions', () => {
    for (const steps of [[], [low, low, low, low, low, low, low]]) {
      expect(parseMotion(jsonBytes({ ...file, steps }))).toBeUndefined()
      expect(() => encodeMotion({ ...motion, steps })).toThrow()
    }
  })

  it('refuses export with unrecognized fields at either level', () => {
    const extraField = { ...motion, character: 'x' }
    const extraStepField = { ...low, instruction: 'x' }
    expect(() => encodeMotion(extraField)).toThrow()
    expect(() => encodeMotion({ ...motion, steps: [extraStepField] })).toThrow()
  })
})

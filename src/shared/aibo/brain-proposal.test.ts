import { expect, it } from 'vitest'
import { parseBrainProposal } from './brain-proposal'

const proposal = {
  format: 'aibo.brain',
  version: 1,
  id: 'org.example.agent',
  name: '아이보 도우미',
  protocol: 'acp-stdio'
}
const text = JSON.stringify(proposal)

function bytes(value: string) {
  return new TextEncoder().encode(value)
}

function parse(changes: Record<string, unknown>) {
  return parseBrainProposal(bytes(JSON.stringify({ ...proposal, ...changes })))
}

it('returns only frozen display metadata and treats string punctuation as data', () => {
  const name = '연구: "A", {B} [C] \\ 한글 🌙'
  const raw = JSON.stringify({ ...proposal, name, id: 'org.example-v2.agent' }, null, 2)
  const parsed = parseBrainProposal(bytes(raw.replace('"name"', '"\\u006eame"')))
  expect(parsed).toStrictEqual({ ...proposal, id: 'org.example-v2.agent', name })
  expect(Object.isFrozen(parsed)).toBe(true)
  expect(parseBrainProposal(proposal)).toBeUndefined()
})

it('requires five unique own keys even when an escaped key would win in JSON.parse', () => {
  for (const invalid of [
    text.replace('"version":1', '"version":2,"\\u0076ersion":1'),
    text.replace('"id":', '"id":"org.old.agent","id":'),
    text.replace('"name":', '"na\\u006de":"first","name":'),
    text.replace('"name"', '"__proto__"'),
    text.replace('"name"', '"constructor"'),
    text.replace('"name"', '"prototype"'),
    text.replace('"name"', '"id"'),
    text.replace('"id"', '"\\u005f_proto__"'),
    text.replace('"id"', '"Id"')
  ]) {
    expect(parseBrainProposal(bytes(invalid))).toBeUndefined()
  }
})

it('rejects every extension, including inert-looking or privileged fields', () => {
  for (const key of [
    'url',
    'endpoint',
    'command',
    'args',
    'env',
    'executable',
    'path',
    'cwd',
    'token',
    'apiKey',
    'credentials',
    'permissions',
    'approved',
    'registrationId',
    'profileId',
    'host',
    'agent',
    'model',
    'modelId',
    'chatModel',
    'instructions',
    '__proto__',
    'constructor',
    'prototype',
    'description'
  ]) {
    expect(parse({ [key]: '' })).toBeUndefined()
  }
  expect(parse({ name: { url: 'https://example.invalid' } })).toBeUndefined()
  expect(parse({ id: ['org.example.agent'] })).toBeUndefined()
})

it('requires strict JSON and the exact v1 ACP stdio schema, including the numeric token', () => {
  for (const invalid of [
    '',
    'null',
    '[]',
    '{}',
    text + text,
    `[${text}]`,
    `/*comment*/${text}`,
    text.replace('}', ',}'),
    text.replace('aibo.brain', 'aibo.character'),
    text.replace('acp-stdio', 'acp-http'),
    text.replace('"version":1', '"version":"1"'),
    text.replace('"version":1', '"version":2'),
    text.replace('"version":1', '"version":1e0'),
    text.replace('"version":1', '"version":1.00000000000000001').replace('아이보 도우미', ':1,')
  ]) {
    expect(parseBrainProposal(bytes(invalid))).toBeUndefined()
  }
})

it('limits ASCII reverse-domain labels without normalizing unsafe segments', () => {
  const label = 'a'.repeat(63)
  const full = `${label}.${'b'.repeat(62)}.c`
  expect(parse({ id: full })?.id).toBe(full)
  for (const id of [
    'agent',
    '.org.agent',
    'org..agent',
    'org.agent.',
    'org.agent\n',
    'org. agent',
    'org.Example.agent',
    'org.에이전트',
    'org.ａｇｅｎｔ',
    'org.a_b',
    'org.a/b',
    'org.-agent',
    'org.agent-',
    'org.1agent',
    'org.xn--example',
    'https://example.invalid',
    'org.constructor.agent',
    'org.prototype',
    'org.__proto__.agent',
    `${label}a.org`,
    `${full}d`
  ]) {
    expect(parse({ id })).toBeUndefined()
  }
})

it('rejects hidden controls, malformed Unicode and ambiguous or oversized display names', () => {
  const name = '🌙'.repeat(40)
  expect(parse({ name })?.name).toBe(name)
  for (const invalid of [
    '',
    ' ',
    ' leading',
    'trailing ',
    `${name}a`,
    'a'.repeat(81),
    'a\0b',
    'a\nb',
    'a\rb',
    'a\tb',
    'a\u007fb',
    'a\u0085b',
    'a\u200bb',
    'a\u202eb',
    'a\u2066b',
    'a\u2028b',
    'a\u2029b',
    'a\ufeffb',
    'a\u034fb',
    'a\ud800b',
    'a\udfffb'
  ]) {
    expect(parse({ name: invalid })).toBeUndefined()
  }
})

it('bounds the actual UTF-8 view before decoding and rejects malformed or shared bytes', () => {
  const raw = bytes(text)
  const full = new Uint8Array(4096).fill(32)
  full.set(raw)
  const oversized = new Uint8Array(4097).fill(32)
  oversized.set(raw)
  Object.defineProperty(oversized, 'byteLength', { value: 1 })
  expect(parseBrainProposal(full)).toStrictEqual(proposal)
  expect(parseBrainProposal(oversized)).toBeUndefined()
  expect(parseBrainProposal(oversized.subarray(0, raw.length))).toStrictEqual(proposal)
  const invalid = raw.slice()
  invalid[invalid.findIndex((byte) => byte > 127)] = 0xff
  expect(parseBrainProposal(invalid)).toBeUndefined()
  expect(parseBrainProposal(bytes(`\ufeff${text}`))).toBeUndefined()
  const shared = new Uint8Array(new SharedArrayBuffer(raw.length))
  shared.set(raw)
  expect(parseBrainProposal(shared)).toBeUndefined()
})

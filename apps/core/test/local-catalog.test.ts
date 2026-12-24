// A tool the agent does not have in front of it is described to it in short. The short form must
// still say the original names, arguments and constraints.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { JSONSchema } from 'zod/v4/core'
import { localCatalog } from '../src/assistant/local-catalog.ts'
import { toolbox } from '../src/assistant/tools/index.ts'
import type { Shared } from '../src/assistant/tools/tool.ts'

type Schema = JSONSchema.JSONSchema

const everything = { pc: true, own: true, pages: true, programs: true, google: true }
// The definitions are only built here, no tool runs. Some are only for who talks, others for who works.
const { list } = toolbox({ ctx: {} } as Shared, new Map(), everything)
const talking = list({}, 'talk')
const functions = [
  ...talking,
  ...list({}, 'make').filter(({ name }) => talking.every((tool) => tool.name !== name))
].map(({ name, description, inputSchema }) => ({
  type: 'function',
  function: { name, description, parameters: inputSchema as Schema }
}))

// Independent reader for the signatures emitted for the tools.
// Round-trip the schemas, so even a change to one branch or one bound fails.
function readArgs(signature: string, formats: Map<string, Schema>): Schema {
  const tokens = signature.match(/"(?:\\.|[^"\\])*"|\w+|\.\.|[^\s]/g) ?? []
  let pos = 0
  function take(expected: string) {
    assert.equal(tokens[pos++], expected)
  }
  function whole() {
    const sign = tokens[pos] === '-' ? (pos++, -1) : 1
    return sign * Number(tokens[pos++])
  }
  function range() {
    take('[')
    const min = whole()
    take('..')
    const max = whole()
    take(']')
    return [min, max]
  }
  function field(): Schema {
    const type = tokens[pos++]
    let schema: Schema
    if (type === 'anyOf') {
      take('(')
      const anyOf = [field()]
      while (tokens[pos] === ',') {
        take(',')
        anyOf.push(field())
      }
      take(')')
      schema = { anyOf }
    } else if (type.startsWith('"')) {
      const values = [JSON.parse(type)]
      while (tokens[pos] === '|') {
        take('|')
        values.push(JSON.parse(tokens[pos++]))
      }
      schema =
        values.length === 1 ? { type: 'string', const: values[0] } : { type: 'string', enum: values }
    } else if (type === 'Array') {
      take('<')
      const items = field()
      take('>')
      const [minItems, maxItems] = range()
      schema = { type: 'array', items, minItems, maxItems }
    } else if (type === 'string' && tokens[pos] === '<') {
      take('<')
      const definition = formats.get(`string<${tokens[pos++]}>`)
      assert.ok(definition)
      take('>')
      schema = { ...definition }
    } else if ((type === 'string' || type === 'integer') && tokens[pos] === '[') {
      const [min, max] = range()
      schema =
        type === 'string'
          ? { type, minLength: min, maxLength: max }
          : { type, minimum: min, maximum: max }
    } else if (type === '{') {
      const start = pos - 1
      for (let depth = 1; depth; pos++) {
        assert.ok(pos < tokens.length)
        if (tokens[pos] === '{') depth++
        if (tokens[pos] === '}') depth--
      }
      schema = JSON.parse(tokens.slice(start, pos).join(''))
    } else {
      assert.ok(['string', 'integer', 'number', 'boolean', 'null'].includes(type), type)
      schema = { type: type as 'string' }
    }
    if (tokens[pos]?.startsWith('"')) schema.description = JSON.parse(tokens[pos++])
    return schema
  }
  const properties: Record<string, Schema> = {}
  const required: string[] = []
  take('{')
  while (tokens[pos] !== '}') {
    const name = tokens[pos++]
    assert.ok(!Object.hasOwn(properties, name))
    if (tokens[pos] === '?') take('?')
    else required.push(name)
    take(':')
    properties[name] = field()
    if (tokens[pos] !== '}') take(',')
  }
  take('}')
  assert.equal(pos, tokens.length)
  return {
    type: 'object',
    properties,
    ...(required.length && { required }),
    additionalProperties: false
  }
}

test('every signature reconstructs the schema of its tool', () => {
  const catalog = localCatalog(functions)
  const [legend, ...head] = catalog.split('\n')
  assert.ok(legend.includes('Only listed keys allowed'))
  const formats = new Map<string, Schema>()
  for (const line of head) {
    if (!line.startsWith('string<')) break
    const split = line.indexOf(' = ')
    formats.set(line.slice(0, split), JSON.parse(line.slice(split + 3)))
  }
  const starts = functions.map(({ function: fn }) => catalog.indexOf('\n' + fn.name + '{'))
  for (const [index, { function: fn }] of functions.entries()) {
    assert.ok(starts[index] > 0, fn.name)
    const entry = catalog.slice(starts[index] + 1, starts[index + 1] ?? catalog.length)
    assert.ok(entry.endsWith('} ' + fn.description), fn.name)
    const args = readArgs(entry.slice(fn.name.length, -fn.description.length - 1), formats)
    const { $schema, required, ...parameters } = fn.parameters
    assert.deepEqual(args, { ...parameters, ...(required?.length && { required }) }, fn.name)
  }
})

test('additional constraints and distinct definitions of one format survive verbatim', () => {
  const date = { type: 'string', format: 'date', pattern: '^2027-' } as const
  const other = { ...date, pattern: '^2028-' }
  const label = { type: 'string', minLength: 1, maxLength: 16, pattern: '^[A-Z]' } as const
  const parameters: Schema = {
    type: 'object',
    properties: { date, other, label },
    additionalProperties: false
  }
  const entry = { type: 'function', function: { name: 'sample', description: 'Dates', parameters } }
  const catalog = localCatalog([entry])
  for (const schema of [date, other, label]) assert.ok(catalog.includes(JSON.stringify(schema)))
  const stricter = { ...parameters, minProperties: 1 }
  const extended = localCatalog([{ ...entry, function: { ...entry.function, parameters: stricter } }])
  assert.ok(extended.includes(JSON.stringify(stricter)))
})

test('the catalogue is deterministic, leaves the tools intact and is shorter than their schemas', (t) => {
  const before = structuredClone(functions)
  const catalog = localCatalog(functions)
  assert.equal(localCatalog(functions), catalog)
  assert.deepEqual(functions, before)
  const raw = JSON.stringify(functions.map((f) => f.function)).length
  const encoded = JSON.stringify(catalog).length
  t.diagnostic(`Characters: raw ${raw}, catalog ${catalog.length}, JSON-encoded catalog ${encoded}`)
  assert.ok(encoded < raw * 0.85)
})

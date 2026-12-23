// While Aibo reads an issue, speaks and prepares a document in one session,
// every step must still have the original tool names, arguments and constraints.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { JSONSchema } from 'zod/v4/core'
import { localCatalog } from '../src/assistant/local-catalog.ts'
import { functions, parseCall } from '../src/assistant/toolkit.ts'

type Schema = JSONSchema.JSONSchema

// Independent reader for the signatures currently emitted for toolkit.ts.
// Round-trip the schemas, so even a change to one branch or one bound fails.
function readArgs(signature: string, formats: Map<string, Schema>): Schema {
  const tokens = signature.match(/"(?:\\.|[^"\\])*"|\w+|\.\.|[^\s]/g) ?? []
  let pos = 0
  function take(expected: string) {
    assert.equal(tokens[pos++], expected)
  }
  function range() {
    take('[')
    const min = Number(tokens[pos++])
    take('..')
    const max = Number(tokens[pos++])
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
    } else if (type === 'string' || type === 'integer') {
      const [min, max] = range()
      schema =
        type === 'string'
          ? { type, minLength: min, maxLength: max }
          : { type, minimum: min, maximum: max }
    } else if (type === '{') {
      const start = pos - 1
      while (pos < tokens.length && tokens[pos] !== '}') pos++
      take('}')
      schema = JSON.parse(tokens.slice(start, pos).join(''))
    } else {
      assert.ok(type === 'boolean' || type === 'null')
      schema = { type }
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

function example(schema: Schema | boolean): unknown {
  assert.ok(typeof schema === 'object')
  if (schema.anyOf) return example(schema.anyOf[0])
  if (schema.enum) return schema.enum[0]
  if (schema.type === 'integer') return schema.minimum ?? 1
  if (schema.type === 'boolean') return true
  if (schema.type === 'string') {
    if (schema.pattern) return 'meeting_notes'
    return schema.maxLength && schema.maxLength > 1000
      ? '# 주간 회의\n검토 결과를 공유합니다.'
      : '주간 회의'
  }
  assert.fail('Add a fixture for this type')
}

test('every signature reconstructs the toolkit schema and generates a parseable example', () => {
  const [legend, ...lines] = localCatalog(functions).split('\n')
  assert.ok(legend.includes('Only listed keys allowed'))
  const formats = new Map<string, Schema>()
  while (lines[0]?.startsWith('string<')) {
    const line = lines.shift()!
    const split = line.indexOf(' = ')
    formats.set(line.slice(0, split), JSON.parse(line.slice(split + 3)))
  }
  assert.equal(lines.length, functions.length)
  for (const [index, { function: fn }] of functions.entries()) {
    const line = lines[index]
    assert.ok(line.startsWith(fn.name + '{') && line.endsWith('} ' + fn.description), fn.name)
    const args = readArgs(line.slice(fn.name.length, -fn.description.length - 1), formats)
    assert.deepEqual(args, fn.parameters, fn.name)

    const fields = Object.entries(args.properties!)
    const required = Object.fromEntries(
      fields
        .filter(([key]) => args.required?.includes(key))
        .map(([key, schema]) => [key, example(schema)])
    )
    // Some tools require exactly one optional change in addition to the required fields.
    let call = parseCall(fn.name, required)
    for (const [key, schema] of fields) {
      if (call) break
      if (!Object.hasOwn(required, key))
        call = parseCall(fn.name, { ...required, [key]: example(schema) })
    }
    assert.equal(call?.name, fn.name)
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

test('catalog is deterministic, leaves the toolkit intact and saves space inside the local envelope', (t) => {
  const before = structuredClone(functions)
  const catalog = localCatalog(functions)
  assert.equal(localCatalog(functions), catalog)
  assert.deepEqual(functions, before)
  const raw = JSON.stringify(functions.map((f) => f.function)).length
  const encoded = JSON.stringify(catalog).length
  t.diagnostic(`Characters: raw ${raw}, catalog ${catalog.length}, JSON-encoded catalog ${encoded}`)
  assert.ok(encoded < raw * 0.75)
})

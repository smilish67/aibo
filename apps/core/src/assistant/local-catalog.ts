import type { JSONSchema } from 'zod/v4/core'

type Schema = JSONSchema.JSONSchema
type CatalogEntry = { function: { name: string; description: string; parameters: Schema } }

// This is a view of the local model's catalog. Keep unfamiliar schema shapes
// verbatim, including any new constraints on otherwise familiar types.
export function localCatalog(functions: readonly CatalogEntry[]): string {
  const formats = new Map<string, string>()

  function field(schema: Schema | boolean): string {
    if (typeof schema === 'boolean') return JSON.stringify(schema)
    const { description, ...rest } = schema
    return signature(rest) + (description === undefined ? '' : ' ' + JSON.stringify(description))
  }

  function signature(schema: Schema): string {
    const { type, anyOf, enum: values, const: literal } = schema
    // Each shorthand must account for every keyword on this particular node.
    const count = Object.keys(schema).length
    if (anyOf && count === 1) return 'anyOf(' + anyOf.map(field).join(',') + ')'
    if (count === 1 && typeof type === 'string') return type
    if (type === 'string') {
      if (count === 2 && typeof literal === 'string') return JSON.stringify(literal)
      if (count === 2 && values && values.length > 1 && values.every((v) => typeof v === 'string'))
        return values.map((v) => JSON.stringify(v)).join('|')
      const { minLength, maxLength, format } = schema
      if (count === 3 && minLength !== undefined && maxLength !== undefined)
        return `string[${minLength}..${maxLength}]`
      if (format && /^[\w-]+$/.test(format)) {
        // Zod repeats the complete date pattern in several nested unions.
        const alias = `string<${format}>`
        const definition = JSON.stringify(schema)
        if (!formats.has(alias)) formats.set(alias, definition)
        if (formats.get(alias) === definition) return alias
      }
    }
    const { minimum, maximum, items, minItems, maxItems } = schema
    if (count === 3 && type === 'integer' && minimum !== undefined && maximum !== undefined)
      return `integer[${minimum}..${maximum}]`
    if (
      count === 4 &&
      type === 'array' &&
      items !== undefined &&
      !Array.isArray(items) &&
      minItems !== undefined &&
      maxItems !== undefined
    )
      return `Array<${field(items)}>[${minItems}..${maxItems}]`
    return JSON.stringify(schema)
  }

  const lines = functions.map(({ function: { name, description, parameters } }) => {
    const { type, properties, required = [], additionalProperties, ...extra } = parameters
    if (
      type !== 'object' ||
      !properties ||
      additionalProperties !== false ||
      Object.keys(extra).length ||
      required.some((key) => !Object.hasOwn(properties, key))
    )
      return `${name} ${JSON.stringify(parameters)} ${description}`
    const args = Object.entries(properties).map(([key, schema]) => {
      const label = /^[a-zA-Z_]\w*$/.test(key) ? key : JSON.stringify(key)
      return label + (required.includes(key) ? ':' : '?:') + field(schema)
    })
    return `${name}{${args.join(',')}} ${description}`
  })
  return [
    'name{args} description. Only listed keys allowed. ? optional. | alternatives. [min..max] inclusive for length, item count or integer value. Inline schemas use JSON Schema.',
    ...Array.from(formats, ([alias, definition]) => alias + ' = ' + definition),
    ...lines
  ].join('\n')
}

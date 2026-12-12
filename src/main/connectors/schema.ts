import { Worker } from 'node:worker_threads'
import { join, dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { connectorLimits, record, type ExternalTool } from '../../shared/connectors'
import { active, ConnectorError, inspectJson, invalid, plain } from './checks'

export type StoredTool = ExternalTool & { fingerprint: string; output?: unknown }
const unknownSchema =
  '지원하지 않는 입력 규칙이에요. 서버에서 JSON Schema 2020-12 규칙을 확인해 주세요.'
const schemaUrl = /^https:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/
const deniedNames =
  /(?:^|[._/-])(?:execute[_-]?(?:shell|command|code|script|python|sql)|run[_-]?(?:shell|command|code|script|terminal|python|sql)|shell|terminal|bash|cmd|powershell|eval|exec|ssh|subprocess|spawn|stdio)(?:$|[._/-])/i
const secretName =
  /^(?:password|passwd|api[_-]?key|(?:access[_-]?|refresh[_-]?|api[_-]?|auth[_-]?)?token|authorization|cookie|private[_-]?key|(?:client[_-]?)?secret|bearer)$/i
const illegalHeader = '지원하지 않는 MCP 헤더 설정이에요.'

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (!record(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, canonical(value[k])])
  )
}
export function headerValue(value: string) {
  if (
    /^[\x20-\x7e]+$/.test(value) &&
    value.trim() === value &&
    !(value.startsWith('=?base64?') && value.endsWith('?='))
  )
    return value
  return '=?base64?' + Buffer.from(value, 'utf8').toString('base64') + '?='
}
function inspect(
  schema: unknown,
  path: string[] | undefined,
  fields: Map<string, { key: string; path: string[]; type: string }>
) {
  if (!record(schema)) return
  if (
    schema.$schema !== undefined &&
    (typeof schema.$schema !== 'string' || !schemaUrl.test(schema.$schema))
  )
    throw new ConnectorError(unknownSchema)
  for (const ref of ['$ref', '$dynamicRef', '$recursiveRef']) {
    if (ref in schema && (typeof schema[ref] !== 'string' || !schema[ref].startsWith('#')))
      throw new ConnectorError(unknownSchema)
  }
  if (Object.hasOwn(schema, 'x-mcp-header')) {
    const key = schema['x-mcp-header']
    const type = schema.type
    if (
      !path?.length ||
      typeof key !== 'string' ||
      !/^[!#$%&'*+\-.^_|~A-Za-z0-9\x60]{1,64}$/.test(key) ||
      fields.has(key.toLowerCase()) ||
      typeof type !== 'string' ||
      !['string', 'boolean', 'integer'].includes(type) ||
      path.some((p) => secretName.test(p)) ||
      secretName.test(key) ||
      fields.size >= 32
    )
      throw new ConnectorError(illegalHeader)
    fields.set(key.toLowerCase(), { key, path, type })
  }
  for (const [k, entry] of Object.entries(schema)) {
    if (k === 'properties' && record(entry)) {
      for (const [prop, child] of Object.entries(entry))
        inspect(child, path && [...path, prop], fields)
    } else if (Array.isArray(entry)) {
      for (const value of entry) inspect(value, undefined, fields)
    } else if (record(entry)) {
      if (['patternProperties', 'dependentSchemas', '$defs', 'definitions'].includes(k)) {
        for (const value of Object.values(entry)) inspect(value, undefined, fields)
      } else inspect(entry, undefined, fields)
    }
  }
}
export function parameters(schema: unknown, input: Record<string, unknown>) {
  const headers: Record<string, string> = {}
  const fields = new Map<string, { key: string; path: string[]; type: string }>()
  inspect(schema, [], fields)
  for (const { key, path, type } of fields.values()) {
    let value: unknown = input
    for (const part of path)
      value = record(value) && Object.hasOwn(value, part) ? value[part] : undefined
    if (value == null) continue
    if (type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== type)
      throw new ConnectorError(illegalHeader)
    headers['Mcp-Param-' + key] = headerValue(String(value))
  }
  if (Buffer.byteLength(JSON.stringify(headers)) > 4096)
    throw new ConnectorError('MCP 헤더로 표시할 값이 너무 길어요.')
  return headers
}

export function toolFrom(value: unknown): StoredTool {
  if (
    !record(value) ||
    typeof value.name !== 'string' ||
    !/^[A-Za-z0-9_.-]{1,128}$/.test(value.name) ||
    deniedNames.test(value.name) ||
    !record(value.inputSchema) ||
    value.inputSchema.type !== 'object'
  )
    throw new ConnectorError(invalid)
  inspectJson(value)
  if (JSON.stringify(value).length > 80000) throw new ConnectorError(unknownSchema)
  if ('properties' in value.inputSchema && !record(value.inputSchema.properties))
    throw new ConnectorError(unknownSchema)
  if (
    'required' in value.inputSchema &&
    (!Array.isArray(value.inputSchema.required) ||
      !value.inputSchema.required.every((k) => typeof k === 'string'))
  )
    throw new ConnectorError(unknownSchema)
  parameters(value.inputSchema, {})
  if (value.outputSchema !== undefined) {
    if (typeof value.outputSchema !== 'boolean' && !record(value.outputSchema))
      throw new ConnectorError(unknownSchema)
    inspect(value.outputSchema, undefined, new Map())
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
  return {
    id: randomUUID(),
    name: value.name,
    title: plain(value.title, 120).replace(/\s+/g, ' ').trim() || value.name,
    description: plain(value.description, 2000).trim(),
    input: value.inputSchema,
    output: value.outputSchema,
    enabled: false,
    fingerprint
  }
}

export function checkArguments(input: Record<string, unknown>) {
  function inspect(value: unknown) {
    if (!value || typeof value !== 'object') return
    for (const [k, v] of Object.entries(value)) {
      if (secretName.test(k) || /^(?:shell|command|cmd|script|executable|shell_command)$/i.test(k))
        throw new ConnectorError('암호, 인증 정보나 실행 명령은 인수로 보낼 수 없어요.')
      inspect(v)
    }
  }
  inspect(input)
  if (JSON.stringify(input, null, 2).length > connectorLimits.arguments * 2)
    throw new ConnectorError('인수를 한 화면에서 검토할 수 있도록 줄여 주세요.')
}

export async function validate(schema: unknown, input: unknown, signal: AbortSignal) {
  active(signal)
  const options = {
    workerData: { schema, input },
    env: {},
    stdout: true,
    stderr: true,
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 12, stackSizeMb: 3 }
  }
  const worker =
    typeof __filename === 'string' && __filename.endsWith('.cjs')
      ? new Worker(join(dirname(__filename), 'connector-schema.cjs'), options)
      : new Worker(join(process.cwd(), 'src/main/connectors/schema-worker.ts'), {
          ...options,
          execArgv: ['--experimental-strip-types']
        })
  return new Promise<void>((resolve, reject) => {
    let finished = false
    const finish = (err?: string) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      void worker.terminate().catch(() => {})
      if (err) reject(new ConnectorError(err))
      else resolve()
    }
    const cancel = () => finish('입력 검사를 취소했어요.')
    const timer = setTimeout(() => finish('도구 입력 규칙 검사가 오래 걸려 중단했어요.'), 2500)
    signal.addEventListener('abort', cancel, { once: true })
    worker.once('error', () => finish(unknownSchema))
    worker.once('exit', () => finish(unknownSchema))
    worker.once('message', (answer: unknown) => {
      if (!record(answer)) return finish(unknownSchema)
      if (answer.valid === true) return finish()
      const path = plain(answer.path, 120).replace(/\s/g, '')
      const keyword = plain(answer.keyword, 80)
      return finish(
        keyword ? '입력이 도구의 규칙과 맞지 않아요. ' + path + ' · ' + keyword : unknownSchema
      )
    })
  })
}

import { argumentObject, record, type ExternalTool } from '../../../shared/connectors'

const allowedTypes = new Set(['string', 'integer', 'number', 'boolean', 'object', 'array', 'null'])
const sensitive =
  /(?:key|token|api_?key|bearer|authorization|credential|secret|access_?key|passw(?:d|ord)|cookie|session|private|headers?|endpoint|base_?url|default|description|api_?url|server|host_?name|^auth|^url$|^uri$|command|script|shell|^cmd$|__)/i
export type InputHint = { name: string; type: string; required: boolean }

/** Derive an allowlisted outline only. Do not serialize raw schema, tool details or field values. */
export function inputHints(input: Record<string, unknown>): InputHint[] {
  if (!record(input.properties)) return []
  const required = new Set(Array.isArray(input.required) ? input.required : [])
  const fields: InputHint[] = []
  for (const [name, field] of Object.entries(input.properties)) {
    if (fields.length >= 32) break
    if (
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,43}$/.test(name) ||
      sensitive.test(name) ||
      !record(field) ||
      typeof field.type !== 'string' ||
      !allowedTypes.has(field.type) ||
      field.writeOnly === true ||
      (typeof field.format === 'string' &&
        ['password', 'secret', 'token'].includes(field.format.toLowerCase()))
    )
      continue
    fields.push({ name, type: field.type, required: required.has(name) })
  }
  return fields
}
export function promptText(name: string, hints: InputHint[], enabled: boolean) {
  const properties = Object.fromEntries(hints.map((h) => [h.name, { type: h.type }]))
  const shape = {
    type: 'object',
    properties,
    required: hints.filter((h) => h.required).map((h) => h.name)
  }
  const instructions = enabled
    ? [
        '값이 준비되면 다음 형식으로 한 줄만 답해 주세요. text에서 도구 이름 뒤의 {}를 JSON 문자열로 이스케이프한 입력 객체로 바꿔 주세요.',
        '[aibo]' + JSON.stringify({ tool: 'tools', text: name + ' {}' })
      ]
    : ['직접 복사할 수 있도록 입력 JSON 객체만 답해 주세요.']
  return [
    '외부 도구 ' + name + '에 사용할 입력 초안을 함께 준비해 주세요.',
    '제가 공유한 항목만 쓰고, 정보가 부족하면 먼저 물어봐 주세요. 도구를 실행하지 마세요.',
    JSON.stringify(shape),
    ...instructions,
    '',
    '질문',
    ''
  ].join('\n')
}
export function proposedInput(
  route: { tab?: string; toolName?: string; task?: string },
  tool: ExternalTool
) {
  if (
    !tool.enabled ||
    route.tab !== tool.id ||
    route.toolName !== tool.name ||
    !route.task ||
    route.task.length > 2000
  )
    return
  try {
    argumentObject(route.task)
    // Show exactly the incoming string until the user chooses it. The main process performs validation.
    return route.task
  } catch {
    return
  }
}

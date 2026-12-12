export const modernVersion = '2026-07-28'
export const handshakeVersions = ['2025-11-25', '2025-06-18', '2025-03-26'] as const
export type ConnectorVersion = typeof modernVersion | (typeof handshakeVersions)[number]
export const connectionModes = {
  auto: '자동 협상',
  modern: '2026 · 요청별 연결',
  legacy: '2025 · 초기화 방식'
}
export type ConnectionMode = keyof typeof connectionModes
export const connectorLimits = {
  arguments: 24000,
  text: 30000,
  servers: 24,
  tools: 500,
  display: 13000
}
export type ConnectorHit = { id: string; title: string; excerpt: string }
export type ExternalTool = {
  id: string
  name: string
  title: string
  description: string
  input: Record<string, unknown>
  enabled: boolean
}
export type ConnectorServer = {
  id: string
  rev: number
  label: string
  endpoint: string
  mode: ConnectionMode
  credential: 'none' | 'session' | 'protected'
  ready: boolean
  connected: boolean
  version?: ConnectorVersion
  at?: number
  tools: ExternalTool[]
  skipped: number
}
export type ConnectorDirectory = { servers: ConnectorServer[]; canRemember: boolean }
export type ConnectorApproval = {
  token: string
  expires: number
  owner: string
  endpoint: string
  server: string
  version: ConnectorVersion
  credential: boolean
  tool: string
  json: string
  headers: Record<string, string>
}
export type ConnectorOutput = {
  tool: string
  server: string
  at: number
  error: boolean
  omitted: number
  text: string
  truncated: boolean
}
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// A preview, the form editor and a model proposal must agree on each supplied value.
// Parse the syntax first so quoted strings and nested objects can be walked unambiguously.
export function argumentObject(source: string): Record<string, unknown> {
  if (source.length > connectorLimits.arguments) throw Error('도구 입력은 24,000자까지 가능해요.')
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw Error('입력 JSON의 따옴표와 쉼표, 괄호를 확인해 주세요.')
  }
  if (!record(value)) throw Error('도구 입력은 { }로 감싼 JSON 객체여야 해요.')
  const keys: Set<string>[] = []
  const tokens = /"(?:\\.|[^"\\])*"|[{}]/g
  for (const match of source.matchAll(tokens)) {
    const token = match[0]
    if (token === '{') {
      if (keys.length > 30) throw Error('JSON이 너무 깊어요. 항목을 줄여 주세요.')
      keys.push(new Set())
    } else if (token === '}') keys.pop()
    else {
      const content = JSON.parse(token) as string
      if (/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(content))
        throw Error('숨긴 문자나 방향 제어 문자를 입력에서 제거해 주세요.')
      if (!/^\s*:/.test(source.slice(match.index! + token.length))) continue
      const names = keys[keys.length - 1]
      if (names.has(content))
        throw Error('한 객체 안에 같은 이름의 입력이 두 번 있어요. 중복한 항목을 정리해 주세요.')
      names.add(content)
    }
  }
  return value
}

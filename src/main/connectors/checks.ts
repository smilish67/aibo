import { z } from 'zod'
import { argumentObject } from '../../shared/connectors'

export class ConnectorError extends Error {}
export const stale = '연결이나 허용 범위가 바뀌었어요. 목록을 다시 읽고 확인해 주세요.'
export const closed = '연결을 중단했어요.'
export const invalid =
  '서버에서 지원하는 MCP 응답을 받지 못했어요. 주소와 방식이 맞는지 확인해 주세요.'
export const uncertain =
  '호출 결과를 확인하지 못했어요. 서버에서 이미 처리했을 수 있으니 결과를 확인하세요. 다시 보내지 않았어요.'
export const ownerKey = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
export const uid = z.uuid()
export const ref = { id: uid, rev: z.number().int().positive() }
export const label = z
  .string()
  .trim()
  .min(1)
  .max(52)
  .regex(/^[^\p{Cc}\p{Cf}<>/\\]+$/u)
export const mode = z.enum(['auto', 'modern', 'legacy'])
export const secret = z
  .string()
  .min(8)
  .max(4096)
  .regex(/^[A-Za-z0-9_~+/.-]+=*$/)
export function parse<S extends z.ZodType>(
  schema: S,
  data: unknown,
  hint = '입력값을 확인해 주세요.'
) {
  const checked = schema.safeParse(data)
  if (!checked.success) throw new ConnectorError(hint)
  return checked.data
}
export function active(signal: AbortSignal) {
  if (signal.aborted)
    throw new ConnectorError(
      signal.reason?.name === 'TimeoutError' ? '제한 시간을 넘겨 서버와 연결을 끊었어요.' : closed
    )
}
export function plain(value: unknown, max: number) {
  if (typeof value !== 'string') return ''
  return value
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u200b\u200e\u200f\ufeff]/gu,
      ''
    )
    .slice(0, max)
}
export function inspectJson(value: unknown) {
  let budget = 30000
  function walk(v: unknown, depth: number) {
    if (--budget < 0 || depth > 30)
      throw new ConnectorError('JSON이 너무 깊거나 커요. 항목을 줄여 주세요.')
    if (
      typeof v === 'number' &&
      (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))
    )
      throw new ConnectorError('안전하게 표시할 수 없는 숫자예요. 범위를 확인해 주세요.')
    if (typeof v === 'string' && /[\ud800-\udfff]/u.test(v))
      throw new ConnectorError('잘못된 문자가 포함된 JSON이에요.')
    if (typeof v === 'object' && v !== null) {
      for (const [k, child] of Object.entries(v)) {
        if (
          ['__proto__', 'prototype', 'constructor'].includes(k) ||
          /[\p{Cc}\p{Cf}\ud800-\udfff]/u.test(k) ||
          k.length > 512
        )
          throw new ConnectorError('허용하지 않는 JSON 속성 이름이에요.')
        walk(child, depth + 1)
      }
    }
  }
  walk(value, 0)
}
export function parseInput(source: string) {
  let value: Record<string, unknown>
  try {
    value = argumentObject(source)
  } catch (error) {
    throw new ConnectorError(error instanceof Error ? error.message : '입력값을 확인해 주세요.')
  }
  inspectJson(value)
  return value
}

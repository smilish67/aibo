import { isActivityOp, type ActivityInput } from '../../shared/activity'

const reference = (item: unknown) =>
  typeof item === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(item)
    ? item
    : undefined
const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
/** No generic serialization. In particular never pass input, output, failure reason or external id. */
export function receipt(
  op: string,
  owner: string,
  at: number,
  start: number,
  outcome: 'done' | 'error',
  raw: unknown,
  output?: unknown
): ActivityInput | undefined {
  if (!isActivityOp(op)) return
  const input = obj(raw),
    result = obj(output)
  if (
    outcome === 'done' &&
    ((op === 'calendar:save' && !result.event) ||
      (op === 'files:pick' && (!Array.isArray(output) || !output.length)) ||
      ((op.endsWith(':export') || op.endsWith(':exportGroup') || op.endsWith(':start')) &&
        (output === false || output === null)) ||
      ((op === 'project:start' || op === 'surface:start') && output === undefined))
  )
    return
  if (
    (op === 'sekai:apply' && result.partial === true) ||
    (op === 'connectors:commit' && result.error === true)
  )
    outcome = 'error'
  const base = { op, owner, at, duration: Math.max(0, at - start), outcome }
  const id = reference(result.id) ?? reference(input.id)
  if (op.startsWith('team:')) return { ...base, jobId: id, chatId: reference(result.chatId) }
  if (op.startsWith('tasks:') && !/board|plane/i.test(op))
    return { ...base, taskId: id ?? reference(obj(input.original).id) }
  if (op.startsWith('knowledge:') && op !== 'knowledge:publishWiki') return { ...base, noteId: id }
  if (op.startsWith('calendar:')) return { ...base, eventId: reference(obj(result.event).id) ?? id }
  if (op === 'chat:send') return { ...base, chatId: reference(input.chatId) }
  if (op === 'chat:stop' || op === 'chat:branch') return { ...base, chatId: id }
  if (op === 'chat:export') return { ...base, chatId: reference(raw) }
  return base
}

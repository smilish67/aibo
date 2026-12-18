import { Id, Label } from '@aibo/protocol'
import { z } from 'zod'

export const Key = z.enum(['ctrlC', 'tab', 'arrowUp', 'arrowDown'])
const text = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\x00-\x1f\x7f\u2028\u2029]*$/)
export const Input = z.union([
  z.strictObject({ text, enter: z.boolean().default(true), approvalId: Id.optional() }),
  z.strictObject({ key: Key, approvalId: Id.optional() })
])
export type Input = z.infer<typeof Input>
export const Session = z.strictObject({ id: z.uuid(), title: Label })
export const Frame = z.strictObject({
  text: z.string().max(300000),
  cursor: Id,
  reset: z.boolean().optional()
})
export const Job = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('create') }),
  z.strictObject({ op: z.literal('read'), id: z.uuid(), cursor: Id.optional() }),
  z.strictObject({ op: z.literal('submit'), id: z.uuid(), text, enter: z.boolean() }),
  z.strictObject({ op: z.literal('key'), id: z.uuid(), key: Key }),
  z.strictObject({ op: z.literal('close'), id: z.uuid() }),
  z.strictObject({ op: z.literal('status') })
])
export type Job = z.infer<typeof Job>
export const Request = z.strictObject({ requestId: z.uuid(), job: Job })
export const Response = z.union([
  z.strictObject({ requestId: z.uuid(), ok: z.literal(true), data: z.unknown() }),
  z.strictObject({
    requestId: z.uuid(),
    ok: z.literal(false),
    code: z.enum(['session_gone', 'orca_unavailable', 'busy', 'rejected'])
  })
])
export const Done = z.strictObject({ ok: z.literal(true) })

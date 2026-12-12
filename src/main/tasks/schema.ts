import { z } from 'zod'
import { taskPriorities } from '../../shared/tasks'

export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
export const uuid = z.guid()
export const rev = z.number().int().positive()
export const title = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u)
export const priority = z.enum(taskPriorities)
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((text) => {
    const date = new Date(text + 'T00:00:00Z')
    return (
      text > '1900-12-31' &&
      text < '9999-01-01' &&
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === text
    )
  })
export const draft = z.strictObject({
  board: uuid,
  column: uuid,
  title,
  notes: z.string().trim().max(6000),
  priority,
  due: day.optional(),
  assignee: id.optional(),
  checks: z.array(z.strictObject({ text: title.max(180), done: z.boolean() })).max(40)
})
export class TaskError extends Error {}
export function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  warning = '입력한 내용을 다시 확인해 주세요.'
) {
  const result = schema.safeParse(value)
  if (!result.success) throw new TaskError(warning)
  return result.data
}

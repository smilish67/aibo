import { z } from 'zod'
const id = z.string().min(1)
const cursor = z.number().int().nonnegative()
const comparison = z.object({
  key: id,
  at: z.number(),
  result: z
    .object({
      verdict: z.enum(['impact', 'unchanged', 'uncertain']),
      reason: z.string().trim().min(1).max(400),
      reply: cursor.max(11)
    })
    .nullable()
})
export const watch = z.object({
  enabled: z.boolean(),
  through: cursor,
  includeTextThrough: cursor.optional(),
  files: z
    .object({
      area: id,
      channel: id,
      thread: id,
      token: z.uuid(),
      original: z.array(z.tuple([id, id, id])).max(12)
    })
    .optional(),
  auto: z
    .object({
      model: z.string().trim().min(1).max(180),
      channel: id,
      thread: id,
      token: z.uuid(),
      sendFiles: z.uuid().optional(),
      comparison: comparison.optional()
    })
    .optional()
})

import { z } from 'zod'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { MAX_CONTEXT_MODEL_ID_CHARS } from '../../../../../shared/agent-session/conversation-context/agent-session-context-usage'

export const nameLimit = 80
export const instructionsLimit = 4000

// Match chat's UTF-16 length checks. Zod's max counts code points.
export const chatModelSchema = z
  .string()
  .min(1)
  .refine(
    (id) =>
      id.length <= MAX_CONTEXT_MODEL_ID_CHARS &&
      id === id.trim() &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(id)
  )

export const appearanceSchema = z.strictObject({
  modelId: z.uuid().optional(),
  line: z.string().max(250),
  voice: z.strictObject({
    uri: z.string().max(2048),
    rate: z.number().min(0.5).max(2),
    pitch: z.number().min(0.5).max(2)
  })
})
export type Appearance = z.infer<typeof appearanceSchema>

// Installation is host-specific. A temporarily unavailable brain is still a valid profile.
export const colleagueSchema = z.strictObject({
  id: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(nameLimit),
  instructions: z.string().trim().max(instructionsLimit),
  agent: z.custom<TuiAgent>(isTuiAgent),
  chatModel: chatModelSchema.optional(),
  character: appearanceSchema.optional()
})

export type Colleague = z.infer<typeof colleagueSchema>

import { z } from 'zod'
import { motionSchema } from '../characters/motion'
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
  motion: motionSchema.optional(),
  playOnRequest: z.boolean().optional(),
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

// Keep a saved reference to an absent provider inert. Never pass it to a launch API.
export const savedBrain = z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,127}$/u)
// Corrupt optional motion data must not block the rest of a profile on startup.
const savedAppearance = appearanceSchema.extend({
  motion: motionSchema.optional().catch(undefined),
  playOnRequest: z.boolean().optional().catch(undefined)
})
export const savedColleague = colleagueSchema.extend({
  agent: savedBrain,
  character: savedAppearance.optional()
})
export type SavedColleague = z.infer<typeof savedColleague>
export type MissingBrain = { position: number; person: SavedColleague }

export function splitRoster(roster: SavedColleague[]) {
  const people: Colleague[] = []
  const missingBrains: MissingBrain[] = []
  for (const [position, person] of roster.entries()) {
    if (isTuiAgent(person.agent)) {
      people.push({ ...person, agent: person.agent })
    } else {
      missingBrains.push({ position, person })
    }
  }
  return { people, missingBrains: missingBrains.length ? missingBrains : undefined }
}

export function savedRoster(area: {
  people: Colleague[]
  missingBrains?: MissingBrain[]
}): SavedColleague[] {
  if (!area.missingBrains?.length) {
    return area.people
  }
  const roster: SavedColleague[] = []
  let active = 0
  for (const { position, person } of area.missingBrains) {
    while (roster.length < position && active < area.people.length) {
      roster.push(area.people[active++])
    }
    roster.push(person)
  }
  return roster.concat(area.people.slice(active))
}

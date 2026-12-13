import type { Area } from '../area-schema'
import { savePeople } from './roster'
import {
  colleagueSchema,
  type Colleague,
  type MissingBrain,
  savedRoster,
  splitRoster
} from './model'

export function reconnectColleague(
  area: Area,
  missing: MissingBrain,
  agent: Colleague['agent'],
  available: readonly Colleague['agent'][]
): Partial<Area> | undefined {
  if (area.archived || !area.missingBrains?.includes(missing) || !available.includes(agent)) {
    return
  }
  const previous = missing.person
  const roster = savedRoster(area)
  const name = previous.name.normalize().toLowerCase()
  if (
    roster.some(
      (p) => p !== previous && (p.id === previous.id || p.name.normalize().toLowerCase() === name)
    )
  ) {
    return
  }
  // Model names and old chat receipts are meaningful only on their original provider.
  const next = colleagueSchema.safeParse({ ...previous, agent, chatModel: undefined })
  if (!next.success) {
    return
  }
  const restored = splitRoster(roster.map((p) => (p === previous ? next.data : p)))
  return { ...savePeople(area, restored.people), ...restored }
}

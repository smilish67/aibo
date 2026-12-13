import { useAppStore } from '@/store'
import { type Area, checkAreaWrites, updateArea, useAreas } from '../area-store'
import { teamWorkspace } from '../sessions/team-routing'
import { changeHints, type HintChange } from './hint-model'
import { repeatedRecords } from './repeated'
import { preferenceChange, type Preference } from './preferences'
import { preferenceEvidence } from './preference-routing'

function activeContext(area: Area) {
  const data = useAreas.getState()
  const app = useAppStore.getState()
  if (
    !data.ready ||
    data.conflict ||
    data.error ||
    !data.profileId ||
    app.activeOrcaProfileId !== data.profileId ||
    app.orcaProfileSwitching ||
    !app.workspaceSessionReady ||
    area.archived ||
    !data.areas.includes(area) ||
    data.areas.filter((a) => a.id === area.id).length !== 1
  ) {
    return
  }
  const workspace = teamWorkspace(app, area)
  return workspace && { workspace, data }
}

export function setRecordHints(area: Area, change: HintChange): void {
  const ctx = activeContext(area)
  if (!ctx) {
    return
  }
  const { workspace, data } = ctx
  if (typeof change !== 'string') {
    const people = area.people.filter((p) => p.id === change.personId)
    if (
      people.length !== 1 ||
      ('key' in change &&
        !repeatedRecords(area, people[0], data.channels, workspace).some(
          ({ entry }) => entry.key === change.key
        ))
    ) {
      return
    }
  }
  const next = changeHints(area.recordHints, change)
  if (next !== area.recordHints) {
    updateArea(area.id, { recordHints: next })
  }
}

export type RuleTarget = {
  area: Area
  personId: string
  key: string
  before?: Preference
}

export async function savePreference(
  { area, personId, key, before }: RuleTarget,
  phrase: string | null
): Promise<'saved' | 'deleted' | 'stale' | 'limit' | 'unsaved'> {
  const ctx = activeContext(area)
  const members = area.people.filter((p) => p.id === personId)
  if (
    !ctx ||
    members.length !== 1 ||
    (before &&
      (before.personId !== personId || before.key !== key || !area.preferences?.includes(before)))
  ) {
    return 'stale'
  }
  const { workspace, data } = ctx
  const person = members[0]
  if (phrase !== null) {
    const found = before
      ? preferenceEvidence(area, person, data.channels, workspace, before)
      : repeatedRecords(area, person, data.channels, workspace).find((row) => row.entry.key === key)
    if (!found) {
      return 'stale'
    }
    if (!before && (area.preferences?.length ?? 0) >= 60) {
      return 'limit'
    }
  }
  const after = phrase === null ? undefined : { personId, key, phrase, confirmedAt: Date.now() }
  const preferences = preferenceChange(area.preferences, { before, after })
  if (preferences === area.preferences) {
    return 'stale'
  }
  updateArea(area.id, { preferences })
  const written = await checkAreaWrites()
  const latest = useAreas.getState()
  if (
    !written ||
    latest.profileId !== data.profileId ||
    !latest.areas.some((row) => row.id === area.id && row.preferences === preferences)
  ) {
    return 'unsaved'
  }
  return after ? 'saved' : 'deleted'
}

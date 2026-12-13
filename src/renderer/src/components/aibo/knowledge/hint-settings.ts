import { useAppStore } from '@/store'
import { type Area, updateArea, useAreas } from '../area-store'
import { teamWorkspace } from '../sessions/team-routing'
import { changeHints, type HintChange } from './hint-model'
import { repeatedRecords } from './repeated'

export function setRecordHints(area: Area, change: HintChange): void {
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
  if (!workspace) {
    return
  }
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

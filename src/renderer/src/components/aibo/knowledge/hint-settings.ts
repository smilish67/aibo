import { useAppStore } from '@/store'
import { type Area, updateArea, useAreas } from '../area-store'
import { teamWorkspace } from '../sessions/team-routing'
import { changeHints } from './hint-model'
import { repeatedRecords } from './repeated'

export function setRecordHints(area: Area, change: Parameters<typeof changeHints>[1]): void {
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
    const person = area.people.find((p) => p.id === change.personId)
    if (
      !person ||
      !repeatedRecords(area, person, data.channels, workspace).some(
        ({ entry }) => entry.key === change.key
      )
    ) {
      return
    }
  }
  const next = changeHints(area.recordHints, change)
  if (next !== area.recordHints) {
    updateArea(area.id, { recordHints: next })
  }
}

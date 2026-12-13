import { checkAreaWrites, useAreas, type Area } from '../area-store'
import { savedRoster } from '../colleagues/model'
import { removeCopy, type AreaFile } from './file-library'

export function appearanceOwners(area: Area, fileId: string) {
  return savedRoster(area).filter((person) => person.character?.modelId === fileId)
}

export function hasCopyReference(area: Area, fileId: string): boolean {
  return area.files.some((file) => file.id === fileId) || appearanceOwners(area, fileId).length > 0
}

// A failed document write still owns its bytes until retry or "Load latest" settles.
export async function releaseDetachedCopy(
  profileId: string,
  areaId: string,
  file: AreaFile,
  operation: 'add' | 'remove'
): Promise<void> {
  if (!(await checkAreaWrites())) {
    await new Promise<void>((resolve) => {
      function settled() {
        const state = useAreas.getState()
        if (
          state.profileId !== profileId ||
          (state.ready && !state.pending && !state.error && !state.conflict)
        ) {
          unsubscribe()
          resolve()
        }
      }
      const unsubscribe = useAreas.subscribe(settled)
      settled()
    })
  } else if (operation === 'add') {
    return
  }
  const state = useAreas.getState()
  const area = state.areas.find((row) => row.id === areaId)
  if (
    state.profileId === profileId &&
    state.ready &&
    !state.error &&
    !state.conflict &&
    !state.pending &&
    area &&
    !hasCopyReference(area, file.id)
  ) {
    await removeCopy(areaId, file.id)
  }
}

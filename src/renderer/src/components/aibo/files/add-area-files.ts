import { useAppStore } from '@/store'
import { updateArea, useAreas, type Area } from '../area-store'
import { releaseDetachedCopy } from './appearance-copies'
import { importAreaFiles, removeCopy } from './file-library'

// The file picker, pane and pinned companion can all copy bytes concurrently.
// Keep their original destination, but merge into the latest version of its file list.
export async function addAreaFiles(area: Area, files: File[], cleanupFailed: () => void) {
  const { profileId } = useAreas.getState()
  function target() {
    const app = useAppStore.getState()
    const data = useAreas.getState()
    if (
      !profileId ||
      app.orcaProfileSwitching ||
      app.activeOrcaProfileId !== profileId ||
      data.profileId !== profileId ||
      !data.ready ||
      data.error ||
      data.conflict
    ) {
      return
    }
    const matches = data.areas.filter((row) => row.id === area.id)
    const [row] = matches
    return matches.length === 1 &&
      !row.archived &&
      row.binding === area.binding &&
      row.instance === area.instance &&
      row.projectId === area.projectId
      ? row
      : undefined
  }
  if (!profileId || !files.length || target() !== area) {
    return []
  }
  const copies = await importAreaFiles(area.id, files)
  if (!target()) {
    await Promise.all(copies.map((copy) => removeCopy(area.id, copy.id)))
    return []
  }
  updateArea(area.id, (current) => ({ files: [...copies, ...current.files] }))
  void Promise.all(
    copies.map((copy) => releaseDetachedCopy(profileId, area.id, copy, 'add'))
  ).catch(cleanupFailed)
  return copies
}

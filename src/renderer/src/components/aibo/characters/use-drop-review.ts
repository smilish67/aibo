import { useLayoutEffect, useRef, useState } from 'react'
import { useAreas } from '../area-store'
import { addAreaFiles, type AreaFile } from '../files'
import type { FolderSelection } from './ColleagueFolder'
import {
  availableFiles,
  currentFolder,
  folderTarget,
  watchFolder,
  type FolderContext,
  type FolderTarget
} from './folder-actions'

type Review = {
  id: string
  count: number
  take: () => FolderSelection | undefined
  dismiss: () => void
}

// Imports prepend to the library. Never rebind a dropped file by name or ID.
function liveTarget(start: FolderTarget, selected: AreaFile[]) {
  const area = useAreas.getState().areas.find((row) => row.id === start.area.id)
  if (!area) {
    return
  }
  const before = start.area.files
  const added = area.files.length - before.length
  if (
    added < 0 ||
    !before.every((file, index) => area.files[added + index] === file) ||
    !currentFolder({ ...start, area: { ...start.area, files: area.files } })
  ) {
    return
  }
  if (selected.length) {
    const available = new Set(availableFiles(area.files))
    const first = area.files.indexOf(selected[0])
    if (
      selected.some((file, index) => area.files[first + index] !== file || !available.has(file))
    ) {
      return
    }
  }
  return { ...start, area }
}

type PendingReview = { dismiss?: () => void }

async function importForReview(
  latest: PendingReview,
  setReview: (value: Review | undefined) => void,
  context: FolderContext,
  files: File[],
  cleanupFailed: () => void
) {
  // A second gesture supersedes the first even while either import is still pending.
  latest.dismiss?.()
  const start = folderTarget(context)
  if (!start) {
    return addAreaFiles(context.area, files, cleanupFailed)
  }
  let stop: (() => void) | undefined
  function dismiss() {
    if (latest.dismiss === dismiss) {
      latest.dismiss = undefined
      stop?.()
      setReview(undefined)
    }
  }
  function observe(target: FolderTarget, selected: AreaFile[]) {
    return watchFolder(target, () => {
      if (!liveTarget(target, selected)) {
        dismiss()
      }
    })
  }
  latest.dismiss = dismiss
  stop = observe(start, [])
  let retained = false
  try {
    const saved = await addAreaFiles(context.area, files, cleanupFailed)
    if (!saved.length || latest.dismiss !== dismiss) {
      return saved
    }
    const target = liveTarget(start, saved)
    if (target && saved.length === files.length) {
      stop()
      stop = observe(target, saved)
      retained = true
      setReview({
        id: saved[0].id,
        count: saved.length,
        dismiss,
        take() {
          const current = latest.dismiss === dismiss && liveTarget(target, saved)
          dismiss()
          return current ? { target: current, initial: saved } : undefined
        }
      })
    }
    return saved
  } finally {
    if (!retained) {
      dismiss()
    }
  }
}

export function useDropReview() {
  const [review, setReview] = useState<Review>()
  const active = useRef<PendingReview>({})
  useLayoutEffect(() => {
    const latest = active.current
    return () => latest.dismiss?.()
  }, [])

  function saveDrop(context: FolderContext, files: File[], cleanupFailed: () => void) {
    return importForReview(active.current, setReview, context, files, cleanupFailed)
  }

  return { review, saveDrop }
}

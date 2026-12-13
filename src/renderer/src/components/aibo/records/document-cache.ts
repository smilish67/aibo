import { create } from 'zustand'
import { useAreas, type Area } from '../area-store'
import type { AreaFile } from '../files/file-library'
import { readDocument, type Reading } from '../files/document-text'
import { linkedChannel, watchedTargets } from './impact'
import { planAttachments, type Readings } from './attachment-plan'
import { sourceUpdates } from './citation'

export const useReadings = create<Readings>(() => new Map())

export function libraryFor(area: Area) {
  return { files: area.files, readings: useReadings.getState() }
}

function requestedFiles() {
  const needed = new Map<AreaFile, string>()
  const { ready, areas, channels, error } = useAreas.getState()
  if (ready && !error) {
    for (const area of areas) {
      if (area.archived) {
        continue
      }
      for (const { source, watch } of watchedTargets(area.records)) {
        if (!watch?.files) {
          continue
        }
        const update = sourceUpdates(channels, watch, source)
        if (!update) {
          continue
        }
        const channel = linkedChannel(channels, area.id, source)
        const plan = planAttachments(
          area.id,
          channel?.id,
          watch,
          update.thread,
          source.replyCount ?? 0,
          update.added,
          libraryFor(area)
        )
        for (const { file } of plan?.attachments ?? []) {
          if (file) {
            needed.set(file, area.id)
          }
        }
      }
    }
  }
  return needed
}

export function monitorDocuments() {
  const overflow: Reading = { state: 'limit' }
  let stopped = false
  let running = false
  let pending = false
  let timer: number | undefined
  async function refresh() {
    pending = true
    if (running) {
      return
    }
    running = true
    try {
      while (!stopped && pending) {
        pending = false
        const needed = requestedFiles()
        const current = useReadings.getState()
        const kept = new Map<AreaFile, Reading>()
        const todo: [AreaFile, string][] = []
        for (const [file, areaId] of needed) {
          const cached = current.get(file)
          if (kept.size + todo.length >= 128) {
            kept.set(file, overflow)
          } else if (cached && cached !== overflow) {
            kept.set(file, cached)
          } else {
            todo.push([file, areaId])
          }
        }
        if (
          todo.length ||
          kept.size !== current.size ||
          Array.from(kept).some(([key, value]) => current.get(key) !== value)
        ) {
          useReadings.setState(kept, true)
        }
        for (const [file, id] of todo) {
          if (stopped || pending) {
            break
          }
          const value = await readDocument(id, file)
          if (stopped) {
            return
          }
          if (requestedFiles().get(file) === id) {
            useReadings.setState(new Map(useReadings.getState()).set(file, value), true)
          }
        }
      }
    } finally {
      running = false
    }
  }
  function schedule() {
    if (timer !== undefined || stopped) {
      return
    }
    timer = window.setTimeout(() => {
      timer = undefined
      void refresh()
    }, 80)
  }
  const unsubscribe = useAreas.subscribe(schedule)
  schedule()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    unsubscribe()
    useReadings.setState(new Map(), true)
  }
}

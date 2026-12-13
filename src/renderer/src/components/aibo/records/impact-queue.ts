import { sourceUpdates } from './citation'
import { libraryFor, monitorDocuments, useReadings } from './document-cache'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openArea } from '../area-navigation'
import { updateArea, useAreas } from '../area-store'
import { applyComparison, outcomeChanges, pendingComparisons, watchedTargets } from './impact'

export function watchEvidence() {
  const compare = window.aiboWorkspace?.compareImpact
  let previous: Set<string> | undefined
  let activeProfile: string | undefined
  const initialFiles = new Set<string>()
  function notify() {
    const { ready, error, pending, areas, channels, profileId } = useAreas.getState()
    if (!ready || error || pending) {
      return
    }
    if (activeProfile !== profileId) {
      previous = undefined
      activeProfile = profileId
      initialFiles.clear()
    }
    const next = new Set<string>()
    for (const area of areas) {
      if (area.archived) {
        continue
      }
      if (!previous) {
        for (const target of watchedTargets(area.records)) {
          if (target.watch?.files) {
            const update = sourceUpdates(channels, target.watch, target.source)
            for (const row of update?.added ?? []) {
              initialFiles.add(
                JSON.stringify([area.id, target.kind, target.id, target.watch.files.token, row.id])
              )
            }
          }
        }
      }
      for (const { target, eventId, message, replyId } of outcomeChanges(
        area.id,
        area.records,
        channels,
        libraryFor(area)
      ).values()) {
        next.add(eventId)
        const restored =
          target.watch?.files &&
          initialFiles.has(
            JSON.stringify([area.id, target.kind, target.id, target.watch.files.token, replyId])
          )
        if (previous && !restored && !previous.has(eventId)) {
          toast(
            translate('aibo.impact_alert', 'A change may affect “{{title}}”', {
              title: target.title
            }),
            {
              id: eventId,
              description: `${area.title} · ${message.slice(0, 95)}`,
              action: {
                label: translate('aibo.impact_review', 'Review evidence'),
                onClick: () => openArea(area.id, target.kind, target.id)
              }
            }
          )
        }
      }
    }
    previous = next
  }
  let stopped = false
  let running = false
  let timer: number | undefined
  async function run() {
    const snapshot = useAreas.getState()
    if (!compare || stopped || running || !snapshot.ready || snapshot.pending || snapshot.error) {
      return
    }
    for (const area of snapshot.areas) {
      if (area.archived) {
        continue
      }
      const [job] = pendingComparisons(area.id, area.records, snapshot.channels, libraryFor(area))
      if (!job) {
        continue
      }
      running = true
      try {
        const result = await compare(job.input).catch(() => null)
        const live = useAreas.getState()
        const current = live.areas.find((item) => item.id === area.id)
        if (
          stopped ||
          live.profileId !== snapshot.profileId ||
          !live.ready ||
          live.error ||
          !current ||
          current.archived
        ) {
          return
        }
        const records = applyComparison(
          area.id,
          current.records,
          live.channels,
          job,
          result,
          Date.now(),
          libraryFor(current)
        )
        if (records === current.records) {
          return
        }
        updateArea(area.id, { records })
      } finally {
        running = false
        schedule()
      }
      return
    }
  }
  function schedule() {
    if (stopped || timer !== undefined) {
      return
    }
    timer = window.setTimeout(() => {
      timer = undefined
      notify()
      void run()
    }, 350)
  }
  const unwatch = monitorDocuments()
  const unsubscribeFiles = useReadings.subscribe(schedule)
  const unsubscribe = useAreas.subscribe(schedule)
  schedule()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    unsubscribe()
    unsubscribeFiles()
    unwatch()
  }
}

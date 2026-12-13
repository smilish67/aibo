import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openArea } from '../area-navigation'
import { updateArea, useAreas } from '../area-store'
import { applyComparison, outcomeChanges, pendingComparisons } from './impact'

export function watchEvidence() {
  const compare = window.aiboWorkspace?.compareImpact
  let previous: Set<string> | undefined
  function notify() {
    const { ready, error, pending, areas, channels } = useAreas.getState()
    if (!ready || error || pending) {
      return
    }
    const next = new Set<string>()
    for (const area of areas) {
      if (area.archived) {
        continue
      }
      for (const { target, eventId, message } of outcomeChanges(
        area.id,
        area.records,
        channels
      ).values()) {
        next.add(eventId)
        if (previous && !previous.has(eventId)) {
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
      const [job] = pendingComparisons(area.id, area.records, snapshot.channels)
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
          Date.now()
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
  const unsubscribe = useAreas.subscribe(schedule)
  schedule()
  return () => {
    stopped = true
    window.clearTimeout(timer)
    unsubscribe()
  }
}

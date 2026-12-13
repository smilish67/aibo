import { useState } from 'react'
import { ArrowUpRight, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { useCatalog, type WorkspaceLink } from '../area-catalog'
import { useAreas, type Area } from '../area-store'
import { openArea } from '../area-navigation'
import { stamp } from '../records/citation'
import type { Dispatch } from '../sessions/delegation'
import type { OnChatFlash } from '../sessions/flash-opened-chat'
import { dispatchStatus, latestInChat, openDispatch } from '../sessions/open-dispatch'
import { closeGuide } from './entry'

type Reference = { area: Area; row: Dispatch; profile: string }

export function visitChat(
  { area, row, profile, onFlash }: Reference & { onFlash?: OnChatFlash },
  onOpen: () => void,
  failed: string
) {
  try {
    if (openDispatch({ profileId: profile, area, viewer: area, row }, onFlash)) {
      onOpen()
    }
  } catch {
    toast.error(failed)
  }
}

export function receiptStatus(row: Dispatch, status: ReturnType<typeof dispatchStatus>) {
  if (status === 'stale' || status === 'closed') {
    return status
  }
  return row.acceptance && row.acceptance !== 'accepted' ? row.acceptance : status
}

export function useStatusLabel() {
  const t = useTranslate()
  return {
    rejected: t('aibo.guide_declined', 'Request rejected'),
    unconfirmed: t('aibo.guide_unverified', 'Receipt unconfirmed'),
    stale: t('aibo.team_result_stale', 'Check connection'),
    closed: t('aibo.team_result_closed', 'Chat closed'),
    working: t('aibo.assign_working', 'Working'),
    waiting: t('aibo.team_result_waiting', 'Waiting for input'),
    blocked: t('aibo.team_result_blocked', 'Action needed'),
    done: t('aibo.team_result_done', 'Turn finished'),
    open: t('aibo.team_result_open', 'Chat open')
  }
}

function HistoryRow({ area, row, links, profile }: Reference & { links: WorkspaceLink[] }) {
  const t = useTranslate()
  const labels = useStatusLabel()
  const areas = useAreas((s) => s.areas)
  const status = useAppStore((s) => dispatchStatus(s, links, areas, area, row))
  const unavailable = status === 'closed' || status === 'stale'
  const fail = t('aibo.team_result_changed', 'Check the original area and chat connection.')
  function view() {
    if (unavailable) {
      closeGuide()
      openArea(area.id, row.origin?.kind ?? 'sessions', row.origin?.id)
      return
    }
    visitChat({ area, row, profile }, () => closeGuide(), fail)
  }
  return (
    <Button
      type="button"
      variant="ghost-inset"
      className="w-full h-auto justify-start text-left"
      onClick={view}
    >
      <MessagesSquare className="text-muted-foreground" />
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="truncate">
          {row.sender} · {row.directLabel ?? row.origin?.title}
        </span>
        <span className="text-xs font-normal truncate text-muted-foreground">
          {area.project} / {area.title} · {stamp(row.at)}
        </span>
      </span>
      <span className="text-xs text-muted-foreground">{labels[receiptStatus(row, status)]}</span>
      <ArrowUpRight />
    </Button>
  )
}

export function GuideHistory({
  areas,
  profile,
  query
}: {
  areas: Area[]
  profile: string
  query: string
}) {
  const t = useTranslate()
  const [limit, more] = useState(4)
  const { links } = useCatalog()
  const terms = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const rows = areas
    .flatMap((area) =>
      area.archived
        ? []
        : area.dispatches.flatMap((row) => {
            if ((!row.directLabel && !row.origin) || !latestInChat(area, row)) {
              return []
            }
            const line = [area.project, area.title, row.sender, row.directLabel, row.origin?.title]
              .join(' ')
              .toLowerCase()
            const score = terms.filter(
              (term) => line.includes(term) || term.startsWith(row.sender.toLowerCase())
            ).length
            return !terms.length || score ? [{ area, row, score }] : []
          })
    )
    .sort((a, b) => b.score - a.score || b.row.at - a.row.at)
  if (!rows.length) {
    return null
  }
  return (
    <section className="min-w-0 border-t pt-3 space-y-0.5">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('aibo.guide_recent', 'Open a recent conversation')}
      </h3>
      {rows.slice(0, limit).map(({ area, row }) => (
        <HistoryRow key={row.token} area={area} row={row} links={links} profile={profile} />
      ))}
      {rows.length > limit && (
        <Button size="sm" variant="ghost-muted" onClick={() => more(limit + 16)}>
          {t('aibo.inbox_more', 'Show more')}
        </Button>
      )}
    </section>
  )
}

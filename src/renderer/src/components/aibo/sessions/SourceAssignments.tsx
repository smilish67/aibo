import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAreas, type Area } from '../area-store'
import type { SharedChannels } from '../records/model'
import { DispatchResult } from './DispatchResult'
import type { Dispatch } from './delegation'
import { channelForThread } from './open-dispatch'

type Source = { area: Area; kind: 'channels' | 'tickets'; item: string }
type Assignment = { area: Area; row: Dispatch }

function recipient(row: Dispatch) {
  if (row.personId) {
    return ['person', row.personId, row.agent]
  }
  // Changing or removing a colleague clears their personId. Do not merge by display name.
  if (!row.groupId && row.sender === structuredAgentLabel(row.agent)) {
    return ['agent', row.agent]
  }
  return ['session', row.agent, row.worktreeId, row.host, row.tabId, row.sessionId, row.createdAt]
}

export function sourceGroups(
  { area, kind, item }: Source,
  areas: Area[],
  channels: SharedChannels
) {
  const latest: Assignment[] = []
  const history: Assignment[] = []
  const channelId = kind === 'channels' ? channelForThread(channels, item) : undefined
  if (
    area.archived ||
    !areas.includes(area) ||
    (kind === 'channels'
      ? !channelId
      : area.records.tickets.filter((ticket) => ticket.id === item).length !== 1)
  ) {
    return { latest, history }
  }
  const owners = kind === 'channels' ? areas.filter((a) => !a.archived) : [area]
  const matches = owners.flatMap((owner) =>
    owner.dispatches
      .filter(
        ({ origin }) =>
          origin?.kind === kind && origin.id === item && origin.channelId === channelId
      )
      .map((row) => ({ area: owner, row }))
  )
  matches.sort((a, b) => Number(b.area === area) - Number(a.area === area) || b.row.at - a.row.at)
  const seen = new Set<string>()
  for (const match of matches) {
    const key = JSON.stringify([match.area.id, ...recipient(match.row)])
    if (seen.has(key)) {
      history.push(match)
    } else {
      latest.push(match)
      seen.add(key)
    }
  }
  return { latest, history }
}

export function SourceAssignments(source: Source) {
  const t = useTranslate()
  const areas = useAreas((s) => s.areas)
  const channels = useAreas((s) => s.channels)
  const profile = useAreas((s) => s.profileId)
  const [expanded, setExpanded] = useState<string>()
  const { latest, history } = sourceGroups(source, areas, channels)
  if (!latest.length || !profile) {
    return null
  }
  const scope = JSON.stringify([profile, source.area.id, source.kind, source.item])
  const showing = expanded === scope
  function result({ area, row }: Assignment) {
    return (
      <DispatchResult
        key={JSON.stringify([area.id, row.token])}
        viewer={source.area}
        area={area}
        row={row}
        inline
      />
    )
  }
  return (
    <div className="min-w-0 space-y-1">
      {latest.map(result)}
      {history.length > 0 && (
        <Button
          type="button"
          size="toolbar"
          variant="ghost-inset"
          aria-expanded={showing}
          onClick={() => setExpanded(showing ? undefined : scope)}
        >
          {showing ? <ChevronDown /> : <ChevronRight />}
          {t('aibo.team_result_history', 'Earlier requests · {{total}}', { total: history.length })}
        </Button>
      )}
      {showing && history.map(result)}
    </div>
  )
}

import type { Translate } from '@/i18n/use-translate'
import type { AppState } from '@/store/types'
import { redactString } from '../../../../../shared/observability/redactor'
import { clipAtWord } from '../../../../../shared/text/surrogate-safe-text-slice'
import type { useAreas, Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { currentOrigin, sameOrigin, type Dispatch } from '../sessions/delegation'
import { directSummary, guideMember } from '../sessions/guide-routing'
import { latestInChat } from '../sessions/open-dispatch'

type AreaState = ReturnType<typeof useAreas.getState>

export function activeProfile(app: AppState, profile?: string) {
  return (
    !!profile &&
    app.activeOrcaProfileId === profile &&
    !app.orcaProfileSwitching &&
    app.workspaceSessionReady
  )
}

export function requestState(data: AreaState, area: Area, person: Colleague, row: Dispatch) {
  if (
    !data.ready ||
    data.error ||
    data.conflict ||
    area.archived ||
    !data.areas.includes(area) ||
    data.areas.filter((a) => a.id === area.id).length !== 1 ||
    area.companionId !== person.id ||
    !guideMember(area, person) ||
    row.setup ||
    row.sender !== person.name ||
    row.agent !== person.agent ||
    area.dispatches.find((d) => d.personId === person.id) !== row
  ) {
    return
  }
  // Never fall back to an older chat if the latest assignment has been superseded.
  const { origin } = row
  if (
    !latestInChat(area, row) ||
    area.dispatches.find((d) => d.tabId === row.tabId) !== row ||
    area.dispatches.some(
      (d) =>
        d.sessionId === row.sessionId &&
        d.host === row.host &&
        (d.personId !== person.id ||
          !!d.directLabel !== !!row.directLabel ||
          ((d.origin || origin) && !sameOrigin(d.origin, origin)))
    ) ||
    data.areas.flatMap((a) => a.dispatches).filter((d) => d.token === row.token).length !== 1 ||
    (row.groupId && origin?.kind !== 'channels') ||
    (origin && (!origin.sourceRevision || !currentOrigin(area, data.channels, origin))) ||
    (origin?.kind === 'channels' &&
      !data.channels.channels.some((c) => c.id === origin.channelId && c.areaIds.includes(area.id)))
  ) {
    return 'stale'
  }
  return 'current'
}

export function requestLabel(area: Area, row: Dispatch, t: Translate) {
  // Channel titles and tickets created from posts can contain the original message.
  if (row.origin?.kind === 'channels') {
    return t('aibo.cast_channel_request', 'Channel request')
  }
  const ticket = row.origin && area.records.tickets.find((item) => item.id === row.origin?.id)
  if (row.origin && (!ticket || ticket.source || ticket.file)) {
    return t('aibo.cast_ticket_request', 'Ticket request')
  }
  const title = redactString(row.directLabel ?? ticket?.title ?? '', 'server')
  return clipAtWord(directSummary(title), 32) || t('aibo.cast_last', 'Latest request')
}

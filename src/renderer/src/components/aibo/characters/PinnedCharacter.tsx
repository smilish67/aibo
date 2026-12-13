import { useId, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  SlidersHorizontal
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type { AppState } from '@/store/types'
import { redactString } from '../../../../../shared/observability/redactor'
import { clipAtWord } from '../../../../../shared/text/surrogate-safe-text-slice'
import { currentWorkspaceId, matchWorkspace, workspaceCatalog } from '../area-catalog'
import { useAreas, updateArea, type Area } from '../area-store'
import { openArea, useNavigation, workspaceArea } from '../area-navigation'
import type { Colleague } from '../colleagues/model'
import { importAreaFiles } from '../files'
import { removeCopy } from '../files/file-library'
import { useStatusLabel, visitChat } from '../guide/GuideHistory'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'
import { IconAction } from '../home/HomeControls'
import { currentOrigin, sameOrigin, type Dispatch } from '../sessions/delegation'
import { directSummary, guideChat, guideMember } from '../sessions/guide-routing'
import { dispatchStatus, latestInChat } from '../sessions/open-dispatch'
import { CharacterFace } from './CharacterFace'
import { useActivity } from './CharacterReply'
import { ColleagueFolder } from './ColleagueFolder'

export default function PinnedCharacter({ area }: { area: Area }) {
  const profile = useAreas((s) => s.profileId)
  const profileReady = useAppStore((s) => activeProfile(s, profile))
  if (!profileReady) {
    return null
  }
  const person = area.people.find((p) => p.id === area.companionId)
  return person ? <Companion area={area} person={person} key={person.id} /> : null
}

type AreaState = ReturnType<typeof useAreas.getState>

function activeProfile(app: AppState, profile?: string) {
  return (
    !!profile &&
    app.activeOrcaProfileId === profile &&
    !app.orcaProfileSwitching &&
    app.workspaceSessionReady
  )
}

function requestState(data: AreaState, area: Area, person: Colleague, row: Dispatch) {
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

function requestLabel(area: Area, row: Dispatch, t: Translate) {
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

function Companion({ area, person }: { area: Area; person: Colleague }) {
  const t = useTranslate()
  const [show, expand] = useState(true)
  const labels = useStatusLabel()
  const { row, status: activity } = useActivity(area, person)
  const profile = useAreas((s) => s.profileId)
  const request = useAreas((s) => (show && row ? requestState(s, area, person, row) : undefined))
  const status = request === 'stale' ? 'stale' : request && activity
  const unavailable = status === 'stale' || status === 'closed'
  const description = useId()

  function viewRequest() {
    const data = useAreas.getState()
    const app = useAppStore.getState()
    const links = workspaceCatalog(app)
    const workspace = matchWorkspace(
      links,
      currentWorkspaceId(app),
      app.activeWorkspaceExecutionHostId
    )
    const tab = workspace && selectActiveTabForWorktree(app, workspace.id)
    const changed = t('aibo.team_result_changed', 'Check the original area and chat connection.')
    if (
      !profile ||
      data.profileId !== profile ||
      !activeProfile(app, profile) ||
      !row ||
      !request ||
      requestState(data, area, person, row) !== request ||
      !workspace ||
      workspaceArea(
        data.areas,
        workspace,
        tab?.contentType === 'aibo' ? tab.entityId : undefined,
        useNavigation.getState().selected[workspace.key]
      ) !== area
    ) {
      toast.error(changed)
      return
    }
    if (unavailable) {
      openArea(area.id, 'sessions')
      return
    }
    const live = dispatchStatus(app, links, data.areas, area, row)
    if (
      live === 'stale' ||
      live === 'closed' ||
      (row.directLabel && guideChat(app, area, data.areas, person)?.row !== row)
    ) {
      toast.error(changed)
      return
    }
    visitChat({ area, row, profile }, () => {}, changed)
  }

  const root = useRef<HTMLDivElement>(null)
  const accept = async (files: File[]) => {
    if (!profile || !files.length) {
      return
    }
    try {
      const imported = await importAreaFiles(area.id, files)
      const state = useAreas.getState()
      const active = state.areas.find((a) => a.id === area.id)
      if (
        state.profileId !== profile ||
        !active ||
        active.archived ||
        active.binding !== area.binding
      ) {
        await Promise.all(imported.map((f) => removeCopy(area.id, f.id)))
        return
      }
      updateArea(area.id, { files: [...imported, ...active.files] })
      toast.success(
        t('aibo.cast_dropped', 'Saved {{count}} file(s) in {{area}}. Nothing has been sent.', {
          count: imported.length,
          area: active.title
        }),
        {
          action: {
            label: t('aibo.cast_show_files', 'Show files'),
            onClick: () => openArea(area.id, 'files', imported[0]?.id)
          }
        }
      )
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : t('aibo.cast_drop_error', 'Could not copy these files.')
      )
    }
  }
  const drop = useOsFileDropOwner(root, { kind: 'files', onFiles: (files) => void accept(files) })
  const Chevron = show ? ChevronDown : ChevronRight
  return (
    <div ref={drop} className="min-w-0 space-y-1 border-y border-sidebar-border py-1.5">
      <div className="flex items-center min-w-0">
        <Button
          type="button"
          size="toolbar"
          variant="ghost-muted"
          className="min-w-0 flex-1 justify-start"
          aria-expanded={show}
          onClick={() => expand(!show)}
        >
          <Chevron />
          <span className="truncate">{person.name}</span>
        </Button>
        {profile && <ColleagueFolder area={area} person={person} profileId={profile} />}
        <IconAction
          label={t('aibo.cast_open', 'Open character studio')}
          onClick={() => openArea(area.id, 'characters', person.id)}
        >
          <SlidersHorizontal />
        </IconAction>
      </div>
      {show && (
        <>
          {person.character?.modelId && (
            <div className="h-40 w-full">
              <CharacterFace
                area={area}
                name={person.name}
                modelId={person.character.modelId}
                compact
                mood={
                  status === 'working' ? 'thinking' : status === 'waiting' ? 'listening' : 'idle'
                }
              />
            </div>
          )}
          {row && status ? (
            <div className="min-w-0 text-xs">
              <div id={description} className="truncate px-2 font-medium text-sidebar-foreground">
                <span className="sr-only">{person.name} · </span>
                <bdi>
                  {status !== 'stale'
                    ? requestLabel(area, row, t)
                    : t('aibo.cast_last', 'Latest request')}
                </bdi>
              </div>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-1 pl-2">
                <span
                  id={`${description}-status`}
                  role="status"
                  className="truncate text-muted-foreground"
                >
                  {labels[status]}
                </span>
                <Button
                  key={JSON.stringify([
                    profile,
                    row.token,
                    row.tabId,
                    row.sessionId,
                    row.createdAt,
                    unavailable
                  ])}
                  type="button"
                  size="toolbar"
                  variant="ghost-inset"
                  className="ml-auto max-w-full min-w-0"
                  aria-describedby={`${description} ${description}-status`}
                  onClick={viewRequest}
                >
                  <span className="truncate">
                    {unavailable
                      ? t('aibo.cast_check_sessions', 'Check sessions')
                      : t('aibo.guide_visit', 'Open chat')}
                  </span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : (
            <div className="px-2 text-xs text-muted-foreground truncate">{area.title}</div>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full min-w-0"
            disabled={!profile}
            onClick={() => {
              if (profile && !addressGuide(profile, destinationKey(area, person))) {
                toast.error(
                  t('aibo.guide_queue_full', 'Review your pending requests before adding another.')
                )
              }
            }}
          >
            <MessageCircle />
            <span className="truncate">
              {t('aibo.cast_ask', 'Ask {{name}}', { name: person.name })}
            </span>
          </Button>
          <p className="text-xs text-muted-foreground px-2">
            {t('aibo.cast_drop', 'Drop files here to keep a copy in this area.')}
          </p>
        </>
      )}
    </div>
  )
}

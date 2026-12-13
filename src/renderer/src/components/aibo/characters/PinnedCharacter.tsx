import { useId, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  SlidersHorizontal,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { currentWorkspaceId, matchWorkspace, workspaceCatalog } from '../area-catalog'
import { useAreas, type Area } from '../area-store'
import { openArea, useNavigation, workspaceArea } from '../area-navigation'
import type { Colleague } from '../colleagues/model'
import { receiptStatus, useStatusLabel, visitChat } from '../guide/GuideHistory'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'
import { IconAction } from '../home/HomeControls'
import { guideChat } from '../sessions/guide-routing'
import { dispatchStatus } from '../sessions/open-dispatch'
import { CharacterFace } from './CharacterFace'
import { useActivity } from './CharacterReply'
import { ColleagueFolder, type FolderSelection } from './ColleagueFolder'
import { activeProfile, requestLabel, requestState } from './pinned-request'
import { useMarkWorkingChat } from '../tabs/PinnedWorkBorder'
import { useDropReview } from './use-drop-review'
import { usePinnedGuide } from './use-pinned-guide'

export default function PinnedCharacter({ area }: { area: Area }) {
  const profile = useAreas((s) => s.profileId)
  const profileReady = useAppStore((s) => activeProfile(s, profile))
  if (!profileReady) {
    return null
  }
  const person = area.people.find((p) => p.id === area.companionId)
  return person ? <Companion area={area} person={person} key={person.id} /> : null
}

function Companion({ area, person }: { area: Area; person: Colleague }) {
  const t = useTranslate()
  const [show, expand] = useState(true)
  const labels = useStatusLabel()
  const { row, status: activity } = useActivity(area, person)
  const profile = useAreas((s) => s.profileId)
  const request = useAreas((s) => (show && row ? requestState(s, area, person, row) : undefined))
  const status = request === 'stale' ? 'stale' : request && activity
  useMarkWorkingChat(status === 'working' && row?.directLabel ? row : undefined)
  const unavailable = status === 'stale' || status === 'closed'
  const description = useId()
  const { bindHost, guide } = usePinnedGuide(area, person)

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
    const alreadyHere = app.activeView === 'terminal' && tab?.id === row.tabId
    const onFlash = alreadyHere ? undefined : guide(workspace, row)
    visitChat({ area, row, profile, onFlash }, () => {}, changed)
  }

  const root = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<FolderSelection>()
  const { review, saveDrop } = useDropReview()
  const accept = async (files: File[]) => {
    if (!profile || !files.length) {
      return
    }
    try {
      const imported = await saveDrop({ area, person, profileId: profile }, files, () => {
        toast.error(t('aibo.file_cleanup_failed', 'Could not remove an unused file copy.'))
      })
      if (!imported.length) {
        toast.error(
          t('aibo.file_add_changed', 'The area changed. Check your files before trying again.')
        )
        return
      }
      toast.success(
        t('aibo.cast_dropped', 'Saved {{count}} file(s) in {{area}}. Nothing has been sent.', {
          count: imported.length,
          area: area.title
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
        {profile && (
          <ColleagueFolder
            area={area}
            person={person}
            profileId={profile}
            dialog={dialog}
            onChange={setDialog}
          />
        )}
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
              <div ref={bindHost} className="size-full">
                <CharacterFace
                  area={area}
                  name={person.name}
                  modelId={person.character.modelId}
                  latestRequest={row?.token}
                  requestMotion={
                    person.character.playOnRequest &&
                    row?.acceptance === 'accepted' &&
                    request === 'current' &&
                    !unavailable
                      ? person.character.motion
                      : undefined
                  }
                  compact
                  mood={
                    status === 'working' ? 'thinking' : status === 'waiting' ? 'listening' : 'idle'
                  }
                />
              </div>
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
                  {labels[receiptStatus(row, status)]}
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
      {review && (
        <div key={review.id} className="flex min-w-0 items-center gap-1">
          <Button
            type="button"
            size="toolbar"
            variant="outline"
            className="min-w-0 flex-1"
            aria-haspopup="dialog"
            disabled={!!dialog}
            onClick={() => {
              const next = review.take()
              if (next) {
                setDialog((current) => current ?? next)
              }
            }}
          >
            <span className="truncate">
              {t('aibo.cast_review_drop', 'Review dropped files ({{count}})', {
                count: review.count
              })}
            </span>
          </Button>
          <IconAction
            label={t('aibo.cast_dismiss_drop', 'Dismiss file review')}
            onClick={review.dismiss}
          >
            <X />
          </IconAction>
        </div>
      )}
    </div>
  )
}

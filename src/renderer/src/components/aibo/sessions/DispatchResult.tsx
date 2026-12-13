import { DirectReplyReview } from './DirectReplyReview'
import { SentKnowledge } from '../knowledge/SentKnowledge'
import { noteFromReply } from './draft-from-reply'
import { useState, useRef, useEffect } from 'react'
import { ArrowUpRight, MessageSquareReply } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { useCatalog } from '../area-catalog'
import { saveChannels, updateArea, useAreas, type Area } from '../area-store'
import { openArea } from '../area-navigation'
import { stamp } from '../records/citation'
import { createReturn, destinationState, type Dispatch } from './delegation'
import {
  activeDispatches,
  dispatchStatus,
  latestInChat,
  openDispatch,
  openDispatchSource,
  reviewContext,
  type DispatchRef
} from './open-dispatch'
import { readDelegatedReply } from './delegated-reply'
import { SessionProblem } from './session-html'

type Props = {
  area: Area
  viewer?: Area
  row: Dispatch
  inline?: boolean
}

export function DispatchResult({ area, viewer = area, row, inline }: Props) {
  const profileId = useAreas((s) => s.profileId)
  if (!profileId) {
    return null
  }
  const key = JSON.stringify([
    profileId,
    viewer.id,
    area.id,
    area.projectId,
    area.binding,
    area.instance,
    row.token,
    row.groupId,
    row.host,
    row.worktreeId,
    row.tabId,
    row.sessionId,
    row.createdAt,
    row.agent,
    row.personId,
    row.origin?.kind,
    row.origin?.channelId,
    row.origin?.id,
    row.origin?.sourceRevision
  ])
  return (
    <Result key={key} profileId={profileId} viewer={viewer} area={area} row={row} inline={inline} />
  )
}

function Result(props: DispatchRef & { inline?: boolean }) {
  const { area, viewer, row, inline } = props
  const t = useTranslate()
  const channels = useAreas((s) => s.channels)
  const areas = useAreas((s) => s.areas)
  const { links } = useCatalog()
  const peers = activeDispatches(areas)
  const target = destinationState(area, channels, row, peers)
  const other = area.id !== viewer.id
  const inSessionList = !inline && !other
  const areaLabel =
    area.project === area.title ? area.title : [area.project, area.title].join(' / ')
  const [reply, setReply] = useState<string>()
  const [reading, setReading] = useState(false)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const status = useAppStore((s) => dispatchStatus(s, links, areas, area, row))
  const channel = row.origin?.kind === 'channels'
  const working = status === 'working'
  const unavailable = status === 'closed' || status === 'stale'
  const latest = latestInChat(area, row)
  const canRead =
    row.clientMessageId !== null && !other && latest && !unavailable && target && !target.posted
  const label = {
    stale: t('aibo.team_result_stale', 'Check connection'),
    closed: t('aibo.team_result_closed', 'Chat closed'),
    working: t('aibo.assign_working', 'Working'),
    waiting: t('aibo.team_result_waiting', 'Waiting for input'),
    blocked: t('aibo.team_result_blocked', 'Action needed'),
    done: t('aibo.team_result_done', 'Turn finished'),
    open: t('aibo.team_result_open', 'Chat open')
  }[status]
  const failure = (e: unknown): void => {
    toast.error(
      e instanceof SessionProblem
        ? e.message
        : t('aibo.assign_read_error', 'Could not load this reply. Check the original chat.')
    )
  }
  function navigate(open: (ref: DispatchRef) => void) {
    try {
      open(props)
    } catch (e) {
      failure(e)
    }
  }
  async function read() {
    if (abort.current) {
      return
    }
    const controller = new AbortController()
    abort.current = controller
    setReading(true)
    try {
      const text = await readDelegatedReply(
        reviewContext(props).tab,
        row.token,
        controller.signal,
        row.clientMessageId
      )
      controller.signal.throwIfAborted()
      reviewContext(props)
      setReply(text)
    } catch (e) {
      if (!controller.signal.aborted) {
        failure(e)
      }
    }
    abort.current = null
    setReading(false)
  }
  function post(asNote = false) {
    if (!reply?.trim() || !row.origin) {
      return
    }
    try {
      const { area: current, channels: shared, peers: active } = reviewContext(props)
      const next = createReturn(current, shared, row, reply, Date.now(), active)
      if (!next) {
        failure(
          new SessionProblem(
            t('aibo.team_result_conflict', 'The reply is already saved or the source changed.')
          )
        )
        return
      }
      if (asNote) {
        const note = noteFromReply(current.records, shared, row, reply, active)
        updateArea(area.id, {
          records: { ...current.records, notes: [note, ...current.records.notes] }
        })
        setReply(undefined)
        openArea(area.id, 'arcadia', note.id)
        return
      }
      if (next.channels) {
        saveChannels(next.channels)
      }
      if (next.records) {
        updateArea(area.id, { records: next.records })
      }
      setReply(undefined)
      openArea(area.id, row.origin.kind, row.origin.id)
    } catch (e) {
      failure(e)
    }
  }
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <Button
          size="toolbar"
          variant="ghost-inset"
          className={cn('min-w-0 max-w-full', inSessionList && 'h-auto min-h-7')}
          disabled={unavailable}
          onClick={() => navigate(openDispatch)}
        >
          <span
            className={
              inSessionList ? 'min-w-0 text-left whitespace-normal wrap-anywhere' : 'truncate'
            }
          >
            {row.sender}
          </span>
          <ArrowUpRight />
        </Button>
        {other && (
          <Button
            size="toolbar"
            variant="link-quiet"
            className="min-w-0 max-w-full"
            title={areaLabel}
            onClick={() => navigate(openDispatchSource)}
          >
            <span className="truncate">
              {t('aibo.team_result_area', 'View in {{area}}', { area: areaLabel })}
            </span>
          </Button>
        )}
        {!inline && !row.origin && row.directLabel && (
          <span className="max-w-full truncate" title={row.directLabel}>
            {row.directLabel}
          </span>
        )}
        {!inline && row.origin && (
          <Button
            size="toolbar"
            variant="link-quiet"
            className="min-w-0 max-w-full"
            onClick={() => navigate(openDispatchSource)}
          >
            <span className="truncate">{target?.label ?? row.origin.title}</span>
          </Button>
        )}
        <span className="text-muted-foreground">{stamp(row.at)}</span>
        <span>
          {latest || unavailable ? label : t('aibo.team_result_previous', 'Earlier turn')}
        </span>
        {row.origin && !target && (
          <span className="text-muted-foreground">
            {t('aibo.assign_changed', 'Source changed · check the original chat')}
          </span>
        )}
        {target?.posted && <span>{t('aibo.assign_done', 'Reply saved')}</span>}
        {!other && latest && row.origin && row.clientMessageId === null && (
          <span className="text-muted-foreground">
            {t('aibo.team_route_no_receipt', 'No message receipt. Check the original chat.')}
          </span>
        )}
        {inSessionList && <DirectReplyReview {...props} />}
        {canRead && reply === undefined && (
          <Button
            disabled={working || reading}
            className="ml-auto"
            size="xs"
            variant="outline"
            onClick={() => void read()}
          >
            <MessageSquareReply />
            {reading
              ? t('aibo.assign_reading', 'Reading…')
              : t('aibo.assign_review', 'Review reply')}
          </Button>
        )}
      </div>
      {inSessionList && row.requestedModel?.trim() && (
        <dl className="flex min-w-0 flex-wrap items-baseline gap-x-2 px-2 text-xs wrap-anywhere">
          <dt className="text-muted-foreground">
            {t('aibo.assign_requested_model', 'Model ID requested for this new chat')}
          </dt>
          <dd className="min-w-0 select-text font-mono whitespace-pre-wrap">
            <bdi>{row.requestedModel}</bdi>
          </dd>
        </dl>
      )}
      {inSessionList && <SentKnowledge notes={area.records.notes} keys={row.knowledgeKeys} />}
      {reply !== undefined && canRead && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {channel
              ? t(
                  'aibo.assign_channel_notice',
                  'All areas in this profile can read the reply. Remove private details before posting.'
                )
              : t(
                  'aibo.assign_private_notice',
                  'Only the internal comments on this ticket will receive the reply.'
                )}
          </p>
          <Textarea
            rows={5}
            value={reply}
            aria-label={t('aibo.assign_edit', 'Review the reply before posting')}
            onChange={(e) => setReply(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={() => setReply(undefined)}>
              {t('aibo.assign_cancel', 'Cancel')}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={working || !reply.trim()}
              onClick={() => post(true)}
            >
              {t('aibo.assign_note', 'Save as an Arcadia draft')}
            </Button>
            <Button size="xs" disabled={working || !reply.trim()} onClick={() => post()}>
              {channel
                ? t('aibo.assign_post', 'Post to thread')
                : t('aibo.assign_comment', 'Save internal comment')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

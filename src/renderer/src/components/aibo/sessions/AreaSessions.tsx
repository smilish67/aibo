import { Activity, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  FileCode2,
  MessageSquare,
  Terminal,
  Unlink2
} from 'lucide-react'
import { toast } from 'sonner'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { linkedTabs, openAreaSession, useSessionTabs, type SessionTab } from './area-session-tabs'
import { readChatHtml, startChat, startTerminal, useSessionAgents } from './session-actions'
import { SessionProblem } from './session-html'
import { SessionMenus } from './SessionMenus'
import { SessionPrompt } from './SessionPrompt'
import { DraftSwitcher } from './DraftSwitcher'
import { clearSubmittedPrompt, draftBufferKey, promptBufferEntry } from './draft-buffer'
import { ColleagueSettings } from '../colleagues/ColleagueSettings'
import { RestoreColleagues } from '../colleagues/RestoreColleagues'
import { savePeople, type Dispatch } from './delegation'
import { deliverRequest } from './deliver'
import { DispatchResult } from './DispatchResult'
import { updateArea, type Area } from '../area-store'
import { useTranslate } from '@/i18n/use-translate'

export type AreaSessionsProps = {
  area: Area
  worktreeId: string
  linkedIds: string[]
  onLink: (ids: string[]) => void
  compact: boolean
  draft?: string
  onClearDraft?: () => void
  onGenerated: (html: string) => void
}

function SessionRow({
  session,
  compact,
  current,
  disabled,
  reading,
  onImport,
  onUnlink
}: {
  session: SessionTab
  compact: boolean
  current: boolean
  disabled: boolean
  reading: boolean
  onImport: () => void
  onUnlink: () => void
}) {
  const t = useTranslate()
  const { tab, title, id, agent } = session
  const chat = tab.contentType === 'agent-session'
  const spinning = useDeferredPending(reading)
  const status = useAppStore((state) =>
    chat ? state.agentStatusByPaneKey.get(chatPaneKey(tab.entityId))?.state : undefined
  )
  const note =
    status === 'working'
      ? '응답 중'
      : status === 'blocked' || status === 'waiting'
        ? '확인 필요'
        : null
  const Icon = chat ? MessageSquare : Terminal
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-1 rounded-md',
        current && 'bg-accent text-accent-foreground'
      )}
      data-current={current}
    >
      <Button
        type="button"
        variant="ghost-inset"
        size="sm"
        className="h-auto min-h-8 min-w-0 flex-1 justify-start text-left"
        aria-label={t('aibo.open_original_tab_for_21d468', 'Open original tab for {{value0}}', {
          value0: title
        })}
        onClick={() => openAreaSession(tab.worktreeId, id)}
      >
        <Icon className="size-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 py-1">
          <span className="block truncate">{title}</span>
          {!compact && (
            <span className="block truncate text-xs text-muted-foreground">
              {structuredAgentLabel(agent)} ·{' '}
              {chat ? t('aibo.chat_7d8c76', 'Chat') : t('aibo.terminal_06acff', 'Terminal')}
              {note && ` · ${note}`}
            </span>
          )}
        </span>
        {compact && note && <span className="text-2xs text-muted-foreground">{note}</span>}
        <ArrowUpRight className="size-3.5 text-muted-foreground" />
      </Button>
      {chat && !compact && (
        <Button
          type="button"
          size="toolbar"
          variant="outline"
          disabled={disabled || !!note}
          onClick={onImport}
        >
          {spinning ? <LoadingSpinner className="size-4" /> : <FileCode2 />}{' '}
          {t('aibo.import_to_studio_427b4e', 'Import to App Studio')}
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-toolbar"
            variant="ghost-muted-inset"
            disabled={disabled}
            aria-label={t('aibo.unlink_cbb59d', 'Unlink {{value0}}', { value0: title })}
            onClick={onUnlink}
          >
            <Unlink2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {t('aibo.unlink_from_area_b6a000', 'Unlink from area')}
        </TooltipContent>
      </Tooltip>
    </li>
  )
}

export function AreaSessions(props: AreaSessionsProps) {
  return <SessionPanel key={JSON.stringify([props.worktreeId, props.area.id])} {...props} />
}

function RecentRequests({ area }: { area: Area }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  // Defer older results until first use, then keep reply edits when the list folds.
  const hasOpened = useLatchedOpen(open)
  const recent = area.dispatches.slice(0, 5)
  const earlier = area.dispatches.slice(recent.length)

  function request(row: Dispatch) {
    return (
      <li key={row.token} className="pt-1 pb-2 first:pt-0 last:pb-0">
        <DispatchResult row={row} area={area} />
      </li>
    )
  }

  return (
    <section className="min-w-0 space-y-2 border-t pt-3">
      <h2 className="text-sm font-semibold">{t('aibo.assign_recent', 'Recent requests')}</h2>
      <ol className="divide-y">{recent.map(request)}</ol>
      {earlier.length > 0 && (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              size="toolbar"
              variant="ghost-inset"
              className="group h-auto min-h-7 max-w-full text-left whitespace-normal wrap-anywhere"
            >
              <ChevronRight className="size-3.5 group-data-[state=open]:rotate-90" />
              {t('aibo.team_result_history', 'Earlier requests · {{total}}', {
                total: earlier.length
              })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent forceMount className="data-[state=closed]:hidden">
            {hasOpened && (
              <Activity mode={open ? 'visible' : 'hidden'}>
                <ol className="divide-y pt-2">{earlier.map(request)}</ol>
              </Activity>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

type SessionAction = 'start' | 'send' | SessionTab

async function runSessionAction(
  kind: SessionAction,
  action: (signal: AbortSignal) => Promise<void>,
  active: RefObject<AbortController | null>,
  setPending: (kind: SessionAction | null) => void,
  setError: (message: string) => void
): Promise<void> {
  if (active.current) {
    return
  }
  const controller = new AbortController()
  active.current = controller
  setPending(kind)
  setError('')
  try {
    await action(controller.signal)
  } catch (cause) {
    if (!controller.signal.aborted) {
      setError(
        cause instanceof SessionProblem
          ? cause.message
          : '세션 작업을 완료하지 못했습니다. 연결 상태를 확인하세요.'
      )
    }
  } finally {
    active.current = null
    setPending(null)
  }
}

function SessionPanel(props: AreaSessionsProps) {
  const t = useTranslate()
  const { area, worktreeId, linkedIds, compact, onLink, draft, onClearDraft } = props
  const [menuOpen, setMenuOpen] = useState(false)
  const agents = useSessionAgents(worktreeId, !compact || menuOpen)
  const tabs = useSessionTabs(worktreeId)
  const linked = linkedTabs(tabs, linkedIds)
  const linkedSet = new Set(linkedIds)
  const activeId = useAppStore((state) => selectActiveTabForWorktree(state, worktreeId)?.id)
  const [pending, setPending] = useState<SessionAction | null>(null)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  useLayoutEffect(() => () => active.current?.abort(), [])

  function link(id: string) {
    const current = latest.current
    if (!current.linkedIds.includes(id)) {
      current.onLink([id, ...current.linkedIds])
    }
  }

  function run(kind: SessionAction, action: (signal: AbortSignal) => Promise<void>): Promise<void> {
    return runSessionAction(kind, action, active, setPending, setError)
  }

  return (
    <div
      className={cn('min-w-0', !compact && 'scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-4')}
    >
      <div className={cn('min-w-0', compact ? 'space-y-2' : 'mx-auto max-w-3xl space-y-5')}>
        {!compact && (
          <>
            <RestoreColleagues area={area} agents={agents} worktreeId={worktreeId} />
            <ColleagueSettings
              worktreeId={worktreeId}
              defaultBrain={area.defaultBrain}
              people={area.people}
              reserved={area.missingBrains}
              agents={agents}
              onChange={(people) => updateArea(area.id, (current) => savePeople(current, people))}
            />
            <DraftSwitcher area={area} disabled={!!pending} />
            <SessionPrompt
              key={draftBufferKey(area)}
              area={area}
              draft={draft}
              onClearDraft={onClearDraft}
              agents={agents}
              sessions={linked}
              disabled={!!pending}
              sending={pending === 'send'}
              onSend={(destination, prompt, clear, person, knowledgeKeys) => {
                void run('send', async (signal) => {
                  const submitted = promptBufferEntry(area)
                  await deliverRequest(
                    area,
                    worktreeId,
                    { ...destination, knowledgeKeys },
                    prompt,
                    agents,
                    person
                  )
                  if (
                    clearSubmittedPrompt(area, submitted) &&
                    !signal.aborted &&
                    draftBufferKey(latest.current.area) === draftBufferKey(area)
                  ) {
                    clear()
                  }
                  if (!signal.aborted) {
                    toast.success(t('aibo.request_sent_to_chat_9949c7', 'Request sent to chat.'))
                  }
                })
              }}
            />
            {area.dispatches.length > 0 && <RecentRequests area={area} />}
          </>
        )}
        <section
          className="min-w-0 space-y-2"
          aria-label={t('aibo.linked_sessions_45ec13', 'Linked sessions')}
          aria-busy={!!pending}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!compact && (
              <h2 className="text-sm font-semibold">
                {t('aibo.linked_sessions_45ec13', 'Linked sessions')} {linked.length}
              </h2>
            )}
            <SessionMenus
              agents={agents}
              available={tabs.filter((tab) => !linkedSet.has(tab.id))}
              disabled={!!pending}
              starting={pending === 'start'}
              onOpenChange={setMenuOpen}
              onLink={link}
              onStart={(agent, surface) => {
                const args = { worktreeId, agent, host: agents?.host, onOpened: link }
                void run('start', () =>
                  surface === 'chat' ? startChat(args) : startTerminal(args)
                )
              }}
            />
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {linked.length > 0 ? (
            <ul
              className={cn(
                'min-w-0 space-y-1',
                compact && 'scrollbar-sleek max-h-52 overflow-y-auto'
              )}
            >
              {linked.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  compact={compact}
                  current={session.id === activeId}
                  disabled={!!pending}
                  reading={typeof pending === 'object' && pending?.id === session.id}
                  onUnlink={() => onLink(linkedIds.filter((id) => id !== session.id))}
                  onImport={() =>
                    void run(session, async (signal) => {
                      const html = await readChatHtml(session.tab, signal)
                      if (signal.aborted) {
                        return
                      }
                      if (!latest.current.linkedIds.includes(session.id)) {
                        throw new SessionProblem(
                          '채팅 연결이 변경되었습니다. 세션을 다시 선택하세요.'
                        )
                      }
                      latest.current.onGenerated(html)
                    })
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="py-2 text-xs text-muted-foreground">
              {t(
                'aibo.start_a_session_or_link_9c2f1b',
                'Start a session or link open chats and agent terminals in this workspace.'
              )}
            </p>
          )}
          {!compact && linked.some((session) => session.tab.contentType === 'agent-session') && (
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.once_the_reply_is_complete_0a8672',
                'Once the reply is complete, choose “Import to App Studio” to bring in the HTML from the latest reply.'
              )}
            </p>
          )}
        </section>
      </div>
    </div>
  )
}

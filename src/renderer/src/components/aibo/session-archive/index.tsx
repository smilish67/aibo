import { useState } from 'react'
import { ArrowUpRight, ChevronRight, MessageSquare, Terminal, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { matchWorkspace, useCatalog, type WorkspaceLink } from '../area-catalog'
import { IconAction } from '../home/HomeControls'
import { matchesSource, tabIdentity, type SessionSnapshot } from './metadata'
import { reopenSession } from './reopen'
import { useTranslate, type Translate } from '@/i18n/use-translate'

export { captureSessions, isSessionSnapshot, type SessionSnapshot } from './model'

type Props = {
  items: SessionSnapshot[]
  liveIds: string[]
  worktreeId: string
  onRemove: (item: SessionSnapshot) => void
}

const formattedDate = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short'
})

async function openArchivedSession(
  item: SessionSnapshot,
  worktreeId: string,
  setOpening: (opening: boolean) => void,
  t: Translate
): Promise<void> {
  setOpening(true)
  try {
    await reopenSession(item, worktreeId)
  } catch {
    toast.error(
      t(
        'aibo.couldnt_open_the_original_session_20a7be',
        'Couldn’t open the original session. Its history is still available.'
      )
    )
  } finally {
    setOpening(false)
  }
}

function ArchiveEntry({
  item,
  source,
  onRemove,
  worktreeId
}: Pick<Props, 'onRemove' | 'worktreeId'> & {
  item: SessionSnapshot
  source?: WorkspaceLink
}) {
  const t = useTranslate()
  const [opening, setOpening] = useState(false)
  const chat = item.kind === 'chat'
  const Icon = chat ? MessageSquare : Terminal
  const terminalOpen = useAppStore(
    (state) =>
      !chat &&
      state.unifiedTabsByWorktree[item.worktreeId]?.some(
        (tab) =>
          tab.id === item.id &&
          tab.contentType === 'terminal' &&
          tab.createdAt === item.createdAt &&
          tab.entityId === item.entityId &&
          (!tab.executionHostId || tab.executionHostId === item.host)
      )
  )
  const host =
    item.host === 'local' ? '이 기기' : item.host.startsWith('ssh:') ? 'SSH' : '원격 기기'
  const unavailable = !matchesSource(item, source)
    ? '원래 작업 공간을 찾을 수 없음'
    : chat
      ? !structuredAgentSessionTargetForHost(item.host) && '이 기기에서 지원하지 않는 채팅'
      : !terminalOpen && '닫힌 터미널 · 기록만 남음'

  return (
    <li className="flex min-w-0 items-center gap-1 py-1">
      <Icon className="mx-2 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 text-xs">
        <div className="truncate text-sm font-medium">{item.title}</div>
        <p className="break-words text-muted-foreground">
          {structuredAgentLabel(item.agent)} · {item.workspaceTitle} · {host} ·{' '}
          {formattedDate.format(item.createdAt)}
        </p>
        {unavailable && <p className="text-muted-foreground">{unavailable}</p>}
      </div>
      {!unavailable && (
        <Button
          type="button"
          size="xs"
          variant="ghost-inset"
          disabled={opening}
          onClick={() => void openArchivedSession(item, worktreeId, setOpening, t)}
          aria-label={t(
            'aibo.open_original_session_for_f1423e',
            'Open original session for {{value0}}',
            { value0: item.title }
          )}
        >
          {opening ? t('aibo.opening_be8644', 'Opening…') : t('aibo.open_e56371', 'Open')}{' '}
          <ArrowUpRight className="size-3" />
        </Button>
      )}
      <IconAction
        label={t('aibo.clear_history_for_only_26b90c', 'Clear history for {{value0}} only', {
          value0: item.title
        })}
        disabled={opening}
        onClick={() => onRemove(item)}
      >
        <X className="size-3.5" />
      </IconAction>
    </li>
  )
}

export function SessionArchive({
  items,
  liveIds,
  worktreeId,
  onRemove
}: Props): React.JSX.Element | null {
  const t = useTranslate()
  const { workspace, links } = useCatalog()
  const tabs = useAppStore((s) => s.unifiedTabsByWorktree[worktreeId])
  const linked = new Set(liveIds)
  const visible = new Map(tabs?.filter((tab) => linked.has(tab.id)).map((tab) => [tab.id, tab]))
  const rows = items
    .toSorted((a, b) => b.capturedAt - a.capturedAt)
    .filter((item) => {
      const live = visible.get(item.id)
      if (
        live &&
        live.entityId === item.entityId &&
        live.createdAt === item.createdAt &&
        matchesSource(item, workspace)
      ) {
        visible.delete(item.id)
        return false
      }
      return true
    })
  if (rows.length === 0) {
    return null
  }
  return (
    <div className="min-w-0 shrink-0 border-b px-3 py-1">
      <Collapsible key={worktreeId}>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            size="xs"
            variant="ghost-muted-inset"
            className="group w-full justify-start"
          >
            <ChevronRight className="size-3.5 group-data-[state=open]:rotate-90" />
            {t('aibo.past_sessions_315baa', 'Past sessions')} {rows.length}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul
            aria-label={t('aibo.past_sessions_315baa', 'Past sessions')}
            className="scrollbar-sleek max-h-48 divide-y overflow-y-auto"
          >
            {rows.map((item) => (
              <ArchiveEntry
                key={JSON.stringify([tabIdentity(item), item.providerSessionId])}
                item={item}
                onRemove={onRemove}
                worktreeId={worktreeId}
                source={
                  workspace?.projectId === item.projectId
                    ? matchWorkspace(links, item.worktreeId, item.host)
                    : undefined
                }
              />
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

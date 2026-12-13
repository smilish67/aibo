import { ChevronDown, Link2, MessageSquare, Plus, Settings, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAppStore } from '@/store'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { SessionTab } from './area-session-tabs'
import type { SessionAgents } from './session-actions'
import { useTranslate } from '@/i18n/use-translate'

type MenuProps = {
  agents: SessionAgents
  available: SessionTab[]
  onStart: (agent: TuiAgent, surface: 'chat' | 'terminal') => void
  onOpenChange: (open: boolean) => void
  onLink: (id: string) => void
  disabled: boolean
  starting: boolean
}

function openAgentSettings(): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'agents', repoId: null })
  state.openSettingsPage()
}

export function SessionMenus({
  agents,
  available,
  onStart,
  onOpenChange,
  onLink,
  disabled,
  starting
}: MenuProps) {
  const t = useTranslate()
  const spinning = useDeferredPending(starting)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="toolbar" disabled={disabled}>
            {spinning ? <LoadingSpinner className="size-4" /> : <Plus />}{' '}
            {t('aibo.new_session_c881e6', 'New session')} <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {!agents && (
            <DropdownMenuItem disabled>
              {t('aibo.checking_agents_cd0530', 'Checking agents…')}
            </DropdownMenuItem>
          )}
          {agents && !agents.chats.length && !agents.terminals.length && (
            <DropdownMenuItem disabled>
              {t('aibo.no_agents_available_668919', 'No agents available')}
            </DropdownMenuItem>
          )}
          {agents && agents.chats.length > 0 && (
            <>
              <DropdownMenuLabel>{t('aibo.new_chat_89ca7d', 'New chat')}</DropdownMenuLabel>
              {agents.chats.map((agent) => (
                <DropdownMenuItem key={agent} onSelect={() => onStart(agent, 'chat')}>
                  <MessageSquare /> {structuredAgentLabel(agent)}
                </DropdownMenuItem>
              ))}
            </>
          )}
          {agents && agents.terminals.length > 0 && (
            <>
              <DropdownMenuLabel>
                {agents.terminalPending
                  ? t('aibo.connecting_to_terminal_42e598', 'Connecting to terminal…')
                  : t('aibo.agent_terminal_b4d6f7', 'Agent terminal')}
              </DropdownMenuLabel>
              {agents.terminals.map((agent) => (
                <DropdownMenuItem
                  key={agent}
                  disabled={agents.terminalPending}
                  onSelect={() => onStart(agent, 'terminal')}
                >
                  <Terminal /> {structuredAgentLabel(agent)}
                </DropdownMenuItem>
              ))}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openAgentSettings}>
            <Settings />
            {t('aibo.agent_settings_f4e4f8', 'Agent settings')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="toolbar" disabled={disabled}>
            <Link2 /> {t('aibo.link_open_session_6e2735', 'Link open session')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-sm">
          {available.length ? (
            available.map(({ id, tab, title, agent }) => (
              <DropdownMenuItem key={id} onSelect={() => onLink(id)}>
                {tab.contentType === 'terminal' ? <Terminal /> : <MessageSquare />}
                <span className="truncate">{title}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {structuredAgentLabel(agent)}
                </span>
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuItem disabled>
              {t(
                'aibo.no_sessions_available_to_link_ead1de',
                'No sessions available to link in this workspace'
              )}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

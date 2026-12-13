import { useState } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { openAgentSettingsAction } from '@/components/settings/navigation/open-agent-settings'
import { runtimeRpcTargetForAuthorityKey } from '@/runtime/rpc/targets/runtime-client-target'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { startChat } from '../sessions/session-actions'
import type { SetupBrains } from './useSetupBrains'

type Props = {
  id: string
  workspace: string
  brains: SetupBrains
  selected?: TuiAgent
  saved?: TuiAgent
  choose: (id: TuiAgent) => void
  save: (agent?: TuiAgent) => void
}

export function BrainPicker({ id, workspace, brains, selected, saved, choose, save }: Props) {
  const t = useTranslate()
  const loading = brains.state === 'loading'
  const slow = useDeferredPending(loading)
  const [error, setError] = useState(false)
  const [opening, setOpening] = useState(false)
  const [install, setInstall] = useState<TuiAgent>()
  const target = brains.host && runtimeRpcTargetForAuthorityKey(brains.host)
  const terminal = brains.terminals.filter((agent) => !brains.chats.includes(agent))
  const list = brains.installable
  const setup = list.find((agent) => agent === install) ?? list[0]

  async function inspectInstall(agent: TuiAgent) {
    if (opening || !brains.host || !list.includes(agent)) {
      return
    }
    setError(false)
    setOpening(true)
    try {
      await startChat({ worktreeId: workspace, host: brains.host, agent, onOpened: () => {} })
    } catch {
      setError(true)
    }
    setOpening(false)
  }

  return (
    <section className="space-y-2 py-4" aria-busy={loading}>
      <div className="flex flex-wrap gap-1 items-center">
        <Label className="mr-auto" htmlFor={id}>
          {t('aibo.setup_brain', 'Brain for new colleagues')}
        </Label>
        {target && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => openAgentSettingsAction(target).onClick()}
          >
            {t('aibo.setup_manage', 'Agent settings')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={(loading && !slow) || brains.refreshing || !brains.host}
          onClick={() => {
            setError(false)
            void brains.refresh().catch(() => setError(true))
          }}
        >
          <RefreshCw />
          {t('aibo.setup_detect', 'Scan again')}
        </Button>
      </div>
      {brains.state === 'ready' ? (
        <>
          {brains.chats.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={selected ?? ''}
                onValueChange={(value) => {
                  const found = brains.chats.find((agent) => agent === value)
                  if (found) {
                    choose(found)
                  }
                }}
              >
                <SelectTrigger className="min-w-0 flex-1 max-w-sm" id={id}>
                  <SelectValue placeholder={t('aibo.setup_choose', 'Choose a chat agent')} />
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {brains.chats.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {structuredAgentLabel(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!selected || selected === saved}
                onClick={() => save(selected)}
              >
                {selected && saved === selected
                  ? t('aibo.setup_in_use', 'Area default')
                  : t('aibo.setup_persist', 'Set as area default')}
              </Button>
            </div>
          ) : (
            <p className="text-sm">
              {t(
                'aibo.setup_no_chat',
                'No chat agents are available here. You can connect Amadeus separately.'
              )}
            </p>
          )}
          {saved && (
            <div className="flex gap-2 flex-wrap items-center text-xs text-muted-foreground">
              <span>
                {brains.chats.includes(saved)
                  ? t('aibo.setup_saved', 'New colleagues start with {{agent}}.', {
                      agent: structuredAgentLabel(saved)
                    })
                  : t(
                      'aibo.setup_missing',
                      '{{agent}} is unavailable. Choose another agent or check the installation.',
                      { agent: structuredAgentLabel(saved) }
                    )}
              </span>
              <Button size="toolbar" variant="ghost" type="button" onClick={() => save()}>
                {t('aibo.setup_reset', 'Clear default')}
              </Button>
            </div>
          )}
          {terminal.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('aibo.setup_terminal', 'Terminal only · {{names}}', {
                names: terminal.map(structuredAgentLabel).join(', ')
              })}
            </p>
          )}
          {brains.disabled.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('aibo.setup_disabled', 'Disabled · {{names}}', {
                names: brains.disabled.map(structuredAgentLabel).join(', ')
              })}
            </p>
          )}
          {setup && (
            <details className="group/install" open={!brains.chats.length}>
              <summary className="flex items-center gap-1 cursor-pointer py-1 text-xs font-medium">
                <ChevronRight className="size-3.5 group-open/install:rotate-90" />
                {t('aibo.setup_install', 'Set up another chat agent')}
              </summary>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <Select
                  value={setup}
                  onValueChange={(val) => setInstall(list.find((a) => a === val))}
                >
                  <SelectTrigger
                    className="w-auto max-w-full"
                    size="sm"
                    aria-label={t('aibo.setup_install_agent', 'Agent to set up')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    {list.map((agent) => (
                      <SelectItem key={agent} value={agent}>
                        {structuredAgentLabel(agent)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={opening}
                  onClick={() => void inspectInstall(setup)}
                >
                  {t('aibo.setup_open_install', 'Open setup chat')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground pt-2">
                {t(
                  'aibo.setup_install_hint',
                  'Follow the instructions in the new chat, then return and scan again.'
                )}
              </p>
            </details>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground min-h-5" role="status">
          {loading
            ? slow && t('aibo.setup_loading', 'Looking for agents…')
            : brains.state === 'offline'
              ? t('aibo.setup_offline', 'The workspace host is offline. Reconnect and scan again.')
              : t(
                  'aibo.setup_failed',
                  'Could not check the agents. Check the host and scan again.'
                )}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('aibo.setup_access_error', 'Check agent settings and try again.')}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'aibo.setup_brain_hint',
          'Agent discovery does not confirm sign-in. Changing the default leaves existing colleagues and Amadeus untouched.'
        )}
      </p>
      {window.api.platform.get().platform === 'win32' && (
        <p className="text-xs text-muted-foreground">
          {t('aibo.setup_distro_warning', 'Scanning again may start WSL for a Linux workspace.')}
        </p>
      )}
    </section>
  )
}

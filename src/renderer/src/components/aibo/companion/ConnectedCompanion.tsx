import { lazy, Suspense, useState } from 'react'
import type { Area } from '../area-store'
import {
  AppWindow,
  Expand,
  Ellipsis,
  MessageCircle,
  PanelLeft,
  Phone,
  PhoneOff,
  Square,
  Volume2,
  VolumeX,
  X,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  companionTabs,
  type CompanionBridge,
  type CompanionState,
  type CompanionTab
} from '../../../../../shared/aibo/companion'
import { CompanionViewport } from './CompanionViewport'
import type { useCompanion } from './useCompanion'
import { useTranslate } from '@/i18n/use-translate'

const PerformerTools = lazy(() => import('./PerformerTools'))

type Session = ReturnType<typeof useCompanion>

function Tool({
  label,
  icon: Icon,
  onClick,
  disabled
}: {
  label: string
  icon: LucideIcon
  onClick: () => void
  disabled: boolean
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost-inset"
          size="icon-toolbar"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function ConnectedCompanion({
  bridge,
  state,
  session,
  area,
  openStudio
}: {
  bridge: CompanionBridge
  state: CompanionState
  session: Session
  area?: Area
  openStudio?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const tabs: Record<CompanionTab, string> = {
    chat: t('aibo.nav_chat', 'Chat'),
    together: t('aibo.nav_view_together', 'View together'),
    work: t('aibo.nav_work', 'Work'),
    agenda: t('aibo.nav_schedule', 'Schedule'),
    library: t('aibo.nav_library', 'Library'),
    memory: t('aibo.nav_memory', 'Memory'),
    settings: t('aibo.nav_settings', 'Settings')
  }

  const [confirmClose, setConfirmClose] = useState(false)
  const { run, review, busy } = session
  const { face } = state
  const attached = state.placement === 'attached'
  const disconnect = () => void run({ kind: 'disconnect' })
  return (
    <div
      className={
        area
          ? 'grid gap-5 items-start @2xl/cast:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]'
          : undefined
      }
    >
      <div className="space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-0.5">
          {openStudio && (
            <Tool
              label={t('aibo.performer_expand', 'View in Character studio')}
              disabled={busy}
              icon={Expand}
              onClick={openStudio}
            />
          )}
          <Tool
            label={
              face.tab
                ? t('aibo.collapse_panel_928189', 'Collapse panel')
                : t('aibo.open_chat_764376', 'Open chat')
            }
            icon={face.tab ? X : MessageCircle}
            disabled={busy}
            onClick={() => void run({ kind: face.tab ? 'collapse' : 'compose' })}
          />
          <Tool
            label={
              face.calling
                ? t('aibo.end_call_62ab7d', 'End call')
                : t('aibo.voice_call_69d697', 'Voice call')
            }
            icon={face.calling ? PhoneOff : Phone}
            disabled={busy}
            onClick={() => void run({ kind: 'voice' })}
          />
          <Tool
            label={face.sound ? t('aibo.mute_daaba6', 'Mute') : t('aibo.unmute_6fa0f3', 'Unmute')}
            icon={face.sound ? Volume2 : VolumeX}
            disabled={busy}
            onClick={() => void run({ kind: 'sound' })}
          />
          {face.activity !== 'idle' && face.activity !== 'ready' && (
            <Tool
              label={t('aibo.stop_response_d590a4', 'Stop response')}
              icon={Square}
              disabled={busy}
              onClick={() => void run({ kind: 'stop' })}
            />
          )}
          <Tool
            label={
              attached
                ? t('aibo.open_in_separate_window_978953', 'Open in separate window')
                : area
                  ? t('aibo.performer_attach', 'Bring into this tab')
                  : t('aibo.dock_in_sidebar_874c08', 'Dock in sidebar')
            }
            icon={attached ? AppWindow : PanelLeft}
            disabled={busy}
            onClick={() =>
              void run({ kind: 'place', placement: attached ? 'floating' : 'attached' })
            }
          />
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost-inset"
                    size="icon-toolbar"
                    aria-label={t('aibo.amadeus_menu_60410b', 'Amadeus menu')}
                    disabled={busy}
                  >
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {t('aibo.amadeus_menu_60410b', 'Amadeus menu')}
              </TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" side="right">
              {companionTabs.map((tab) => (
                <DropdownMenuItem key={tab} onSelect={() => void run({ kind: 'tab', tab })}>
                  {tabs[tab]}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void run({ kind: 'files' })}>
                {t('aibo.attach_files_ced26d', 'Attach files')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!face.hasReply} onSelect={() => void review()}>
                {t('aibo.review_html_from_the_last_b14900', 'Review HTML from the last reply')}
              </DropdownMenuItem>
              {state.keep && (
                <DropdownMenuItem onSelect={() => void run({ kind: 'forget' })}>
                  {t('aibo.forget_saved_approval_188065', 'Forget saved approval')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <CompanionViewport bridge={bridge} studio={!!area} attached={attached && !confirmClose} />
        {!attached && (
          <Button
            size="xs"
            variant="outline"
            className="w-full"
            onClick={() => void run({ kind: 'restore' })}
          >
            {t('aibo.show_separate_window_4bbb03', 'Show separate window')}
          </Button>
        )}
        {face.kind === 'unavailable' && (
          <p role="alert" className="text-xs text-destructive">
            {t('aibo.couldnt_load_the_avatar_6b3bc7', 'Couldn’t load the avatar.')}
          </p>
        )}
        <div className="flex items-center justify-between gap-1">
          <span className="truncate text-2xs text-muted-foreground">
            {state.shared
              ? t('aibo.using_an_existing_server_7b1837', 'Using an existing server')
              : t('aibo.running_in_aibo_efd2e0', 'Running in Aibo')}
          </span>
          <Button
            size="xs"
            variant="ghost-inset"
            onClick={() => (face.calling || face.hasDraft ? setConfirmClose(true) : disconnect())}
          >
            {t('aibo.disconnect_eb5883', 'Disconnect')}
          </Button>
        </div>
      </div>
      {area && (
        <Suspense fallback={null}>
          <PerformerTools
            key={area.id}
            area={area}
            session={session}
            bridge={bridge}
            state={state}
          />
        </Suspense>
      )}
      <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
        <DialogContent size="confirm" initialFocus="cancel">
          <DialogHeader>
            <DialogTitle>{t('aibo.disconnect_amadeus_f4fea4', 'Disconnect Amadeus?')}</DialogTitle>
            <DialogDescription>
              {face.calling && t('aibo.this_will_end_your_call_eb9993', 'This will end your call.')}
              {face.calling && face.hasDraft && ' '}
              {face.hasDraft &&
                t('aibo.you_may_lose_unsent_messages_5c7b8e', 'You may lose unsent messages.')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel variant="ghost">{t('aibo.cancel_19b2d1', 'Cancel')}</DialogCancel>
            <Button size="sm" onClick={disconnect}>
              {t('aibo.disconnect_eb5883', 'Disconnect')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

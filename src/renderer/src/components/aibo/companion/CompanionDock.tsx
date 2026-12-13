import { useId } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { useTranslate } from '@/i18n/use-translate'
import type { CompanionActivity, CompanionBridge } from '../../../../../shared/aibo/companion'
import type { Area } from '../area-store'
import { useCatalog } from '../area-catalog'
import { areaRoute, openArea } from '../area-navigation'
import { useCompanionSlots, amadeusFocus } from './CompanionSlots'
import { CompanionApproval } from './CompanionApproval'
import { ConnectedCompanion } from './ConnectedCompanion'
import { useCompanion } from './useCompanion'

function DesktopDock({
  bridge,
  area
}: {
  bridge: CompanionBridge
  area?: Area
}): React.JSX.Element | null {
  const t = useTranslate()
  const activities: Record<CompanionActivity, string> = {
    idle: t('aibo.nav_connected', 'Connected'),
    ready: t('aibo.nav_ready', 'Ready'),
    listening: t('aibo.nav_listening', 'Listening'),
    thinking: t('aibo.nav_thinking', 'Thinking'),
    speaking: t('aibo.nav_speaking', 'Speaking'),
    buffering: t('aibo.nav_preparing_audio', 'Preparing audio'),
    transcribing: t('aibo.nav_transcribing', 'Transcribing')
  }

  const session = useCompanion(bridge)
  const { currentTab } = useCatalog()
  const editing =
    currentTab?.contentType === 'aibo' && areaRoute(currentTab.entityId)?.kind === 'characters'
  const sidebar = useCompanionSlots((s) => s.sidebar)
  const studio = useCompanionSlots((s) => s.studio)
  const stage = area && studio?.areaId === area.id ? area : undefined
  const target = stage && studio ? studio.node : sidebar
  const { state, run, busy, draft, clearDraft, retry, retryDraft } = session
  const id = useId()
  const connected = state?.phase === 'connected'
  const showPending = useDeferredPending(
    state?.phase === 'inspecting' || state?.phase === 'loading' || state?.phase === 'closing'
  )
  const error = session.error || state?.error
  const expanded = state?.panel ?? !!session.error
  function toggle(): void {
    if (expanded && !connected) {
      clearDraft()
    }
    void run({ kind: expanded ? 'dismiss' : 'restore' })
  }
  if (!target) {
    return null
  }
  return createPortal(
    <div className="min-w-0">
      {stage ? (
        <div className="flex items-center gap-2 mb-3">
          <h3 className="text-base font-semibold">
            {t('aibo.performer_installed', 'Installed Amadeus')}
          </h3>
          {connected && (
            <span role="status" className="text-xs text-muted-foreground">
              {state.face.calling
                ? t('aibo.in_a_call_4277c7', 'In a call')
                : activities[state.face.activity]}
            </span>
          )}
        </div>
      ) : (
        <Button
          variant="ghost-muted"
          size="toolbar"
          className="w-full justify-start"
          aria-controls={expanded ? id : undefined}
          aria-expanded={expanded}
          onClick={toggle}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          <span className="truncate">{t('aibo.amadeus_faf3c1', 'Amadeus')}</span>
          {connected && (
            <span className="ml-auto truncate text-2xs" role="status">
              {state.face.calling
                ? t('aibo.in_a_call_4277c7', 'In a call')
                : activities[state.face.activity]}
            </span>
          )}
        </Button>
      )}
      {(expanded || stage) && (
        <div
          id={id}
          className={
            stage
              ? 'text-sm space-y-3'
              : 'scrollbar-sleek max-h-[50vh] space-y-1.5 overflow-y-auto px-1.5 py-1 text-xs'
          }
        >
          {draft && (
            <div className="space-y-1">
              <p className="line-clamp-2 break-all">{draft}</p>
              <div className="flex flex-wrap items-center justify-between">
                {retry ? (
                  <Button size="xs" variant="outline" onClick={retryDraft}>
                    {t('aibo.retry_adding_draft_6db66a', 'Retry adding draft')}
                  </Button>
                ) : (
                  <span className="text-2xs text-muted-foreground">
                    {t(
                      'aibo.this_will_be_added_to_1f2ba6',
                      'This will be added to your draft when you connect.'
                    )}
                  </span>
                )}
                <Button variant="ghost-inset" size="xs" onClick={clearDraft}>
                  {t('aibo.cancel_draft_74e8f9', 'Cancel draft')}
                </Button>
              </div>
            </div>
          )}
          {error && (
            <p className="break-keep text-destructive" role="alert">
              {error}
            </p>
          )}
          {stage && !connected && (
            <p className="max-w-xl text-sm text-muted-foreground">
              {t(
                'aibo.performer_intro',
                'Use the Live2D or VRM model, voice and conversation from your local Amadeus. The same session follows you between this tab and the sidebar.'
              )}
            </p>
          )}
          {state && (state.phase === 'off' || state.phase === 'error') && (
            <>
              {state.phase === 'off' && (
                <p className="break-keep text-muted-foreground">
                  {t(
                    'aibo.aibo_uses_amadeus_installed_on_c1013b',
                    'Aibo uses Amadeus installed on this PC. Checking the installation may start WSL.'
                  )}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run({ kind: 'open' })}
                >
                  {state.approved
                    ? t('aibo.connect_52b7ec', 'Connect')
                    : state.phase === 'error'
                      ? t('aibo.check_again_c8fa04', 'Check again')
                      : t('aibo.check_installation_da3f36', 'Check installation')}
                </Button>
                {state.approved && (
                  <Button
                    size="xs"
                    variant="ghost-inset"
                    onClick={() => void run({ kind: 'forget' })}
                  >
                    {t('aibo.forget_approval_2580a7', 'Forget approval')}
                  </Button>
                )}
              </div>
            </>
          )}
          {stage && !stage.people.length && state?.phase === 'off' && (
            <p className="text-xs max-w-xl text-muted-foreground pt-4 border-t">
              {t(
                'aibo.performer_own',
                'Choose New character to work with an area colleague using your own VRM model or image and a voice on this device.'
              )}
            </p>
          )}
          {state?.phase === 'confirm' && state.token && (
            <CompanionApproval token={state.token} session={session} />
          )}
          {(state?.phase === 'inspecting' ||
            state?.phase === 'loading' ||
            state?.phase === 'closing') && (
            <div className="flex items-center justify-between gap-1">
              <span role="status" className={showPending ? undefined : 'invisible'}>
                {state.phase === 'inspecting'
                  ? t('aibo.checking_installation_760d69', 'Checking installation…')
                  : state.phase === 'loading'
                    ? t('aibo.connecting_6999d4', 'Connecting…')
                    : t('aibo.disconnecting_359273', 'Disconnecting…')}
              </span>
              {state.phase !== 'closing' && (
                <Button size="xs" variant="ghost-inset" onClick={toggle}>
                  {t('aibo.cancel_19b2d1', 'Cancel')}
                </Button>
              )}
            </div>
          )}
          {connected &&
            (expanded ? (
              <ConnectedCompanion
                bridge={bridge}
                area={stage}
                state={state}
                session={session}
                openStudio={
                  !editing && !studio && area
                    ? () => openArea(area.id, 'characters', amadeusFocus)
                    : undefined
                }
              />
            ) : (
              <Button size="sm" disabled={busy} onClick={toggle}>
                {t('aibo.performer_restore', 'Show Amadeus')}
              </Button>
            ))}
        </div>
      )}
    </div>,
    target
  )
}

export function CompanionHost({ area }: { area?: Area }): React.JSX.Element | null {
  return typeof window !== 'undefined' && window.aiboWorkspace ? (
    <DesktopDock bridge={window.aiboWorkspace} area={area} />
  ) : null
}

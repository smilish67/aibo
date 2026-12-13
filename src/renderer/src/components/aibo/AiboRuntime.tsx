import { watchEvidence } from './records/impact-queue'
import { useEffect, useState } from 'react'
import { registerWindowCloseGuard } from '@/app-shell/shutdown/window-close-request-coordinator'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CompanionHost } from './companion/CompanionDock'
import { GuideHost } from './guide/GuideHost'
import { AreaDialogs } from './AreaDialogs'
import {
  checkAreaWrites,
  discardUnsaved,
  loadAreas,
  flushAreas,
  runRules,
  downloadUnsaved,
  useAreas
} from './area-store'
import { useCatalog } from './area-catalog'
import { useNavigation, handoff, openArea, workspaceArea } from './area-navigation'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

export default function AiboRuntime(): React.JSX.Element | null {
  const t = useTranslate()
  useEffect(watchEvidence, [])
  const error = useAreas((s) => s.error)
  const ready = useAreas((s) => s.ready)
  const conflict = useAreas((s) => s.conflict)
  const [discarding, setDiscarding] = useState(false)
  const { workspace, currentTab } = useCatalog()
  const areas = useAreas((s) => s.areas)
  const scheduled = areas.some(
    (area) => !area.archived && area.records.rules.some((rule) => rule.enabled)
  )
  const selected = useNavigation((s) => (workspace ? s.selected[workspace.key] : undefined))
  const active = workspaceArea(
    areas,
    workspace,
    currentTab?.contentType === 'aibo' ? currentTab.entityId : undefined,
    selected
  )
  useEffect(() => {
    void loadAreas()
    return registerWindowCloseGuard(checkAreaWrites)
  }, [])
  useEffect(() => {
    if (!ready || !scheduled || error) {
      return
    }
    runRules()
    return installWindowVisibilityInterval({ run: runRules, intervalMs: 60_000 })
  }, [ready, scheduled, error])
  useEffect(() => {
    const receive = (event: Event): void => {
      if (
        !(event instanceof CustomEvent) ||
        typeof event.detail !== 'string' ||
        !event.detail.trim()
      ) {
        return
      }
      if (!active) {
        toast.error(
          translate(
            'aibo.open_the_area_where_you_96c49a',
            'Open the area where you want to receive the app first.'
          )
        )
        return
      }
      handoff(active.id, 'generated', event.detail)
      openArea(active.id, 'studio')
    }
    window.addEventListener('aibo-companion-html', receive)
    return () => window.removeEventListener('aibo-companion-html', receive)
  }, [active])
  return (
    <>
      {error && (
        <aside
          role="alert"
          className="fixed bottom-8 right-4 z-50 bg-popover text-popover-foreground p-4 rounded-xl border shadow-floating max-w-sm space-y-2 text-sm"
        >
          <strong>
            {ready
              ? t('aibo.couldnt_save_changes_5189af', 'Couldn’t save changes.')
              : t('aibo.couldnt_open_the_area_3e401c', 'Couldn’t open the area.')}
          </strong>
          <p className="text-muted-foreground text-xs break-words max-h-24 overflow-y-auto scrollbar-sleek">
            {error}
          </p>
          <div className="flex items-center flex-wrap gap-2">
            {ready && (
              <Button size="sm" variant="outline" onClick={downloadUnsaved}>
                {t('aibo.save_a_copy_4e6a02', 'Save a copy')}
              </Button>
            )}
            {!conflict && (
              <Button size="sm" onClick={() => void (ready ? flushAreas() : loadAreas())}>
                {t('aibo.try_again_0c767c', 'Try again')}
              </Button>
            )}
            {ready && (
              <Button size="sm" variant="ghost" onClick={() => setDiscarding(!discarding)}>
                {discarding
                  ? t('aibo.cancel_19b2d1', 'Cancel')
                  : t('aibo.load_latest_a68b9e', 'Load latest')}
              </Button>
            )}
            {discarding && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  setDiscarding(false)
                  void discardUnsaved()
                }}
              >
                {t(
                  'aibo.discard_unsaved_changes_and_reload_30c6b6',
                  'Discard unsaved changes and reload'
                )}
              </Button>
            )}
          </div>
        </aside>
      )}
      <CompanionHost area={active} />
      <GuideHost />
      {ready && <AreaDialogs />}
    </>
  )
}

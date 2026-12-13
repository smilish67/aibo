// @protected-copy scope=file
import { useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { BrainRequest, BrainResult } from '../../../../../shared/aibo/brain-actions'

type Props = { profileId: string }
type Entry = NonNullable<BrainResult['entries']>[number]
type Status = BrainResult['status'] | 'list-unavailable'
const success = { list: 'ok', register: 'registered', revoke: 'revoked' } as const

export function BrainSettings({ profileId }: Props) {
  const active = useAppStore((s) => !s.orcaProfileSwitching && s.activeOrcaProfileId === profileId)
  if (!active || !window.aiboWorkspace?.brains) {
    return null
  }
  return <Registrations key={profileId} profileId={profileId} />
}

function Registrations({ profileId }: Props) {
  const t = useTranslate()
  const refreshHint = useId()
  const blockedHint = useId()
  const busy = useRef(false)
  const [entries, setEntries] = useState<BrainResult['entries']>()
  const [status, setStatus] = useState<Status>()
  const [pending, setPending] = useState<BrainRequest['action']>()
  const showPending = useDeferredPending(!!pending)

  function current() {
    const state = useAppStore.getState()
    return !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
  }

  async function run(request: BrainRequest) {
    const bridge = window.aiboWorkspace
    if (busy.current || !current() || !bridge?.brains) {
      return
    }
    if (request.action !== 'list' && !entries) {
      return
    }
    busy.current = true
    setPending(request.action)
    setStatus(undefined)
    if (request.action === 'list') {
      setEntries(undefined)
    }
    // Invoke while the native click is still active. The response never contains a path.
    const result: BrainResult = await bridge
      .brains(request)
      .catch(() => ({ status: 'unavailable' as const }))
    busy.current = false
    setPending(undefined)
    if (!current()) {
      return
    }
    const { status: resultStatus, entries: list } = result
    if (resultStatus === success[request.action] && Array.isArray(list)) {
      setEntries(list)
      setStatus(resultStatus)
      return
    }
    if (
      request.action !== 'list' &&
      (resultStatus === 'cancelled' ||
        resultStatus === 'invalid-proposal' ||
        resultStatus === 'invalid-binary' ||
        resultStatus === 'probe-failed')
    ) {
      setStatus(resultStatus)
      return
    }
    setEntries(undefined)
    const failure = request.action === 'list' ? 'list-unavailable' : 'unavailable'
    setStatus(resultStatus === 'background' || resultStatus === 'busy' ? resultStatus : failure)
  }

  const refresh = () => void run({ profileId, action: 'list' })
  const listBlocked = !entries && !pending && !!status
  const feedback = status === 'registered' || status === 'revoked' || status === 'cancelled'
  const messages = {
    registered: t('aibo.setup_external_registered', 'External brain registered.'),
    revoked: t('aibo.setup_external_revoked', 'Registration removed.'),
    cancelled: t('aibo.setup_external_cancelled', 'Cancelled.'),
    ok: '',
    'invalid-proposal': t(
      'aibo.setup_external_proposal',
      'Check the .aibo-brain.json format and proposal ID, then choose the file again.'
    ),
    'invalid-binary': t(
      'aibo.setup_external_binary',
      'Choose a local executable with permission to run. On Windows, select an .exe file.'
    ),
    'probe-failed': t(
      'aibo.setup_external_probe',
      'ACP initialization failed. Check that the program supports ACP over stdio without arguments.'
    ),
    busy: t(
      'aibo.setup_external_busy',
      'Another request is in progress. Wait for it to finish and refresh the list.'
    ),
    background: t(
      'aibo.setup_external_background',
      'Aibo blocks access to the external brain list and program launches in the background. Open the desktop app normally and select “Refresh list” while the window is visible.'
    ),
    'list-unavailable': t(
      'aibo.setup_external_list_error',
      'Couldn’t read this profile’s external brain list. Wait for the profile to open, unlock the system keychain if needed, then select “Refresh list”.'
    ),
    unavailable: t(
      'aibo.setup_external_unavailable',
      'Couldn’t confirm the registration change. Refresh the list in the same profile before trying again.'
    )
  } satisfies Record<Status, string>
  const progress = {
    list: t('aibo.setup_external_reading', 'Reading registrations…'),
    register: t('aibo.setup_external_registering', 'Registration in progress…'),
    revoke: t('aibo.setup_external_removing', 'Removal in progress…')
  }

  return (
    <SecuritySurface>
      <section className="border-t py-2">
        <Collapsible onOpenChange={(open) => open && refresh()}>
          <h2>
            <CollapsibleTrigger type="button" variant="row">
              <span className="flex items-center gap-2">
                <ChevronRight aria-hidden className="size-4 group-data-[state=open]:rotate-90" />
                {t('aibo.setup_external_brains', 'External brains on this computer')}
              </span>
            </CollapsibleTrigger>
          </h2>
          <CollapsibleContent>
            <div className="space-y-3 pb-2 text-sm leading-relaxed wrap-anywhere">
              <p>
                {t(
                  'aibo.setup_external_scope',
                  'Register or revoke a program here. Viewing the list runs no programs. In Character studio, choose a colleague and use Ask with an external brain for a separate text request.'
                )}
              </p>
              <p>
                {t(
                  'aibo.setup_external_steps',
                  'Choose a .aibo-brain.json proposal and then select the executable separately. After your approval, Aibo starts it without arguments and requests only an ACP initialization over stdio.'
                )}
              </p>
              <DialogWarning>
                {t(
                  'aibo.setup_external_trust',
                  'The program runs with your operating system account permissions. Select only an executable you trust.'
                )}
              </DialogWarning>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!!pending || !entries}
                  aria-describedby={listBlocked ? blockedHint : undefined}
                  onClick={() => void run({ profileId, action: 'register' })}
                >
                  {t('aibo.setup_external_register', 'Register external brain')}
                </Button>
                <Button
                  type="button"
                  variant="ghost-inset"
                  size="sm"
                  disabled={!!pending}
                  aria-describedby={refreshHint}
                  onClick={refresh}
                >
                  {t('aibo.setup_external_refresh', 'Refresh list')}
                </Button>
              </div>
              <p id={refreshHint} className="text-xs text-muted-foreground">
                {t(
                  'aibo.setup_external_refresh_hint',
                  '“Refresh list” checks only the external brains registered in this profile on this computer.'
                )}
              </p>
              <p role="status" className="text-xs empty:sr-only">
                {pending && showPending && progress[pending]}
                {feedback && messages[status]}
              </p>
              {status && status !== 'ok' && !feedback && (
                <DialogError>{messages[status]}</DialogError>
              )}
              {listBlocked && (
                <p id={blockedHint} className="text-xs text-muted-foreground">
                  {t(
                    'aibo.setup_external_list_blocked',
                    'List unavailable. Registration is disabled until the list loads.'
                  )}
                </p>
              )}
              {entries && entries.length > 0 ? (
                <ul
                  aria-busy={!!pending}
                  className="scrollbar-sleek max-h-64 divide-y overflow-y-auto"
                >
                  {entries.map((entry) => (
                    <Registration
                      key={entry.registrationId}
                      entry={entry}
                      disabled={!!pending}
                      revoke={() =>
                        void run({
                          profileId,
                          action: 'revoke',
                          registrationId: entry.registrationId
                        })
                      }
                    />
                  ))}
                </ul>
              ) : entries && !pending ? (
                <p className="text-xs text-muted-foreground">
                  {t('aibo.setup_external_empty', 'No external brains registered in this profile.')}
                </p>
              ) : null}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </SecuritySurface>
  )
}

function Registration({
  entry,
  disabled,
  revoke
}: {
  entry: Entry
  disabled: boolean
  revoke: () => void
}) {
  const t = useTranslate()
  const details = useId()
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <div className="min-w-0 flex-1 space-y-1" id={details}>
        <div className="flex items-start gap-2">
          <Badge variant="outline">{t('aibo.setup_external_badge', 'External')}</Badge>
          <bdi className="min-w-0 font-medium">{entry.name}</bdi>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('aibo.setup_external_id', 'Proposal ID')} · <bdi>{entry.id}</bdi>
        </p>
        <p className="text-xs text-muted-foreground">
          {t('aibo.setup_external_registration', 'Registration ID')} ·{' '}
          <bdi>{entry.registrationId}</bdi>
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost-inset"
        disabled={disabled}
        aria-describedby={details}
        onClick={revoke}
      >
        {t('aibo.setup_external_remove', 'Remove registration')}
      </Button>
    </li>
  )
}

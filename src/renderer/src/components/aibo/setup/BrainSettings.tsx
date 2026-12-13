// @protected-copy scope=file
import { useId } from 'react'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { BrainEntry as Entry } from '../../../../../shared/aibo/brain-actions'
import { useBrainRegistration, type Status } from './use-brain-registration'
import { BrainProposals } from './BrainProposals'
import { BrainInstaller } from './BrainInstaller'

type Props = { profileId: string }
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
  const { entries, status, pending, showPending, proposals, stale, run, refresh } =
    useBrainRegistration(profileId)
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
    'stale-proposal': t(
      'aibo.proposal_changed',
      'This proposal changed or is no longer available. No new approval was saved. Refresh the list to review again.'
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
    inspect: t('aibo.setup_external_inspecting', 'Showing the path and SHA-256 saved at approval…'),
    discover: t('aibo.setup_external_reading', 'Reading registrations…'),
    review: t('aibo.setup_external_registering', 'Registration in progress…'),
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
                  'Need a proposal? Copy the instructions below to your installation agent, then refresh the list. Review a proposal or choose a .aibo-brain.json file with Register external brain. Select the executable separately. Once approved it starts without arguments for an ACP compatibility check.'
                )}
              </p>
              <BrainInstaller />
              <DialogWarning>
                {t(
                  'aibo.setup_external_trust',
                  'The program runs with your operating system account permissions. Select only an executable you trust.'
                )}
              </DialogWarning>
              {entries && stale && (
                <DialogError>
                  <bdi>{stale}</bdi> · {messages['stale-proposal']}
                </DialogError>
              )}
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
                  variant={stale ? 'outline' : 'ghost-inset'}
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
                  'Refresh list checks registrations in this profile and proposals in your home folder on this computer.'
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
              {entries && entries.length > 0 && (
                <h3 className="border-t pt-2 font-medium">
                  {t('aibo.setup_approved_title', 'Approved in this profile')}
                </h3>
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
                      inspect={() =>
                        void run({
                          profileId,
                          action: 'inspect',
                          registrationId: entry.registrationId
                        })
                      }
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
              {entries && (
                <BrainProposals
                  proposals={proposals}
                  busy={!!pending || !!stale}
                  registered={entries}
                  onReview={(digest) => void run({ profileId, action: 'review', digest })}
                />
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </SecuritySurface>
  )
}

function Registration({
  entry,
  inspect,
  disabled,
  revoke
}: {
  entry: Entry
  inspect: () => void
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
        variant="outline"
        disabled={disabled}
        aria-describedby={details}
        onClick={inspect}
      >
        {t('aibo.setup_inspect', 'View approved file')}
      </Button>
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

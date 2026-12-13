// @protected-copy scope=file
import { useTranslate } from '@/i18n/use-translate'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { Button } from '@/components/ui/button'
import type { Interrupted } from './external-progress'
import type { AskOutcome } from './external-request'

export type Status = AskOutcome | 'linked' | 'removed' | 'missing'

export function InterruptedRequest({
  item,
  onCheckDrafts,
  onClose
}: {
  item: Interrupted
  onCheckDrafts: () => void
  onClose: (edit: boolean) => void
}) {
  const t = useTranslate()
  const editing = item.editing !== undefined
  return (
    <div className="space-y-2">
      <ExternalFeedback status={item.status} onCheckDrafts={onCheckDrafts} />
      <p className="text-xs text-muted-foreground">
        <bdi>{item.program}</bdi> ·{' '}
        {t(
          'aibo.external_temporary',
          'Your text stays here until you close the window. Editing does not send it.'
        )}
      </p>
      {!editing && (
        <p
          className="scrollbar-sleek max-h-36 overflow-auto whitespace-pre-wrap select-text"
          dir="auto"
        >
          {item.input}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!editing && (
          <Button size="sm" type="button" variant="outline" onClick={() => onClose(true)}>
            {t('aibo.external_restore_text', 'Edit request again')}
          </Button>
        )}
        <Button size="sm" type="button" variant="ghost-inset" onClick={() => onClose(false)}>
          {t('aibo.external_clear_text', 'Clear request text')}
        </Button>
      </div>
    </div>
  )
}

export function ExternalFeedback({
  status,
  onCheckDrafts
}: {
  status: Status
  onCheckDrafts?: () => void
}) {
  const t = useTranslate()
  const messages = {
    linked: t('aibo.external_linked', 'Connection saved. Nothing sent.'),
    removed: t('aibo.external_removed', 'Disconnected. Your drafts remain in Arcadia.'),
    missing: t(
      'aibo.external_link_failed',
      'Could not confirm this connection. Check the area and refresh.'
    ),
    background: t(
      'aibo.external_hidden',
      'Open Aibo normally and refresh the list while the window is visible.'
    ),
    unavailable: t(
      'aibo.external_unavailable',
      'Check the profile and program approval, then refresh the list.'
    ),
    uncertain: t(
      'aibo.external_uncertain',
      'The program may have received this request. Check before sending again.'
    ),
    unsaved: t(
      'aibo.external_unsaved',
      'Reply received. Check Arcadia and the area save status before retrying.'
    ),
    saved: t(
      'aibo.external_saved',
      'Reply saved as a private source. Review the draft in Arcadia.'
    ),
    failed: t('aibo.external_failed', 'Not sent. Check the program and its registration.'),
    busy: t('aibo.external_busy', 'A request is already running. Wait for it to finish.'),
    cancelled: t('aibo.setup_external_cancelled', 'Cancelled.')
  } satisfies Record<Status, string>
  if (onCheckDrafts && (status === 'uncertain' || status === 'unsaved')) {
    return (
      <DialogWarning role="alert">
        {messages[status]}{' '}
        {t(
          'aibo.external_check_first',
          'Check the external brain’s history and your Arcadia drafts. Sending again may duplicate the request.'
        )}{' '}
        <Button type="button" variant="link-underlined" size="inline" onClick={onCheckDrafts}>
          {t('aibo.external_check_drafts', 'Check drafts in Arcadia')}
        </Button>
      </DialogWarning>
    )
  }
  const error = status && !['linked', 'removed', 'saved', 'cancelled'].includes(status)
  return error ? (
    <DialogError>{messages[status]}</DialogError>
  ) : (
    <p role="status">{messages[status]}</p>
  )
}

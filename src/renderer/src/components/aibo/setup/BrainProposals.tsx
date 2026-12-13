// @protected-copy scope=file
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { BrainEntry, BrainProposals as Offers } from '../../../../../shared/aibo/brain-actions'

const proposalPattern = '.aibo/brain-proposals/*.aibo-brain.json'

type Props = {
  proposals?: Offers
  busy: boolean
  registered: readonly BrainEntry[]
  onReview: (digest: string) => void
}

export function BrainProposals({ proposals, busy, registered, onReview }: Props) {
  const t = useTranslate()
  const id = useId()
  const registeredIds = new Set(registered.map((entry) => entry.id))
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2 border-t pt-2 wrap-anywhere">
      <h3 id={id} className="font-medium">
        {t('aibo.setup_proposals_title', 'Proposals on this computer')}
      </h3>
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.setup_proposals_source',
          'Aibo reads files in this folder under your home directory. Listing them runs no programs.'
        )}
        <code dir="ltr" className="block font-mono select-text">
          {proposalPattern}
        </code>
      </p>
      {!proposals && (
        <DialogError>
          {t(
            'aibo.setup_proposals_error',
            'Couldn’t read proposals. Select “Refresh list” to retry.'
          )}
        </DialogError>
      )}
      {proposals && (
        <>
          <div role="status" className="space-y-1 text-xs text-muted-foreground empty:sr-only">
            {!proposals.items.length && !proposals.truncated && (
              <p>{t('aibo.setup_proposals_empty', 'No proposals to show.')}</p>
            )}
            {proposals.skipped > 0 && (
              <p>
                {t(
                  'aibo.setup_proposals_skipped',
                  'Entries skipped · {{total}}. Check for duplicate IDs or invalid files.',
                  { total: proposals.skipped }
                )}
              </p>
            )}
            {proposals.truncated && (
              <p>
                {t(
                  'aibo.setup_proposals_truncated',
                  'Showing at most 32 proposals. Folders with more than 128 entries are skipped. Choose a file directly with “Register external brain”.'
                )}
              </p>
            )}
          </div>
          {proposals.items.length > 0 && (
            <ul aria-labelledby={id} className="scrollbar-sleek max-h-64 divide-y overflow-y-auto">
              {proposals.items.map((item) => (
                <ProposalRow
                  key={item.digest}
                  item={item}
                  replaces={registeredIds.has(item.id)}
                  busy={busy}
                  onReview={onReview}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

function ProposalRow({
  item,
  replaces,
  busy,
  onReview
}: Pick<Props, 'busy' | 'onReview'> & {
  item: Offers['items'][number]
  replaces: boolean
}) {
  const t = useTranslate()
  const id = useId()
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-2 py-2">
      <div className="min-w-0 flex-1 basis-56 space-y-1" id={id}>
        <p className="text-xs">
          {t('aibo.setup_external_id', 'Proposal ID')} ·{' '}
          <bdi dir="ltr" className="font-mono select-text">
            {item.id}
          </bdi>
        </p>
        <p className="text-xs text-muted-foreground">
          {t('aibo.setup_proposals_name', 'Unverified name')} ·{' '}
          <bdi className="select-text">{item.name}</bdi>
        </p>
        {replaces && (
          <DialogWarning>
            {t(
              'aibo.setup_proposals_replace',
              'Replacing this approval stops its active requests. Reconnect affected colleagues in Character studio. Saved drafts remain.'
            )}
          </DialogWarning>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost-inset"
        className="h-auto min-h-8 max-w-full whitespace-normal"
        disabled={busy}
        aria-describedby={id}
        onClick={() => onReview(item.digest)}
      >
        {replaces
          ? t('aibo.setup_replace_review', 'Review replacement')
          : t('aibo.setup_proposals_review', 'Review proposal')}
      </Button>
    </li>
  )
}

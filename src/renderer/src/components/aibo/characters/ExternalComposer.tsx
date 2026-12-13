// @protected-copy scope=file
import { useId } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import type { BrainEntry } from '../../../../../shared/aibo/brain-actions'
import type { Colleague } from '../colleagues/model'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import { recipientPrompt } from '../sessions/delegation'
type Props = {
  person: Colleague
  entry?: BrainEntry
  value: string
  running?: AbortController
  duplicateRisk: boolean
  busy: boolean
  disabled: boolean
  onChange: (value: string) => void
  onSubmit: () => void
}
export function ExternalComposer({
  person,
  entry,
  value,
  running,
  duplicateRisk,
  busy,
  disabled,
  onChange,
  onSubmit
}: Props) {
  const t = useTranslate()
  const field = useId()
  const text = value.trim()
  return (
    <>
      {entry && (
        <div className="text-xs text-muted-foreground">
          {t('aibo.external_for_text', 'External brain for this request')} · <bdi>{entry.name}</bdi>{' '}
          · <bdi>{entry.id}</bdi>
        </div>
      )}
      <Label htmlFor={field}>
        {t('aibo.external_ask', 'Request for {{name}}', { name: person.name })}
      </Label>
      <Textarea
        id={field}
        maxLength={maxDraftLength}
        disabled={!!running || busy}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {text ? (
        <>
          <div className="space-y-1 text-xs">
            <p>{t('aibo.external_preview', 'Full text sent to the program')}</p>
            <p
              dir="auto"
              className="scrollbar-sleek max-h-40 overflow-y-auto rounded-md border p-2 whitespace-pre-wrap select-text"
            >
              {recipientPrompt(text, person)}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.external_draft',
              'Aibo sends only the text shown above. It saves the reply and a request excerpt as private sources in an Arcadia draft. You decide whether to approve it.'
            )}
          </p>
        </>
      ) : (
        !running && (
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.external_input_hint',
              'Enter a request to preview the full text, including the colleague’s instructions.'
            )}
          </p>
        )
      )}
      {running ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => running.abort()}>
            {t('aibo.external_stop', 'Stop request')}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t('aibo.external_stop_hint', 'Stopping cannot recall text already sent.')}
          </span>
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={
            duplicateRisk ? 'h-auto min-h-8 max-w-full flex-wrap whitespace-normal' : 'max-w-full'
          }
          disabled={!entry || busy || disabled || !text}
          onClick={onSubmit}
        >
          {entry && <bdi className="truncate">{entry.name} · </bdi>}
          {duplicateRisk ? (
            <span className="inline-flex min-w-0 items-center gap-2">
              <TriangleAlert aria-hidden className="text-status-warning-text" />
              {t('aibo.external_retry_risk', 'Possible duplicate · Review and resend')}
            </span>
          ) : (
            <span className="truncate">
              {t('aibo.external_send', 'Review and send for a draft')}
            </span>
          )}
        </Button>
      )}
    </>
  )
}

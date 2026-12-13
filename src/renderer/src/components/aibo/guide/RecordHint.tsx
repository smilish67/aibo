import { useId } from 'react'
import { ChevronRight, Paperclip, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { toggleHintAttachment } from '../knowledge/hint-model'
import type { Recommendation } from '../knowledge/preference-routing'
import type { Props } from './RecordHints'

export function displayHint(
  { entry, dates, preference }: Recommendation,
  t: Translate,
  locale: string
) {
  return {
    key: entry.key,
    preference,
    dates,
    title:
      entry.title.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim() ||
      t('aibo.recall_reference', 'Source reference'),
    version: t('aibo.recall_version', 'Version {{version}}', { version: entry.version }),
    date: new Date(dates[0]).toLocaleDateString(locale, { dateStyle: 'medium' })
  }
}

function SendDates({ dates, name, recordId }: { dates: number[]; name: string; recordId: string }) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const label = t('aibo.recall_dates', 'Sent directly to {{name}} in this area', { name })
  return (
    <div className="space-y-1 py-1 pl-6 text-xs wrap-anywhere">
      <p>{label}</p>
      <ul
        tabIndex={0}
        aria-label={label}
        aria-describedby={recordId}
        className="scrollbar-sleek flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-sm text-muted-foreground tabular-nums select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {Array.from(
          Map.groupBy(dates, (at) => stamp.format(at)),
          ([minute, sends]) => (
            <li key={minute}>
              {minute}
              {sends.length > 1 && <span> × {sends.length}</span>}
            </li>
          )
        )}
      </ul>
    </div>
  )
}

export function RecordHint({
  record: { key, title, version, dates, date, preference },
  person,
  value,
  onChange,
  disabled,
  onHide,
  onConfigure
}: Pick<Props, 'person' | 'value' | 'onChange' | 'disabled'> & {
  record: ReturnType<typeof displayHint>
  onHide: () => void
  onConfigure: () => void
}) {
  const t = useTranslate()
  const recordId = useId()
  const versionId = useId()
  const selected = value.includes(key)
  return (
    <Collapsible asChild>
      <li className="grid min-w-0 grid-cols-1 items-start gap-x-2 gap-y-1 py-1 @2xl/recall:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              size="xs"
              variant="ghost-inset"
              className="group h-auto w-full min-w-0 items-start justify-start text-left whitespace-normal wrap-anywhere"
            >
              <ChevronRight
                aria-hidden="true"
                className="mt-0.5 group-data-[state=open]:rotate-90"
              />
              <span className="min-w-0 flex-1">
                <span id={recordId} className="flex items-baseline gap-1.5">
                  <bdi className="line-clamp-3 min-w-0 text-sm group-data-[state=open]:line-clamp-none">
                    {title}
                  </bdi>
                  <span id={versionId} className="shrink-0 text-muted-foreground">
                    {version}
                  </span>
                </span>
                <span className="block font-normal text-muted-foreground">
                  {t('aibo.recall_count', 'Sent directly {{total}} times', { total: dates.length })}
                  {' · '}
                  {t('aibo.recall_latest', 'Last sent {{date}}', { date })}
                </span>
                {preference && (
                  <span className="block text-xs font-medium text-foreground wrap-anywhere">
                    <span>{t('aibo.pref_matches', 'Suggestion condition matched')}</span> ·{' '}
                    <bdi>{preference.phrase}</bdi>
                  </span>
                )}
              </span>
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SendDates dates={dates} name={person.name} recordId={recordId} />
          </CollapsibleContent>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1 @md/recall:pt-1">
          {!preference && (
            <Button
              type="button"
              size="xs"
              variant="ghost-inset"
              disabled={disabled}
              aria-describedby={recordId}
              onClick={onConfigure}
            >
              {t('aibo.pref_create', 'Set suggestion condition')}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="w-24"
            disabled={disabled}
            aria-pressed={selected}
            aria-label={
              selected
                ? t('aibo.recall_detach_title', 'Detach {{title}}', { title })
                : t('aibo.recall_attach_title', 'Attach {{title}}', { title })
            }
            aria-describedby={versionId}
            onClick={() => {
              if (!disabled) {
                onChange(toggleHintAttachment(value, key))
              }
            }}
          >
            {selected ? <X aria-hidden="true" /> : <Paperclip aria-hidden="true" />}
            {selected ? t('aibo.recall_detach', 'Detach') : t('aibo.recall_attach', 'Attach')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            disabled={disabled}
            aria-label={t('aibo.recall_hide_title', 'Hide suggestion for {{title}}', { title })}
            aria-describedby={versionId}
            onClick={onHide}
          >
            {t('aibo.recall_hide', 'Hide')}
          </Button>
        </div>
      </li>
    </Collapsible>
  )
}

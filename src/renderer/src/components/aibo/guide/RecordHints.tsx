import { useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Paperclip } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { WorkspaceLink } from '../area-catalog'
import type { Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { setRecordHints } from '../knowledge/hint-settings'
import { repeatedRecords, type RepeatedRecord } from '../knowledge/repeated'
import type { SharedChannels } from '../records/model'

type Props = {
  area: Area
  person: Colleague
  workspace: WorkspaceLink
  channels: SharedChannels
  value: string[]
  onChange: (keys: string[]) => void
  disabled: boolean
}

type Change = Parameters<typeof setRecordHints>[1]

function displayHint({ entry, dates }: RepeatedRecord, t: Translate, locale: string) {
  return {
    key: entry.key,
    dates,
    title:
      entry.title.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim() ||
      t('aibo.recall_reference', 'Source reference'),
    version: t('aibo.recall_version', 'Version {{version}}', { version: entry.version }),
    date: new Date(dates[0]).toLocaleDateString(locale, { dateStyle: 'medium' })
  }
}

function SendDates({ dates, name }: { dates: number[]; name: string }) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="space-y-1 pb-2 pl-6 text-xs">
      <p className="wrap-anywhere">
        {t('aibo.recall_dates', 'Sent directly to {{name}} in this area', { name })}
      </p>
      <ul className="scrollbar-sleek flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-y-auto text-muted-foreground tabular-nums select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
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

function RecordHint({
  record: { key, title, version, dates, date },
  person,
  value,
  onChange,
  disabled,
  onHide
}: Pick<Props, 'person' | 'value' | 'onChange' | 'disabled'> & {
  record: ReturnType<typeof displayHint>
  onHide: () => void
}) {
  const t = useTranslate()
  const versionId = useId()
  const selected = value.includes(key)
  return (
    <Collapsible asChild>
      <li className="min-w-0 py-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              size="xs"
              variant="ghost-inset"
              className="group h-auto max-w-full min-w-0 grow shrink basis-48 items-start justify-start text-left whitespace-normal"
            >
              <ChevronRight
                aria-hidden="true"
                className="mt-0.5 group-data-[state=open]:rotate-90"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <bdi className="truncate text-sm group-data-[state=open]:whitespace-normal group-data-[state=open]:wrap-anywhere">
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
              </span>
            </Button>
          </CollapsibleTrigger>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled || selected}
              aria-label={t('aibo.recall_attach_title', 'Attach {{title}}', { title })}
              aria-describedby={selected ? `${versionId} ${versionId}-attached` : versionId}
              onClick={() => {
                if (!disabled && !selected) {
                  onChange([...value, key])
                }
              }}
            >
              {selected ? <Check /> : <Paperclip />}
              <span id={`${versionId}-attached`}>
                {selected
                  ? t('aibo.recall_attached', 'Attached')
                  : t('aibo.recall_attach', 'Attach')}
              </span>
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
        </div>
        <CollapsibleContent>
          <SendDates dates={dates} name={person.name} />
        </CollapsibleContent>
      </li>
    </Collapsible>
  )
}

export function RecordHints({
  area,
  person,
  workspace,
  channels,
  value,
  onChange,
  disabled
}: Props) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const enabled = !area.recordHints?.disabled
  const records = useMemo(
    () =>
      repeatedRecords(area, person, channels, workspace)
        .slice(0, 3)
        .map((record) => displayHint(record, t, locale)),
    [area, person, channels, workspace, t, locale]
  )
  const [expanded, setExpanded] = useState<boolean>()
  const [pending, setPending] = useState<{ area: Area; change: Change }>()
  const heading = useRef<HTMLButtonElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const change = pending?.area === area ? pending.change : undefined
  const hiding =
    typeof change === 'object' && change.personId === person.id
      ? records.find(({ key }) => key === change.key)
      : undefined
  const label = t('aibo.recall_title', 'Frequently sent records')
  const toggle = t('aibo.recall_enabled', 'Get suggestions in this area')
  const basis = t(
    'aibo.recall_basis',
    'Suggestions use versions you attached to at least two direct requests to the same colleague in this area. You choose what to attach.'
  )
  const manual = t(
    'aibo.recall_manual',
    'Your attachments stay selected. You can still attach records from Arcadia.'
  )
  function review(next: Change) {
    previous.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
    setPending({ area, change: next })
  }
  return (
    <Collapsible
      open={expanded ?? records.length > 0}
      onOpenChange={setExpanded}
      className="min-w-0"
    >
      <CollapsibleTrigger asChild>
        <Button
          ref={heading}
          type="button"
          size="xs"
          variant="ghost-inset"
          className="group max-w-full"
        >
          <ChevronRight aria-hidden="true" className="group-data-[state=open]:rotate-90" />
          {label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-1 text-xs">
          {records.length ? (
            <ul aria-label={label} className="divide-y">
              {records.map((record) => (
                <RecordHint
                  key={record.key}
                  record={record}
                  person={person}
                  value={value}
                  onChange={onChange}
                  disabled={disabled}
                  onHide={() => review({ personId: person.id, key: record.key })}
                />
              ))}
            </ul>
          ) : (
            <p className="px-1.5 py-1 leading-relaxed text-muted-foreground">
              {enabled ? basis : manual}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pl-1.5">
            <Label variant="dialog" className="min-h-6">
              <Checkbox
                aria-label={toggle}
                checked={enabled}
                disabled={disabled}
                onCheckedChange={(checked) => review(checked === true ? 'enable' : 'disable')}
              />
              {toggle}
            </Label>
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={disabled || !area.recordHints?.hidden.length}
              onClick={() => review('reset')}
            >
              {t('aibo.recall_restore', 'Restore hidden suggestions')}
            </Button>
          </div>
        </div>
      </CollapsibleContent>
      {!disabled && change && (typeof change === 'string' || hiding) && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setPending(undefined)
            }
          }}
        >
          <DialogContent
            size="confirm"
            surface="security"
            initialFocus="cancel"
            scrollable
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const target = previous.current
              if (target?.isConnected && !target.matches(':disabled')) {
                target.focus()
              } else {
                heading.current?.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="wrap-anywhere">
                {change === 'enable'
                  ? t('aibo.recall_enable_prompt', 'Turn on record suggestions in this area?')
                  : change === 'disable'
                    ? t('aibo.recall_disable_prompt', 'Turn off record suggestions in this area?')
                    : change === 'reset'
                      ? t(
                          'aibo.recall_restore_prompt',
                          'Restore hidden suggestions for all colleagues in this area?'
                        )
                      : t('aibo.recall_hide_prompt', 'Hide this suggestion when asking {{name}}?', {
                          name: person.name
                        })}
              </DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {hiding && (
                  <span className="mb-1 block font-medium text-foreground">
                    <bdi>{hiding.title}</bdi>
                    {' · '}
                    {hiding.version}
                  </span>
                )}
                {change === 'enable' ? basis : manual}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogCancel variant="ghost">{t('aibo.recall_cancel', 'Cancel')}</DialogCancel>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPending(undefined)
                  setRecordHints(area, change)
                }}
              >
                {t('aibo.recall_confirm', 'Confirm')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Collapsible>
  )
}

import { useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Paperclip, X } from 'lucide-react'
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
import { hiddenHintCount, toggleHintAttachment, type HintChange } from '../knowledge/hint-model'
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
  const recordId = useId()
  const versionId = useId()
  const selected = value.includes(key)
  return (
    <Collapsible asChild>
      <li className="grid min-w-0 grid-cols-1 items-start gap-x-2 gap-y-1 py-1 @md/recall:grid-cols-[minmax(0,1fr)_auto]">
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
              </span>
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SendDates dates={dates} name={person.name} recordId={recordId} />
          </CollapsibleContent>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1 @md/recall:pt-1">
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
  const hiddenId = useId()
  const hiddenCount = useMemo(
    () => hiddenHintCount(area.recordHints, person.id),
    [area.recordHints, person.id]
  )
  const records = useMemo(
    () =>
      repeatedRecords(area, person, channels, workspace)
        .slice(0, 3)
        .map((record) => displayHint(record, t, locale)),
    [area, person, channels, workspace, t, locale]
  )
  const [expanded, setExpanded] = useState<boolean>()
  const [pending, setPending] = useState<{ area: Area; change: HintChange }>()
  const heading = useRef<HTMLButtonElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const change = pending?.area === area ? pending.change : undefined
  const forPerson = typeof change === 'object' && change.personId === person.id
  const restoring = forPerson && 'type' in change && hiddenCount > 0
  const hiding =
    forPerson && 'key' in change ? records.find(({ key }) => key === change.key) : undefined
  const label = t('aibo.recall_title', 'Frequently sent records')
  const toggle = t('aibo.recall_enabled', 'Get suggestions in this area')
  const basis = t(
    'aibo.recall_basis',
    'We suggest up to 3 records whose latest approved version you attached to at least two direct requests to {{name}} in this area. Area standards are excluded. You choose what to attach.',
    { name: person.name }
  )
  const manual = t(
    'aibo.recall_manual',
    'Your attachments stay selected. You can still attach records from Arcadia.'
  )
  const restoreScope = t(
    'aibo.recall_restore_scope',
    '“Restore hidden suggestions” applies only to this colleague in this area. It leaves the area’s on/off setting unchanged.'
  )
  function review(next: HintChange) {
    previous.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
    setExpanded(true)
    setPending({ area, change: next })
  }
  return (
    <Collapsible
      open={expanded ?? (records.length > 0 || hiddenCount > 0)}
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
          <p className="px-1.5 py-1 leading-relaxed text-muted-foreground wrap-anywhere">
            {enabled
              ? basis
              : t(
                  'aibo.recall_off',
                  'Suggestions are off for all colleagues in this area. You can still attach records from Arcadia.'
                )}
          </p>
          {records.length > 0 && (
            <ul aria-label={label} className="@container/recall divide-y">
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
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pl-1.5">
            <Label variant="dialog" className="min-h-6">
              <Checkbox
                aria-label={toggle}
                checked={enabled}
                disabled={disabled}
                onCheckedChange={(checked) => review(checked === true ? 'enable' : 'disable')}
              />
              {toggle}
            </Label>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2">
              {hiddenCount > 0 && (
                <span id={hiddenId} className="text-muted-foreground wrap-anywhere">
                  {t('aibo.recall_hidden_for', 'Hidden for {{name}} · {{total}}', {
                    name: person.name,
                    total: hiddenCount
                  })}
                </span>
              )}
              <Button
                type="button"
                variant="ghost-muted-inset"
                size="xs"
                disabled={disabled || !hiddenCount}
                aria-describedby={hiddenCount ? hiddenId : undefined}
                onClick={() => review({ type: 'restore', personId: person.id })}
              >
                {t('aibo.recall_restore', 'Restore hidden suggestions')}
              </Button>
            </div>
          </div>
        </div>
      </CollapsibleContent>
      {!disabled && change && (typeof change === 'string' || hiding || restoring) && (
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
                    : restoring
                      ? t(
                          'aibo.recall_restore_prompt',
                          'Restore all suggestions hidden for {{name}} in this area?',
                          { name: person.name }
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
                {typeof change === 'string' ? (
                  <>
                    {t(
                      'aibo.recall_area_scope',
                      'This applies to all colleagues in this area. Hidden suggestions stay hidden.'
                    )}{' '}
                    {change === 'enable' ? basis : manual}
                  </>
                ) : (
                  <>
                    {hiding && `${manual} `}
                    {restoreScope}
                  </>
                )}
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

import { useId, useMemo, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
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
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { WorkspaceLink } from '../area-catalog'
import type { Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { hiddenHintCount, type HintChange } from '../knowledge/hint-model'
import { setRecordHints } from '../knowledge/hint-settings'
import { repeatedRecords } from '../knowledge/repeated'
import type { SharedChannels } from '../records/model'

import { displayHint, RecordHint } from './RecordHint'
import { preferredRecords } from '../knowledge/preference-routing'
import { PreferenceList, RuleReview, type ReviewTarget } from './PreferenceList'

export type Props = {
  text: string
  area: Area
  person: Colleague
  workspace: WorkspaceLink
  channels: SharedChannels
  value: string[]
  onChange: (keys: string[]) => void
  disabled: boolean
}

export function RecordHints({
  area,
  text,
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
  const toastId = useId()
  const [target, setTarget] = useState<ReviewTarget>()
  const rules = area.preferences?.filter((rule) => rule.personId === person.id) ?? []
  const repeated = useMemo(
    () => repeatedRecords(area, person, channels, workspace),
    [area, person, channels, workspace]
  )
  const records = useMemo(
    () =>
      preferredRecords(repeated, area.preferences, person.id, text).map((record) =>
        displayHint(record, t, locale)
      ),
    [repeated, area.preferences, person.id, text, t, locale]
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
  const toggle = t('aibo.recall_enabled', 'Suggest records for all colleagues in this area')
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
  function reviewCondition(next: ReviewTarget) {
    toast.dismiss(toastId)
    setTarget(next)
  }
  function review(next: HintChange) {
    previous.current =
      document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
    setExpanded(true)
    setPending({ area, change: next })
  }
  return (
    <Collapsible
      open={expanded ?? (records.length > 0 || hiddenCount > 0 || rules.length > 0)}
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
                  'Record suggestions are off for everyone in this area. Your conditions are saved. You can still search Arcadia and attach records yourself.'
                )}
          </p>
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
                  onConfigure={() =>
                    reviewCondition({ area, personId: person.id, key: record.key })
                  }
                  onHide={() => review({ personId: person.id, key: record.key })}
                />
              ))}
            </ul>
          )}
          {rules.length > 0 && (
            <PreferenceList
              rules={rules}
              area={area}
              disabled={disabled}
              repeated={repeated}
              onEdit={reviewCondition}
              text={text}
            />
          )}
        </div>
      </CollapsibleContent>
      {target && (
        <RuleReview
          target={target}
          toastId={toastId}
          person={person}
          area={area}
          workspace={workspace}
          channels={channels}
          disabled={disabled}
          onClose={() => setTarget(undefined)}
        />
      )}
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
                      'This applies to all colleagues in this area. Saved conditions and hidden suggestions stay in place.'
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

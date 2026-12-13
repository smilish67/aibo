import { useId, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogError } from '@/components/ui/dialog-parts'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { preferenceMatches, type Preference } from '../knowledge/preferences'
import { repeatedRecords, type RepeatedRecord } from '../knowledge/repeated'
import { sentEdition } from '../knowledge/model'
import { preferenceEvidence } from '../knowledge/preference-routing'
import { savePreference, type RuleTarget } from '../knowledge/hint-settings'
import { PreferenceDialog } from './PreferenceDialog'
import type { Props } from './RecordHints'

export type ReviewTarget = RuleTarget & { deleting?: boolean }

type ListProps = Pick<Props, 'area' | 'disabled' | 'text'> & {
  rules: Preference[]
  repeated: RepeatedRecord[]
  onEdit: (target: ReviewTarget) => void
}

export function PreferenceList({ rules, area, disabled, repeated, onEdit, text }: ListProps) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const stamp = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale]
  )
  const [open, setOpen] = useState(false)
  const id = useId()
  const title = t('aibo.pref_manage', 'Manage suggestion conditions')
  const active = new Set(repeated.map(({ entry }) => entry.key))
  const showMiss = rules.some(
    (rule) => active.has(rule.key) && !preferenceMatches(rule.phrase, text)
  )
  return (
    <div className="min-w-0 space-y-1">
      {showMiss && (
        <p className="px-1.5 text-xs text-muted-foreground">
          {t(
            'aibo.pref_miss',
            'Some records were skipped because this request lacks the required phrase. Search for them under “Attach Arcadia records” to attach them yourself.'
          )}
        </p>
      )}
      <Button
        size="xs"
        variant="ghost-inset"
        type="button"
        className="group"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight aria-hidden="true" className="group-aria-expanded:rotate-90" />
        {title} ({rules.length})
      </Button>
      <div id={id} hidden={!open} className="space-y-1 px-1.5">
        {open && (
          <>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.pref_management',
                'Each condition applies to one version sent directly at least twice. Deleting it removes the phrase requirement.'
              )}
            </p>
            <ul aria-label={title} className="scrollbar-sleek max-h-56 divide-y overflow-auto">
              {rules.map((rule, index) => {
                const source = sentEdition(area.records.notes, rule.key)
                const name = source?.entry.title
                const target = { area, key: rule.key, personId: rule.personId, before: rule }
                const description = `${id}-${index}`
                return (
                  <li key={rule.key} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
                    <div
                      id={description}
                      className="min-w-0 flex-1 basis-48 space-y-1 wrap-anywhere"
                    >
                      <p className="font-medium">
                        <bdi>{rule.phrase}</bdi>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {source ? (
                          <>
                            <bdi>{name}</bdi> ·{' '}
                            {t('aibo.recall_version', 'Version {{version}}', {
                              version: source.entry.version
                            })}
                          </>
                        ) : (
                          t('aibo.pref_unavailable', 'Record unavailable')
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t('aibo.preference_confirmed', 'Last confirmed {{date}}', {
                          date: stamp.format(rule.confirmedAt)
                        })}
                      </p>
                      {!active.has(rule.key) && (
                        <p className="text-xs text-muted-foreground">
                          {area.recordHints?.disabled
                            ? t('aibo.pref_area_off', 'Condition saved · Area suggestions off')
                            : t('aibo.pref_inactive', 'Currently ineligible for suggestions')}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={disabled}
                      aria-describedby={description}
                      onClick={() => onEdit(target)}
                    >
                      {t('aibo.pref_edit', 'Edit condition')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost-muted-destructive"
                      disabled={disabled}
                      aria-describedby={description}
                      onClick={() => onEdit({ ...target, deleting: true })}
                    >
                      {t('aibo.preference_delete_start', 'Delete condition…')}
                    </Button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}

type ReviewProps = Pick<Props, 'person' | 'area' | 'workspace' | 'channels' | 'disabled'> & {
  target: ReviewTarget
  toastId: string
  onClose: () => void
}
export function RuleReview({
  target,
  toastId,
  area,
  person,
  workspace,
  channels,
  disabled,
  onClose
}: ReviewProps) {
  const t = useTranslate()
  const { before, key } = target
  const [saving, setSaving] = useState(false)
  const eligible = area === target.area && person.id === target.personId
  const candidate =
    eligible &&
    (before
      ? preferenceEvidence(area, person, channels, workspace, before)
      : repeatedRecords(area, person, channels, workspace).find(({ entry }) => entry.key === key))
  const record = candidate
    ? { title: candidate.entry.title, version: candidate.entry.version, dates: candidate.dates }
    : undefined

  async function confirm(phrase: string | null) {
    if (saving || disabled || !eligible) {
      return
    }
    setSaving(true)
    const status = await savePreference(target, phrase)
    const message = {
      saved: t('aibo.pref_saved', 'Condition saved. Attachments unchanged.'),
      deleted: t('aibo.pref_deleted', 'Suggestion condition deleted.'),
      stale: t(
        'aibo.pref_changed',
        'Check the colleague, workspace and evidence before saving again.'
      ),
      limit: t(
        'aibo.pref_limit',
        'This area has 60 saved conditions. Remove one before adding another.'
      ),
      unsaved: t('aibo.pref_unsaved', 'Couldn’t confirm the save. Check the area save status.')
    }[status]
    onClose()
    if (status === 'saved' || status === 'deleted') {
      toast.success(message, { id: toastId })
    } else {
      toast.error(message)
    }
  }
  if ((!eligible || (!record && !before)) && !saving) {
    return (
      <DialogError>
        {t('aibo.pref_changed', 'Check the colleague, workspace and evidence before saving again.')}
      </DialogError>
    )
  }
  return (
    <PreferenceDialog
      personName={person.name}
      record={record}
      initial={before}
      startDeleting={target.deleting}
      disabled={disabled || saving}
      onCancel={onClose}
      onChange={(phrase) => void confirm(phrase)}
    />
  )
}

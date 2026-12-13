import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import type { Preference } from '../knowledge/preferences'
import { repeatedRecords, type RepeatedRecord } from '../knowledge/repeated'
import { sentEdition } from '../knowledge/model'
import { preferenceEvidence } from '../knowledge/preference-routing'
import { savePreference, type RuleTarget } from '../knowledge/hint-settings'
import { PreferenceDialog } from './PreferenceDialog'
import type { Props } from './RecordHints'

type ListProps = Pick<Props, 'area' | 'disabled'> & {
  rules: Preference[]
  repeated: RepeatedRecord[]
  onEdit: (target: RuleTarget) => void
  showMiss: boolean
}

export function PreferenceList({ rules, area, disabled, repeated, onEdit, showMiss }: ListProps) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const id = useId()
  const title = t('aibo.pref_manage', 'Manage suggestion conditions')
  const active = new Set(repeated.map(({ entry }) => entry.key))
  return (
    <div className="min-w-0 space-y-1">
      {showMiss && (
        <p className="px-1.5 text-xs text-muted-foreground">
          {t('aibo.pref_miss', 'This request doesn’t match any saved conditions.')}
        </p>
      )}
      <Button
        size="xs"
        variant="ghost-inset"
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {title}
      </Button>
      <div id={id} hidden={!open} className="space-y-1 px-1.5">
        {open && (
          <>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.pref_management',
                'Only records with two recent direct sends of this exact version are eligible. Removing a condition lets Aibo suggest the record for any request again.'
              )}
            </p>
            <ul aria-label={title} className="scrollbar-sleek max-h-56 divide-y overflow-auto">
              {rules.map((rule, index) => {
                const source = sentEdition(area.records.notes, rule.key)
                const name = source?.entry.title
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
                        {!active.has(rule.key) && (
                          <> · {t('aibo.pref_inactive', 'Suggestions paused')}</>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={disabled}
                      aria-describedby={description}
                      onClick={() =>
                        onEdit({ area, key: rule.key, personId: rule.personId, before: rule })
                      }
                    >
                      {t('aibo.pref_edit', 'Edit condition')}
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
  target: RuleTarget
  onClose: () => void
}
export function RuleReview({
  target,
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
      toast.success(message)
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
      disabled={disabled || saving}
      onCancel={onClose}
      onChange={(phrase) => void confirm(phrase)}
    />
  )
}

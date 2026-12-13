import { Pin, PinOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { standardKey } from '../knowledge/standards'
import { sourceUpdates } from './citation'
import type { Note, RecordsViewProps } from './model'

type Props = {
  note: Note
  view: RecordsViewProps
  save: (note: Note) => void
}

export function AreaStandard({ note, view, save }: Props) {
  const t = useTranslate()
  const latest = note.versions.at(-1)
  if (!latest || view.records.notes.filter((item) => item.id === note.id).length !== 1) {
    return null
  }
  const key = standardKey(note)
  const pending = sourceUpdates(view.channels, note.watch, latest.source)
  const pinned = !!note.standard
  return (
    <section className="space-y-1 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          {t('aibo.standard_version', 'Area standard · Approved version {{version}}', {
            version: note.versions.length
          })}
        </h3>
        {pinned ? (
          <Button size="xs" variant="ghost" onClick={() => save({ ...note, standard: undefined })}>
            <PinOff />
            {t('aibo.standard_remove', 'Remove area standard')}
          </Button>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={!key || !!pending}
            onClick={() => save({ ...note, standard: key })}
          >
            <Pin />
            {t('aibo.standard_pin', 'Set as area standard')}
          </Button>
        )}
      </div>
      {note.draft && pinned && (
        <p className="break-words text-xs">
          {t('aibo.standard_edit', 'Approving a new version clears the standard for “{{title}}”.', {
            title: latest.title
          })}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {pending
          ? t(
              'aibo.standard_wait',
              'Review the new evidence below before using this version in requests.'
            )
          : !key
            ? t(
                'aibo.standard_empty',
                'Add your own conclusion in a new version and approve it to set a standard.'
              )
            : t(
                'aibo.standard_hint',
                'Aibo suggests area standards when you ask a colleague in this area for help. Only records you select are sent.'
              )}
      </p>
    </section>
  )
}

export function StandardBadge({ active }: { active: boolean }) {
  const t = useTranslate()
  return (
    <Badge variant="compactOutline">
      {active
        ? t('aibo.standard_label', 'Area standard')
        : t('aibo.standard_paused', 'Review standard')}
    </Badge>
  )
}

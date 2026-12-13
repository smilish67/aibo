import { useState } from 'react'
import { BookOpen, ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-schema'
import type { SharedChannels } from '../records/model'
import { canSuggestByTitle } from './preference-routing'
import { sourceUpdates } from '../records/citation'
import { availableNotes, standardKeys } from './standards'
import { approvedKnowledge, rankKnowledge, resolveKnowledge, type KnowledgeEntry } from './model'

type PickerProps = {
  area: Pick<Area, 'records' | 'recordHints' | 'preferences'>
  personId?: string
  channels: SharedChannels
  value: string[]
  onChange: (ids: string[]) => void
  query: string
  disabled: boolean
}

function RecordChoice({
  entry,
  standard,
  checked,
  disabled,
  onToggle
}: {
  entry: KnowledgeEntry
  standard: boolean
  checked: boolean
  disabled: boolean
  onToggle: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { title, body, source, citation, version, approvedAt } = entry
  const label = title || t('aibo.knowledge_reference', 'Source reference')
  const format = (date: string) =>
    new Date(date).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="flex items-start gap-2 border-b px-1 py-2 last:border-b-0">
      <Checkbox
        className="mt-0.5"
        aria-label={t('aibo.knowledge_include', 'Attach {{title}}, version {{version}}', {
          title: label,
          version
        })}
        disabled={disabled}
        checked={checked}
        onCheckedChange={onToggle}
      />
      <details className="group min-w-0 flex-1">
        <summary className="flex cursor-pointer list-none items-start gap-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-sm font-medium">{label}</span>
              {standard && (
                <Badge variant="compactOutline">
                  {t('aibo.knowledge_area_standard', 'Area standard')}
                </Badge>
              )}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t('aibo.knowledge_version', 'Version {{version}} · {{date}}', {
                version,
                date: format(approvedAt)
              })}
            </span>
          </span>
          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
        </summary>
        <div className="mt-2 space-y-2 text-xs leading-relaxed break-words select-text">
          {title && <p className="font-medium">{title}</p>}
          {body && <p className="whitespace-pre-wrap">{body}</p>}
          {citation && (
            <div>
              <span className="text-muted-foreground">
                {t('aibo.knowledge_citation', 'Evidence')}
              </span>
              <p className="whitespace-pre-wrap">{citation}</p>
            </div>
          )}
          {source && (
            <p className="text-muted-foreground">
              {source.kind === 'channels'
                ? t('aibo.knowledge_channel', 'Channel post')
                : t('aibo.knowledge_ticket', 'Ticket')}
              {' · '}
              {format(source.capturedAt)}
              <span className="block break-all">{source.id}</span>
            </p>
          )}
          {entry.omitted && (
            <p className="text-muted-foreground">
              {t('aibo.knowledge_omitted', 'Text copied from the original discussion is omitted.')}
            </p>
          )}
        </div>
      </details>
    </div>
  )
}

export function KnowledgePicker({
  area,
  personId,
  channels,
  value,
  onChange,
  query,
  disabled
}: PickerProps) {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const { notes } = area.records
  const available = availableNotes(notes, channels)
  const entries = approvedKnowledge(available)
  const standards = new Set(standardKeys(notes, channels))
  const pending =
    available.length === notes.length
      ? 0
      : notes.filter((note) => sourceUpdates(channels, note.watch, note.versions.at(-1)?.source))
          .length
  const pendingNotice = pending > 0 && (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {t(
        'aibo.knowledge_pending_evidence',
        'Review changed evidence in Arcadia before attaching these records ({{total}}).',
        { total: pending }
      )}
    </p>
  )
  const selected = resolveKnowledge(entries, value)
  const invalid = selected.length !== value.length
  const ranked = rankKnowledge(entries, query, search)
  const firstMatch = ranked.find(
    ({ score, entry }) => score > 0 && entry.title && canSuggestByTitle(area, personId, entry.key)
  )
  const selectedKeys = new Set(selected.map((item) => item.key))
  const remaining = [...standards].filter((key) => !selectedKeys.has(key))
  const choices = ranked.filter(({ entry }) => !selectedKeys.has(entry.key))
  const pinned = search.trim() ? [] : choices.filter(({ entry }) => standards.has(entry.key))
  const others = pinned.length ? choices.filter(({ entry }) => !standards.has(entry.key)) : choices
  const label = t('aibo.knowledge_attach', 'Attach Arcadia records')

  function toggle(key: string) {
    if (!disabled) {
      onChange(selectedKeys.has(key) ? value.filter((item) => item !== key) : [...value, key])
    }
  }
  function choice(entry: KnowledgeEntry) {
    return (
      <RecordChoice
        key={entry.key}
        entry={entry}
        standard={standards.has(entry.key)}
        checked={selectedKeys.has(entry.key)}
        disabled={disabled}
        onToggle={() => toggle(entry.key)}
      />
    )
  }

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Popover
          onOpenChange={(open) => {
            if (!open) {
              setSearch('')
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button type="button" size="xs" variant="outline" disabled={disabled}>
              <BookOpen />
              {label}
              {selected.length ? ` · ${selected.length}` : ''}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label={label}
            className="w-96 max-w-[calc(100vw-2rem)]"
            wheelScroll
          >
            <div className="flex max-h-[min(28rem,var(--radix-popover-content-available-height))] flex-col gap-2 p-3">
              <Input
                type="search"
                density="compact"
                disabled={disabled}
                aria-label={t('aibo.knowledge_search', 'Search approved records and evidence')}
                placeholder={t('aibo.knowledge_search', 'Search approved records and evidence')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.stopPropagation()
                    if (!event.nativeEvent.isComposing) {
                      event.preventDefault()
                    }
                  }
                }}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'aibo.knowledge_hint',
                  'Open a title to review what the agent will see. Only checked records are included when you send your request.'
                )}
              </p>
              <div className="scrollbar-sleek min-h-0 overflow-y-auto">
                {selected.length > 0 && (
                  <section>
                    <h3 className="text-xs font-medium">
                      {t('aibo.knowledge_selected', 'Selected for this request')}
                    </h3>
                    {selected.map(choice)}
                  </section>
                )}
                {pinned.length > 0 && (
                  <section className="mt-1">
                    <h3 className="text-xs font-medium">
                      {t('aibo.knowledge_standards', 'Area standards')}
                    </h3>
                    {pinned.map(({ entry }) => choice(entry))}
                  </section>
                )}
                {others.length > 0 && (
                  <section className="mt-1">
                    <h3 className="text-xs font-medium">
                      {search.trim()
                        ? t('aibo.knowledge_results', 'Search results')
                        : others[0].score > 0
                          ? t('aibo.knowledge_ranked', 'Best matches first')
                          : t('aibo.knowledge_latest', 'Recently approved')}
                    </h3>
                    {others.map(({ entry }) => choice(entry))}
                  </section>
                )}
                {!entries.length && pendingNotice}
                {!ranked.length && (entries.length > 0 || !pending) && (
                  <p className="py-2 text-xs text-muted-foreground">
                    {entries.length
                      ? t('aibo.knowledge_empty_search', 'No matching approved records.')
                      : t(
                          'aibo.knowledge_empty',
                          'Approve a preference or decision with evidence in Arcadia to use it here.'
                        )}
                  </p>
                )}
              </div>
            </div>
          </PopoverContent>
        </Popover>
        {standards.size > 0 && (
          <Button
            type="button"
            size="xs"
            variant={remaining.length ? 'outline' : 'ghost-muted'}
            disabled={disabled || invalid}
            onClick={() =>
              onChange(
                remaining.length
                  ? [...value, ...remaining]
                  : value.filter((key) => !standards.has(key))
              )
            }
          >
            {remaining.length
              ? t('aibo.knowledge_add_standards', 'Add area standards ({{total}})', {
                  total: remaining.length
                })
              : t('aibo.knowledge_remove_standards', 'Remove area standards ({{total}})', {
                  total: standards.size
                })}
          </Button>
        )}
        {selected.length ? (
          <span className="truncate text-xs text-muted-foreground">
            {selected
              .map((item) => item.title || t('aibo.knowledge_reference', 'Source reference'))
              .join(' · ')}
          </span>
        ) : firstMatch && !invalid && !search.trim() ? (
          <span className="truncate text-xs text-muted-foreground">
            {t('aibo.knowledge_suggest', 'Suggested · {{title}}', {
              title: firstMatch.entry.title
            })}
          </span>
        ) : null}
      </div>
      {pendingNotice}
      {invalid && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <span className="text-xs text-destructive">
            {t(
              'aibo.knowledge_stale',
              'A selected record changed or is unavailable. Remove it and review the latest evidence in Arcadia.'
            )}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => onChange(selected.map((entry) => entry.key))}
          >
            {t('aibo.knowledge_remove_stale', 'Remove outdated selections')}
          </Button>
        </div>
      )}
    </div>
  )
}

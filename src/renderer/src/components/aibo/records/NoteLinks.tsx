import { useState } from 'react'
import { ArrowUpRight, Link2, Link2Off } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { stamp } from './controls'
import type { Note } from './model'
import {
  backlinks,
  linkCandidates,
  linkTarget,
  noteLinkLimit,
  type LinkedEdition,
  type NoteLink
} from './note-links'

export type NoteNavigation = {
  notes: readonly Note[]
  sourceId: string
  duplicateTitles: ReadonlySet<string>
  open: (link: NoteLink, trigger: HTMLButtonElement) => void
}

type EditionLabelProps = {
  entry: LinkedEdition
  navigation: NoteNavigation
  detail?: string
}

function EditionLabel({ entry, navigation, detail }: EditionLabelProps) {
  const t = useTranslate()
  return (
    <span className="min-w-0 flex-1 py-1 text-left font-normal whitespace-normal [overflow-wrap:anywhere]">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="min-w-0">{entry.edition.title}</span>
        <Badge variant="compactOutline">
          {t('aibo.note_link_version', 'Version {{version}}', { version: entry.version })}
        </Badge>
      </span>
      {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
      {navigation.duplicateTitles.has(entry.edition.title) && (
        <span className="block font-mono text-2xs text-muted-foreground">{entry.noteId}</span>
      )}
    </span>
  )
}

function EditionButton({ entry, navigation, detail }: EditionLabelProps) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost-inset"
      className="h-auto min-h-8 max-w-full min-w-0 grow shrink basis-36 justify-start"
      onClick={(event) => navigation.open(entry, event.currentTarget)}
    >
      <EditionLabel entry={entry} navigation={navigation} detail={detail} />
      <ArrowUpRight className="size-3.5" />
    </Button>
  )
}

export function NoteLinks({
  navigation,
  links,
  onRemove
}: {
  navigation: NoteNavigation
  links?: readonly NoteLink[]
  onRemove?: (index: number) => void
}) {
  const t = useTranslate()
  if (!links?.length) {
    return null
  }
  const occurrences = new Map<string, number>()
  return (
    <section className="min-w-0 space-y-1">
      <h3 className="text-xs font-semibold text-muted-foreground">
        {t('aibo.note_links', 'Linked records')}
      </h3>
      {links.map((link, index) => {
        const target = linkTarget(navigation.notes, navigation.sourceId, link)
        const title = target?.edition.title
        // A damaged draft can contain the same edition twice. Keep both entries removable.
        const id = `${link.noteId}/${link.version}`
        const occurrence = occurrences.get(id) ?? 0
        occurrences.set(id, occurrence + 1)
        return (
          <div key={`${id}/${occurrence}`} className="flex min-w-0 flex-wrap items-center gap-1">
            {target ? (
              <EditionButton entry={target} navigation={navigation} />
            ) : (
              <span className="min-w-0 flex-1 px-2 text-xs text-muted-foreground">
                {t('aibo.note_link_unavailable', 'Version {{version}} is unavailable.', {
                  version: link.version
                })}
              </span>
            )}
            {onRemove && (
              <Button
                type="button"
                variant="ghost-muted-inset"
                size="xs"
                aria-label={t('aibo.unlink_cbb59d', 'Unlink {{value0}}', {
                  value0:
                    title && navigation.duplicateTitles.has(title)
                      ? `${title} · ${link.noteId}`
                      : (title ?? link.noteId)
                })}
                onClick={() => onRemove(index)}
              >
                <Link2Off />
                {t('aibo.note_link_remove', 'Unlink')}
              </Button>
            )}
          </div>
        )
      })}
    </section>
  )
}

export function LinkPicker({
  navigation,
  links,
  onAdd
}: {
  navigation: NoteNavigation
  links: readonly NoteLink[]
  onAdd: (link: NoteLink) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const label = t('aibo.note_link_add', 'Link record')
  const search = t('aibo.note_link_search', 'Search approved records by title')
  const full = links.length >= noteLinkLimit
  const candidates =
    open && !full ? linkCandidates(navigation.notes, navigation.sourceId, links, query) : []
  function toggle(next: boolean) {
    setOpen(next)
    if (!next) {
      setQuery('')
    }
  }
  return (
    <>
      <Popover open={open && !full} onOpenChange={toggle}>
        <PopoverTrigger asChild>
          <Button type="button" size="xs" variant="outline" disabled={full}>
            <Link2 />
            {label}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={label}
          tone="panel"
          className="w-96 max-w-[calc(100vw-2rem)]"
        >
          <Command
            label={search}
            shouldFilter={false}
            className="max-h-[min(24rem,var(--radix-popover-content-available-height))]"
          >
            <CommandInput
              autoFocus
              variant="picker"
              wrapperClassName="shrink-0"
              aria-label={search}
              placeholder={search}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList className="min-h-0">
              <CommandEmpty>
                {query.trim()
                  ? t('aibo.knowledge_empty_search', 'No matching approved records.')
                  : t('aibo.note_link_empty', 'No other approved records to link in this area.')}
              </CommandEmpty>
              {candidates.map((entry) => (
                <CommandItem
                  key={entry.noteId}
                  value={JSON.stringify([entry.noteId, entry.version])}
                  selection="palette"
                  density="picker"
                  onSelect={() => {
                    onAdd({ noteId: entry.noteId, version: entry.version })
                    toggle(false)
                  }}
                >
                  <EditionLabel
                    entry={entry}
                    navigation={navigation}
                    detail={stamp(entry.edition.approvedAt)}
                  />
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {full && (
        <span className="text-xs text-muted-foreground">
          {t('aibo.note_link_limit', 'You can link up to {{limit}} records.', {
            limit: noteLinkLimit
          })}
        </span>
      )}
    </>
  )
}

export function Backlinks({ navigation }: { navigation: NoteNavigation }) {
  const t = useTranslate()
  const incoming = backlinks(navigation.notes, navigation.sourceId)
  return (
    <section className="min-w-0 space-y-1 border-t pt-3">
      <h3 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        {t('aibo.note_backlinks', 'Records that reference this record')}
        <Badge variant="compactMuted">{incoming.length}</Badge>
      </h3>
      {incoming.map((entry) => (
        <div key={entry.noteId} className="flex min-w-0">
          <EditionButton
            entry={entry}
            navigation={navigation}
            detail={t('aibo.note_link_target', 'References version {{version}} of this record', {
              version: entry.targetVersion
            })}
          />
        </div>
      ))}
    </section>
  )
}

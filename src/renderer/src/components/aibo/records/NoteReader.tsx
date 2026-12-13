import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, History } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { Choice, stamp } from './controls'
import type { Note, RecordsViewProps } from './model'
import type { NoteLink } from './note-links'
import { MarkdownExport } from './MarkdownExport'
import { NoteText } from './NoteDraft'
import { Backlinks, type NoteNavigation } from './NoteLinks'

function duplicateTitles(notes: readonly Note[]) {
  const owners = new Map<string, string>()
  const duplicates = new Set<string>()
  for (const note of notes) {
    for (const { title } of note.versions) {
      if (owners.has(title) && owners.get(title) !== note.id) {
        duplicates.add(title)
      }
      owners.set(title, note.id)
    }
  }
  return duplicates
}

export function NoteReader({
  view,
  sourceId,
  byId,
  returnLabel,
  renderContext,
  children
}: {
  view: RecordsViewProps
  sourceId: string
  byId: ReadonlyMap<string, Note | undefined>
  returnLabel?: string
  renderContext?: (page: NoteLink, navigation: NoteNavigation) => ReactNode
  children: (navigation: NoteNavigation) => ReactNode
}) {
  const t = useTranslate()
  const { notes } = view.records
  const duplicates = useMemo(() => duplicateTitles(notes), [notes])
  const [trail, setTrail] = useState<NoteLink[]>([])
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const [back, setBack] = useState<HTMLButtonElement | null>(null)
  const page = trail.at(-1)
  const note = page && byId.get(page.noteId)
  const edition = page && note?.versions[page.version - 1]

  function follow({ noteId, version }: NoteLink, button?: HTMLButtonElement) {
    if (!page && button) {
      setTrigger(button)
    }
    back?.focus()
    // Keep a single reader and a bounded history, even for circular references.
    setTrail((path) => [...path.slice(-31), { noteId, version }])
  }
  const navigation = { notes, sourceId, duplicateTitles: duplicates, open: follow }
  const reading = { ...navigation, sourceId: page?.noteId ?? sourceId }
  return (
    <>
      {children(navigation)}
      <Dialog
        open={!!page}
        onOpenChange={(open) => {
          if (!open) {
            setTrail([])
          }
        }}
      >
        {page && (
          <DialogContent
            size="list"
            showCloseButton
            className="flex max-h-[calc(100dvh-3rem)] flex-col"
            onCloseAutoFocus={(event) => {
              if (trigger?.isConnected) {
                event.preventDefault()
                trigger.focus({ preventScroll: true })
              }
            }}
          >
            <div className="flex shrink-0 flex-wrap items-center gap-2 pr-7">
              <Button
                ref={setBack}
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setTrail((path) => path.slice(0, -1))}
              >
                <ArrowLeft />
                {trail.length === 1 && returnLabel ? returnLabel : t('aibo.setup_back', 'Back')}
              </Button>
              {note && edition && note.versions.length > 1 && (
                <Choice
                  label={t('aibo.version_history_9964c4', 'Version history')}
                  value={String(page.version)}
                  onChange={(value) => follow({ noteId: note.id, version: Number(value) })}
                  items={note.versions.map((_, index) => {
                    const version = note.versions.length - index
                    return [
                      String(version),
                      index === 0
                        ? t('aibo.note_link_latest', 'Latest · Version {{version}}', { version })
                        : t('aibo.note_link_version', 'Version {{version}}', { version })
                    ] as const
                  })}
                />
              )}
            </div>
            {edition ? (
              <div
                key={JSON.stringify(page)}
                className="scrollbar-sleek min-h-0 min-w-0 space-y-4 overflow-y-auto"
              >
                <DialogHeader>
                  <DialogTitle className="select-text [overflow-wrap:anywhere]">
                    {edition.title}
                  </DialogTitle>
                  <DialogDescription>
                    {t('aibo.version_approved_2431c8', 'Version {{value0}} approved', {
                      value0: page.version
                    })}
                    {' · '}
                    {stamp(edition.approvedAt)}
                  </DialogDescription>
                  {renderContext?.(page, reading)}
                </DialogHeader>
                <NoteText draft={edition} view={view} navigation={reading} showTitle={false} />
                <Backlinks navigation={reading} />
                <MarkdownExport notes={notes} link={page} />
              </div>
            ) : (
              <DialogHeader>
                <DialogTitle>{t('aibo.broken_link_cb7044', 'Broken link')}</DialogTitle>
                <DialogDescription role="alert">
                  {t('aibo.note_link_unavailable', 'Version {{version}} is unavailable.', {
                    version: page.version
                  })}
                </DialogDescription>
              </DialogHeader>
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}

function HistoryEntry({
  edition,
  version,
  view,
  navigation
}: {
  edition: Note['versions'][number]
  version: number
  view: RecordsViewProps
  navigation: NoteNavigation
}) {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  return (
    <details className="space-y-3" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer rounded-md px-2 py-1.5 text-sm break-words hover:bg-accent">
        {t('aibo.version_f0ed01', 'Version {{value0}} · {{value1}} · {{value2}}', {
          value0: version,
          value1: stamp(edition.approvedAt),
          value2: edition.title
        })}
      </summary>
      {expanded && <NoteText draft={edition} view={view} navigation={navigation} />}
    </details>
  )
}

export function NoteHistory({
  item,
  view,
  navigation
}: {
  item: Note
  view: RecordsViewProps
  navigation: NoteNavigation
}) {
  const t = useTranslate()
  return (
    <section className="space-y-2 border-t pt-4">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <History className="size-3.5" />
        {t('aibo.version_history_9964c4', 'Version history')}
      </h3>
      {item.versions.toReversed().map((edition, index) => (
        <HistoryEntry
          key={item.versions.length - index}
          edition={edition}
          version={item.versions.length - index}
          view={view}
          navigation={navigation}
        />
      ))}
    </section>
  )
}

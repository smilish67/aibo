import { useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Network, Undo2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { Choice, Row, stamp } from './controls'
import type { RecordsViewProps } from './model'
import { NoteText } from './NoteDraft'
import { backlinks, linkTarget, type LinkedEdition, type NoteLink } from './note-links'
import { MarkdownExport } from './MarkdownExport'

type SideProps = {
  incoming: boolean
  entries: LinkedEdition[]
  visit: (link: NoteLink) => void
}

function Neighbours({ incoming, entries, visit }: SideProps) {
  const t = useTranslate()
  const title = incoming
    ? t('aibo.map_in', 'Records citing this version')
    : t('aibo.map_out', 'Sources cited by this version')
  const [all, showAll] = useState(false)
  const visible = all ? entries : entries.slice(0, 5)
  return (
    <section className="min-w-0 space-y-2" aria-label={title}>
      <h3 className="text-xs font-medium text-muted-foreground">
        {title} · {entries.length}
      </h3>
      {visible.length ? (
        <div className="space-y-1">
          {visible.map(({ noteId, version, edition }) => (
            <div
              className="rounded-md border bg-background p-1"
              key={JSON.stringify([noteId, version])}
            >
              <Row
                label={edition.title}
                icon={<BookOpen />}
                meta={t('aibo.map_version', 'Version {{version}}', { version })}
                onClick={() => visit({ noteId, version })}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {incoming
            ? t('aibo.map_no_in', 'No current records cite this version.')
            : t('aibo.map_no_out', 'This version does not cite any available records.')}
        </p>
      )}
      {entries.length > 5 && (
        <Button size="xs" variant="ghost" onClick={() => showAll(!all)}>
          {all
            ? t('aibo.map_less', 'Show fewer')
            : t('aibo.map_all', 'Show all {{count}}', { count: entries.length })}
        </Button>
      )}
    </section>
  )
}

type Props = {
  view: RecordsViewProps
  start: NoteLink
  close: () => void
}

export function RecordMap({ view, start, close }: Props) {
  const t = useTranslate()
  const [trail, setTrail] = useState<NoteLink[]>([start])
  const selected = trail.at(-1) ?? start
  const notes = view.records.notes
  const matches = notes.filter((note) => note.id === selected.noteId)
  const item = matches.length === 1 ? matches[0] : undefined
  const current = item?.versions[selected.version - 1]
  const key = JSON.stringify([selected.noteId, selected.version])
  function visit({ noteId, version }: NoteLink) {
    setTrail((previous) => [...previous.slice(-49), { noteId, version }])
  }
  const incoming = current
    ? backlinks(notes, selected.noteId).filter((link) => link.targetVersion === selected.version)
    : []
  const seen = new Set<string>()
  const outgoing = (current?.links ?? []).flatMap((ref) => {
    const link = linkTarget(notes, selected.noteId, ref)
    const id = JSON.stringify([ref.noteId, ref.version])
    if (!link || seen.has(id)) {
      return []
    }
    seen.add(id)
    return [link]
  })
  return (
    <section
      className="@container/map flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label={t('aibo.map_open', 'Record map')}
    >
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <Button variant="ghost" size="sm" onClick={close}>
          <ArrowLeft />
          {t('aibo.map_exit', 'Back to records')}
        </Button>
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <Network className="size-4" />
          {t('aibo.map_open', 'Record map')}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={trail.length < 2}
          onClick={() => setTrail((previous) => previous.slice(0, -1))}
        >
          <Undo2 />
          {t('aibo.map_back', 'Previous record')}
        </Button>
      </header>
      <div key={key} className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        {current && item ? (
          <>
            <div className="border-b bg-muted/30 p-5">
              <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-4 @2xl/map:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.15fr)_auto_minmax(0,1fr)] @2xl/map:gap-2">
                <Neighbours incoming entries={incoming} visit={visit} />
                <ArrowRight
                  aria-hidden
                  className="hidden size-5 text-muted-foreground @2xl/map:block"
                />
                <div className="order-first min-w-0 space-y-2 rounded-lg border border-primary/50 bg-background p-4 shadow-sm @2xl/map:order-none">
                  <Badge variant="outline">
                    {selected.version === item.versions.length
                      ? t('aibo.map_latest', 'Latest approval')
                      : t('aibo.map_earlier', 'Earlier approval')}
                  </Badge>
                  <h2
                    aria-live="polite"
                    className="text-base font-semibold [overflow-wrap:anywhere]"
                  >
                    {current.title}
                  </h2>
                  <Choice
                    label={t('aibo.map_choose', 'View an approved version')}
                    value={String(selected.version)}
                    onChange={(v) => visit({ noteId: item.id, version: Number(v) })}
                    items={item.versions
                      .map(
                        (_, index) =>
                          [
                            String(index + 1),
                            t('aibo.map_version', 'Version {{version}}', { version: index + 1 })
                          ] as const
                      )
                      .toReversed()}
                  />
                  <div className="text-xs text-muted-foreground">{stamp(current.approvedAt)}</div>
                </div>
                <ArrowRight
                  aria-hidden
                  className="hidden size-5 text-muted-foreground @2xl/map:block"
                />
                <Neighbours incoming={false} entries={outgoing} visit={visit} />
              </div>
            </div>
            <div className="mx-auto max-w-3xl space-y-5 p-5">
              <NoteText draft={current} view={view} showTitle={false} />
              <MarkdownExport notes={notes} link={selected} />
            </div>
          </>
        ) : (
          <p role="status" className="p-5 text-sm">
            {t('aibo.map_missing', 'This version is no longer available in this area.')}
          </p>
        )}
      </div>
    </section>
  )
}

import { noteTarget } from './impact'
import { useState } from 'react'
import { BookOpen, Check, FilePenLine, History, Pencil } from 'lucide-react'
import { EditDraft, NoteText } from './NoteDraft'
import { ChangedSource } from './ChangedSource'
import { areaStandards } from '../knowledge/standards'
import { AreaStandard, StandardBadge } from './AreaStandard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Choice, Desk, Row, Search, matches, stamp } from './controls'
import { newDraft, noteTitle, saveItem, type Note, type RecordsViewProps } from './model'
import { useTranslate } from '@/i18n/use-translate'

export function NoteRow({
  note,
  open,
  standard,
  current
}: {
  note: Note
  open: () => void
  standard?: boolean
  current?: boolean
}) {
  return (
    <Row
      label={noteTitle(note)}
      detail={standard !== undefined && <StandardBadge active={standard} />}
      icon={note.draft ? <FilePenLine /> : <BookOpen />}
      current={current}
      onClick={open}
      meta={
        note.draft
          ? note.versions.length
            ? '수정 중'
            : '초안'
          : `확정 · ${note.versions.length}판`
      }
    />
  )
}

function NoteDetails({
  item,
  view,
  save,
  discard
}: {
  item: Note
  view: RecordsViewProps
  save: (item: Note) => void
  discard: () => void
}) {
  const t = useTranslate()
  const [askDiscard, setAskDiscard] = useState(false)
  const current = item.versions.at(-1)
  return (
    <>
      {askDiscard && item.draft && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
          <p className="text-sm">{t('aibo.delete_this_draft_e9eb0e', 'Delete this draft?')}</p>
          <div className="flex gap-2">
            <Button size="xs" variant="ghost" onClick={() => setAskDiscard(false)}>
              {t('aibo.cancel_19b2d1', 'Cancel')}
            </Button>
            <Button
              size="xs"
              variant="destructive"
              onClick={() => {
                setAskDiscard(false)
                discard()
              }}
            >
              {t('aibo.delete_draft_5d07aa', 'Delete draft')}
            </Button>
          </div>
        </div>
      )}
      {item.draft ? (
        <EditDraft
          note={item}
          draft={item.draft}
          view={view}
          save={save}
          onCancel={() => setAskDiscard(true)}
        />
      ) : (
        current && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">
                <Check />
                {t('aibo.version_approved_2431c8', 'Version {{value0}} approved', {
                  value0: item.versions.length
                })}
              </Badge>
              <span className="text-xs text-muted-foreground">{stamp(current.approvedAt)}</span>
              <Button
                size="xs"
                variant="outline"
                className="ml-auto"
                onClick={() => {
                  const { title, body, citation, file, source } = current
                  save({ ...item, draft: { title, body, citation, file, source } })
                }}
              >
                <Pencil />
                {t('aibo.create_new_version_149bc5', 'Create new version')}
              </Button>
            </div>
            <NoteText draft={current} view={view} />
          </>
        )
      )}
      {current && <AreaStandard note={item} view={view} save={save} />}
      {current?.source && (
        <ChangedSource
          view={view}
          target={noteTarget(item)}
          onWatch={(watch) => save({ ...item, watch })}
          onDraft={
            item.draft
              ? undefined
              : (source) => {
                  const { title, body, citation, file } = current
                  save({ ...item, draft: { title, body, citation, file, source } })
                }
          }
        />
      )}
      {item.draft && !current && (
        <Button size="xs" variant="ghost-muted-destructive" onClick={() => setAskDiscard(true)}>
          {t('aibo.delete_draft_5d07aa', 'Delete draft')}
        </Button>
      )}
      {current && (
        <section className="space-y-2 border-t pt-4">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <History className="size-3.5" />
            {t('aibo.version_history_9964c4', 'Version history')}
          </h3>
          {item.versions.toReversed().map((edition, index) => (
            <details key={item.versions.length - index} className="space-y-3">
              <summary className="cursor-pointer rounded-md px-2 py-1.5 text-sm break-words hover:bg-accent">
                {t('aibo.version_f0ed01', 'Version {{value0}} · {{value1}} · {{value2}}', {
                  value0: item.versions.length - index,
                  value1: stamp(edition.approvedAt),
                  value2: edition.title
                })}
              </summary>
              <NoteText draft={edition} view={view} />
            </details>
          ))}
        </section>
      )}
    </>
  )
}

export function Arcadia(view: RecordsViewProps) {
  const t = useTranslate()
  const { records, onChange } = view
  const [selected, select] = useState(view.focusId)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const standards = areaStandards(records.notes, view.channels)
  const list = records.notes.filter(
    (note) =>
      (filter !== 'standard' || note.standard) &&
      (filter !== 'draft' || note.draft) &&
      (filter !== 'approved' || note.versions.length) &&
      [note.draft, ...note.versions].some(
        (n) =>
          n &&
          matches(
            query,
            n.title,
            n.body,
            n.citation,
            n.file?.title,
            n.source?.quote,
            n.source?.title
          )
      )
  )
  const item = selected ? records.notes.find((n) => n.id === selected) : list[0]
  function save(note: Note) {
    onChange({ ...records, notes: saveItem(records.notes, note) })
    select(note.id)
  }
  function create() {
    setFilter('all')
    setQuery('')
    save(newDraft())
  }
  function discard() {
    if (!item) {
      return
    }
    if (item.versions.length) {
      save({ ...item, draft: undefined })
      return
    }
    onChange({ ...records, notes: records.notes.filter((n) => n.id !== item.id) })
    select(undefined)
  }
  return (
    <Desk
      selected={selected}
      create="새 초안"
      onCreate={create}
      onBack={() => select(undefined)}
      list={
        <>
          <Search
            label={t(
              'aibo.search_records_evidence_and_earlier_19a237',
              'Search records, evidence, and earlier versions'
            )}
            value={query}
            onChange={setQuery}
          />
          <Choice
            label={t('aibo.record_status_1ebe8d', 'Record status')}
            value={filter}
            onChange={setFilter}
            items={[
              ['all', '전체'],
              ['draft', '초안 있음'],
              ['approved', '확정 기록 있음'],
              ['standard', t('aibo.standard_label', 'Area standard')]
            ]}
          />
          <div>
            {list.map((n) => (
              <NoteRow
                key={n.id}
                note={n}
                standard={n.standard ? standards.has(n.id) : undefined}
                open={() => select(n.id)}
                current={n.id === item?.id}
              />
            ))}
          </div>
          {(query || filter !== 'all') && !list.length && (
            <p className="text-xs text-muted-foreground">
              {t('aibo.no_results_found_300d3c', 'No results found.')}
            </p>
          )}
        </>
      }
    >
      {item ? (
        <NoteDetails key={item.id} item={item} view={view} save={save} discard={discard} />
      ) : (
        <div className="space-y-3 py-6">
          <h2 className="text-lg font-semibold">
            {t(
              'aibo.record_a_decision_and_the_293423',
              'Record a decision and the evidence behind it.'
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(
              'aibo.you_can_revisit_earlier_versions_770cbb',
              'You can revisit earlier versions even after approving a new draft.'
            )}
          </p>
          <Button size="sm" onClick={create}>
            {t('aibo.start_writing_2940c3', 'Start writing')}
          </Button>
        </div>
      )}
    </Desk>
  )
}

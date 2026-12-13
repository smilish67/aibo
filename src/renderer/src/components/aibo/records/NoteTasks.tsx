import { useMemo, useState } from 'react'
import { BookOpen, ListChecks } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { Row } from './controls'
import type { Note, RecordsViewProps, Ticket } from './model'
import type { NoteLink } from './note-links'
import type { NoteNavigation } from './NoteLinks'
import { NoteReader } from './NoteReader'
import { NoteTaskForm } from './NoteTaskForm'
import { noteTaskSource, noteTaskTickets, noteTaskVersions } from './note-task'

function scopeKey(view: RecordsViewProps, id: string) {
  return JSON.stringify([
    view.profileId,
    view.areaId,
    view.assignment?.worktreeId,
    view.assignment?.area.instance,
    id
  ])
}

export function NoteTasks({ item, view }: { item: Note; view: RecordsViewProps }) {
  const t = useTranslate()
  const [all, showAll] = useState(false)
  const source = noteTaskSource(view.records, item.id)
  const tickets = noteTaskTickets(view.records, item.id)
  const visible = all ? tickets : tickets.slice(0, 5)
  const status = {
    todo: t('aibo.note_task_todo', 'To do'),
    doing: t('aibo.note_task_doing', 'In progress'),
    review: t('aibo.note_task_review', 'In review'),
    done: t('aibo.note_task_done', 'Done')
  }
  return (
    <section className="min-w-0 space-y-1 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          {t('aibo.note_task_list', 'Follow-up tickets')}
          <Badge variant="compactMuted">{tickets.length}</Badge>
        </h3>
        {!item.draft && <NoteTaskForm key={scopeKey(view, item.id)} source={source} view={view} />}
      </div>
      {visible.map((ticket) => {
        const version = ticket.fromNote?.version
        return (
          <Row
            key={ticket.id}
            icon={<ListChecks />}
            label={ticket.title}
            detail={
              <span className="inline-flex items-center gap-1.5">
                {status[ticket.status]}
                {version && (
                  <Badge variant="compactOutline">
                    {t('aibo.note_task_origin', 'Created from version {{version}}', { version })}
                  </Badge>
                )}
              </span>
            }
            meta={
              ticket.due && (
                <>
                  <span className="sr-only">{t('aibo.due_date_7484df', 'Due date')} </span>
                  {ticket.due}
                </>
              )
            }
            onClick={() => view.onOpen('tickets', ticket.id)}
          />
        )
      })}
      {tickets.length > 5 && (
        <Button type="button" size="xs" variant="ghost" onClick={() => showAll(!all)}>
          {all
            ? t('aibo.map_less', 'Show fewer')
            : t('aibo.map_all', 'Show all {{count}}', { count: tickets.length })}
        </Button>
      )}
    </section>
  )
}

function TicketVersions({
  versions,
  navigation,
  page
}: {
  versions: NonNullable<ReturnType<typeof noteTaskVersions>>
  navigation: NoteNavigation
  page?: NoteLink
}) {
  const t = useTranslate()
  const { linked, latest } = versions
  if (page && page.noteId !== linked.noteId) {
    return null
  }
  return (
    <div className="min-w-0 space-y-1">
      {page && (
        <Badge variant="compactOutline">
          {t('aibo.note_task_linked', 'Ticket linked to version {{version}}', {
            version: linked.version
          })}
        </Badge>
      )}
      {page?.version !== linked.version && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={(event) => navigation.open(linked, event.currentTarget)}
          >
            <BookOpen />
            {t('aibo.note_task_open', 'Open approved version {{version}}', {
              version: linked.version
            })}
          </Button>
          <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
            {t('aibo.nav_arcadia', 'Arcadia')}
            {linked.title && ` · ${linked.title}`}
          </span>
        </div>
      )}
      {latest && page?.version !== latest.version && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost-inset"
            size="xs"
            onClick={(event) => navigation.open(latest, event.currentTarget)}
          >
            <BookOpen />
            {t('aibo.note_task_latest', 'View latest version {{version}}', {
              version: latest.version
            })}
          </Button>
          {latest.title && (
            <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
              {latest.title}
            </span>
          )}
          <p className="basis-full text-xs text-muted-foreground">
            {t(
              'aibo.note_task_stays',
              'Viewing the latest version keeps this ticket linked to version {{version}}.',
              { version: linked.version }
            )}
          </p>
        </div>
      )}
    </div>
  )
}

export function TicketNote({ item, view }: { item: Ticket; view: RecordsViewProps }) {
  const t = useTranslate()
  const source = item.fromNote
  const versions = useMemo(() => noteTaskVersions(view.records, source), [view.records, source])
  if (!source) {
    return null
  }
  const { noteId, version } = source
  if (!versions) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t('aibo.note_task_missing', 'The original Arcadia version {{version}} is unavailable.', {
          version
        })}
      </p>
    )
  }
  const byId = new Map<string, Note | undefined>()
  for (const note of view.records.notes) {
    byId.set(note.id, byId.has(note.id) ? undefined : note)
  }
  return (
    <NoteReader
      key={scopeKey(view, source.key)}
      view={view}
      sourceId={noteId}
      byId={byId}
      returnLabel={t('aibo.team_chat_ticket', 'Back to ticket')}
      renderContext={(page, navigation) => (
        <TicketVersions versions={versions} navigation={navigation} page={page} />
      )}
    >
      {(navigation) => <TicketVersions versions={versions} navigation={navigation} />}
    </NoteReader>
  )
}

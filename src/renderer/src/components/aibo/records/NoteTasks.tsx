import { useState } from 'react'
import { BookOpen, ListChecks } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { Row } from './controls'
import type { Note, RecordsViewProps, Ticket } from './model'
import { NoteReader } from './NoteReader'
import { NoteTaskForm } from './NoteTaskForm'
import { noteTaskSource, noteTaskTickets, noteTaskTitle, resolveNoteTask } from './note-task'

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
              <>
                {status[ticket.status]}
                {version && <> · {t('aibo.map_version', 'Version {{version}}', { version })}</>}
              </>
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

export function TicketNote({ item, view }: { item: Ticket; view: RecordsViewProps }) {
  const t = useTranslate()
  const source = item.fromNote
  if (!source) {
    return null
  }
  const state = resolveNoteTask(view.records, source)
  const { noteId, version } = source
  if (state === 'unavailable') {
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
  const title = noteTaskTitle(view.records, source)
  return (
    <NoteReader key={scopeKey(view, source.key)} view={view} sourceId={noteId} byId={byId}>
      {(navigation) => (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={(event) => navigation.open({ noteId, version }, event.currentTarget)}
          >
            <BookOpen />
            {t('aibo.note_task_open', 'Open approved version {{version}}', { version })}
          </Button>
          {state === 'previous' && (
            <Badge variant="compactOutline">{t('aibo.map_earlier', 'Earlier approval')}</Badge>
          )}
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {t('aibo.nav_arcadia', 'Arcadia')}
            {title && ` · ${title}`}
          </span>
        </div>
      )}
    </NoteReader>
  )
}

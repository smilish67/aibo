import { TicketNote } from './NoteTasks'
import { ticketTarget } from './impact'
import { ticketOrigin } from '../sessions/delegation'
import { TicketEdit, TicketStatusSelect } from './TicketEdit'
import { ChangedSource } from './ChangedSource'
import { useToday } from './use-today'
import { useState } from 'react'
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Circle,
  CircleDashed,
  CircleDot,
  MessageSquare,
  Pencil,
  Send
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Attachment, Citation, Desk, FileChoice, Row, Search, matches, stamp } from './controls'
import {
  newId,
  saveItem,
  sourceDraft,
  ticketStatuses,
  ticketStatusOrder,
  type Ticket,
  type RecordsViewProps
} from './model'
import { useTranslate } from '@/i18n/use-translate'

const statusIcons = { todo: Circle, doing: CircleDot, review: CircleDashed, done: CheckCircle2 }

export function TicketRow({
  item,
  open,
  selected,
  today
}: {
  item: Ticket
  open: () => void
  selected?: string
  today: string
}) {
  const t = useTranslate()
  const Icon = statusIcons[item.status]
  return (
    <Row
      label={item.title}
      icon={<Icon aria-label={ticketStatuses[item.status]} />}
      onClick={open}
      current={item.id === selected}
      meta={
        item.due && (
          <span
            className={item.due < today && item.status !== 'done' ? 'text-destructive' : undefined}
          >
            {item.due === today
              ? t('aibo.today_2bdce5', 'Today')
              : item.due.slice(5).replace('-', '/')}
          </span>
        )
      }
      detail={[item.owner, item.comments.length ? `댓글 ${item.comments.length}` : '']
        .filter(Boolean)
        .join(' · ')}
    />
  )
}

function TicketDetails({
  item,
  view,
  save
}: {
  item: Ticket
  view: RecordsViewProps
  save: (item: Ticket) => void
}) {
  const t = useTranslate()
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState(false)
  const schedules = view.records.appointments.filter((a) => a.ticketId === item.id)
  function makeDraft() {
    const note = sourceDraft({
      kind: 'tickets',
      id: item.id,
      title: item.title,
      quote: [
        item.title,
        item.details,
        ...item.comments.map((c) => (c.author ? `${c.author} · ${c.text}` : c.text))
      ]
        .filter(Boolean)
        .join('\n'),
      at: Date.now()
    })
    view.onChange({ ...view.records, notes: [note, ...view.records.notes] })
    view.onOpen('arcadia', note.id)
  }
  if (editing) {
    return (
      <TicketEdit
        item={item}
        onCancel={() => setEditing(false)}
        onSave={(updated) => {
          save(updated)
          setEditing(false)
        }}
      />
    )
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TicketStatusSelect value={item.status} onChange={(status) => save({ ...item, status })} />
        <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
          <Pencil />
          {t('aibo.edit_d482e1', 'Edit')}
        </Button>
      </div>
      <h2 className="select-text text-xl font-semibold break-words">{item.title}</h2>
      <TicketNote item={item} view={view} />
      <div className="flex flex-wrap items-center gap-2">
        {item.owner && <Badge variant="outline">{item.owner}</Badge>}
        {item.due && (
          <Button size="xs" variant="outline" onClick={() => view.onOpen('calendar', item.id)}>
            <CalendarDays />
            {item.due} {t('aibo.due_bf9a52', 'Due')}
          </Button>
        )}
        <Button
          size="xs"
          variant="ghost"
          onClick={() => view.onOpen('calendar', `plan:${item.id}`)}
        >
          {t('aibo.schedule_time_1d9c7c', 'Schedule time')}
        </Button>
      </div>
      {item.details && (
        <p className="select-text text-sm leading-relaxed whitespace-pre-wrap break-words">
          {item.details}
        </p>
      )}
      {item.source && <Citation view={view} source={item.source} />}
      {item.source && (
        <ChangedSource
          view={view}
          target={ticketTarget(item)}
          onWatch={(watch) => save({ ...item, watch })}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {item.file && <Attachment file={item.file} view={view} />}
        <FileChoice
          files={view.files}
          value={item.file}
          onChange={(file) => save({ ...item, file })}
        />
      </div>
      {schedules.map((a) => (
        <Row
          key={a.id}
          label={a.title}
          meta={[a.date, a.time].join(' ')}
          icon={<CalendarDays />}
          onClick={() => view.onOpen('calendar', a.id)}
        />
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            view.onRequest(
              [
                `티켓 ‘${item.title}’의 작업을 도와줘.`,
                item.details,
                item.due && `마감일 ${item.due}`
              ]
                .filter(Boolean)
                .join('\n'),
              ticketOrigin(item)
            )
          }
        >
          <Send />
          {t('aibo.ask_aibo_855220', 'Ask Aibo')}
        </Button>
        <Button size="xs" variant="outline" onClick={makeDraft}>
          <BookOpen />
          {t('aibo.create_arcadia_draft_f4d836', 'Create Arcadia draft')}
        </Button>
      </div>
      {view.renderDispatch?.('tickets', item.id)}
      <div className="space-y-3 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">
            {t('aibo.internal_comments_90bec3', 'Internal comments')} {item.comments.length}
          </h3>
          {item.source?.kind === 'channels' && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => view.onOpen('channels', item.source?.id)}
            >
              <MessageSquare />
              {t('aibo.reply_in_original_channel_89df85', 'Reply in original channel')}
            </Button>
          )}
        </div>
        {item.comments.map((c) => (
          <div key={c.id} className="space-y-1">
            <p className="text-2xs text-muted-foreground">
              {c.author && `${c.author} · `}
              {stamp(c.at)}
            </p>
            <p className="select-text text-sm whitespace-pre-wrap break-words">{c.text}</p>
          </div>
        ))}
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!comment.trim()) {
              return
            }
            save({
              ...item,
              comments: [...item.comments, { id: newId(), text: comment.trim(), at: Date.now() }]
            })
            setComment('')
          }}
        >
          <Input
            value={comment}
            aria-label={t('aibo.internal_comments_90bec3', 'Internal comments')}
            placeholder={t(
              'aibo.add_a_comment_visible_only_485538',
              'Add a comment visible only on this ticket'
            )}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button disabled={!comment.trim()} size="sm" type="submit">
            {t('aibo.post_1ac11e', 'Post')}
          </Button>
        </form>
      </div>
    </>
  )
}

export function Tickets(view: RecordsViewProps) {
  const t = useTranslate()
  const { records, onChange } = view
  const [selected, select] = useState(view.focusId)
  const [query, setQuery] = useState('')
  const today = useToday()
  const list = records.tickets.filter((ticket) =>
    matches(
      query,
      ticket.title,
      ticket.owner,
      ticket.details,
      ...ticket.comments.map((c) => c.text)
    )
  )
  const item = selected ? records.tickets.find((ticket) => ticket.id === selected) : list[0]
  function save(ticket: Ticket) {
    onChange({ ...records, tickets: saveItem(records.tickets, ticket) })
    select(ticket.id)
  }
  return (
    <Desk
      selected={selected}
      create="새 티켓"
      onCreate={() => select('new')}
      onBack={() => select(undefined)}
      list={
        <>
          <Search
            label={t(
              'aibo.search_tickets_assignees_and_comments_126a08',
              'Search tickets, assignees, and comments'
            )}
            value={query}
            onChange={setQuery}
          />
          {ticketStatusOrder.map((status) => {
            const rows = list.filter((ticket) => ticket.status === status)
            return (
              rows.length > 0 && (
                <section key={status}>
                  <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    {ticketStatuses[status]} · {rows.length}
                  </h3>
                  {rows.map((ticket) => (
                    <TicketRow
                      key={ticket.id}
                      item={ticket}
                      open={() => select(ticket.id)}
                      selected={item?.id}
                      today={today}
                    />
                  ))}
                </section>
              )
            )
          })}
          {!list.length && (
            <p className="text-xs text-muted-foreground">
              {query
                ? t('aibo.no_matching_tickets_4bdd8a', 'No matching tickets.')
                : t(
                    'aibo.track_your_tasks_and_deadlines_2b7e7d',
                    'Track your tasks and deadlines here.'
                  )}
            </p>
          )}
        </>
      }
    >
      {item ? (
        <TicketDetails key={item.id} item={item} view={view} save={save} />
      ) : selected === 'new' || !records.tickets.length ? (
        <TicketEdit onSave={save} onCancel={() => select(undefined)} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('aibo.no_tickets_to_show_eebbd2', 'No tickets to show.')}
        </p>
      )}
    </Desk>
  )
}

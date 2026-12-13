import { useToday } from './use-today'
import { useState } from 'react'
import { CalendarDays, Clock, ListChecks, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MonthCalendar } from '@/components/ui/month-calendar'
import { Textarea } from '@/components/ui/textarea'
import { Choice, Field, Row } from './controls'
import {
  calendarRows,
  localDate,
  newId,
  saveItem,
  type Appointment,
  type RecordArea,
  type RecordsViewProps
} from './model'
import { useTranslate } from '@/i18n/use-translate'

function EventForm({
  initial,
  view,
  close,
  save
}: {
  initial: Appointment
  view: RecordsViewProps
  close: () => void
  save: (event: Appointment) => void
}) {
  const t = useTranslate()
  const [draft, change] = useState(initial)
  const [confirmDelete, confirm] = useState(false)
  const existing = view.records.appointments.some((a) => a.id === draft.id)
  return (
    <form
      className="space-y-3 rounded-md border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft.date && draft.title.trim()) {
          save({ ...draft, title: draft.title.trim() })
        }
      }}
    >
      <Field
        label={
          existing
            ? t('aibo.edit_event_56408d', 'Edit event')
            : t('aibo.new_event_7c2cf9', 'New event')
        }
      >
        <Input
          required
          placeholder={t('aibo.event_title_6945c8', 'Event title')}
          value={draft.title}
          maxLength={300}
          onChange={(e) => change({ ...draft, title: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap gap-3">
        <Field label={t('aibo.date_5caa75', 'Date')}>
          <Input
            required
            type="date"
            max="9999-12-31"
            value={draft.date}
            onChange={(e) => change({ ...draft, date: e.target.value })}
          />
        </Field>
        <Field label={t('aibo.time_optional_1473c8', 'Time (optional)')}>
          <Input
            type="time"
            value={draft.time ?? ''}
            onChange={(e) => change({ ...draft, time: e.target.value || undefined })}
          />
        </Field>
        {!!view.records.tickets.length && (
          <Field label={t('aibo.related_ticket_ed6c37', 'Related ticket')}>
            <Choice
              label={t('aibo.related_ticket_ed6c37', 'Related ticket')}
              value={draft.ticketId ?? 'none'}
              items={[
                ['none', '연결 안 함'],
                ...view.records.tickets.map((ticket) => [ticket.id, ticket.title] as const)
              ]}
              onChange={(id) => change({ ...draft, ticketId: id === 'none' ? undefined : id })}
            />
          </Field>
        )}
      </div>
      <Textarea
        rows={2}
        aria-label={t('aibo.event_notes_c266f8', 'Event notes')}
        placeholder={t('aibo.note_f3ce23', 'Note')}
        value={draft.details}
        onChange={(e) => change({ ...draft, details: e.target.value })}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {existing && (
          <Button
            size="sm"
            className="mr-auto"
            type="button"
            variant={confirmDelete ? 'destructive' : 'ghost-muted-destructive'}
            onClick={() => {
              if (!confirmDelete) {
                confirm(true)
                return
              }
              view.onChange({
                ...view.records,
                appointments: view.records.appointments.filter((a) => a.id !== draft.id)
              })
              close()
            }}
          >
            {confirmDelete
              ? t('aibo.confirm_event_deletion_96137b', 'Confirm event deletion')
              : t('aibo.delete_event_b01dec', 'Delete event')}
          </Button>
        )}
        <Button size="sm" type="button" variant="ghost" onClick={close}>
          {t('aibo.cancel_19b2d1', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!draft.title.trim()}>
          {existing ? t('aibo.save_1f1712', 'Save') : t('aibo.add_event_2177bc', 'Add event')}
        </Button>
      </div>
    </form>
  )
}
function fromTicket(date: string, view: RecordsViewProps, id?: string): Appointment {
  const ticket = view.records.tickets.find((t) => t.id === id)
  return { id: newId(), title: ticket ? '작업 시간' : '', ticketId: ticket?.id, date, details: '' }
}

export function Calendar({ view, areas }: { view: RecordsViewProps; areas: RecordArea[] }) {
  const t = useTranslate()
  const today = useToday()
  const focus = calendarRows(view.records).find((row) => row.id === view.focusId)
  const [selectedDate, setDate] = useState(focus?.date)
  const date = selectedDate ?? today
  const [mode, setMode] = useState(focus ? 'day' : 'agenda')
  const [form, edit] = useState(() => {
    if (view.focusId === 'new' || view.focusId?.startsWith('plan:')) {
      return fromTicket(date, view, view.focusId.slice(5))
    }
    return view.records.appointments.find((a) => a.id === view.focusId)
  })
  const rows = areas
    .flatMap((area) => calendarRows(area.records).map((row) => ({ ...row, area })))
    .filter((row) =>
      mode === 'day' ? row.date === date : mode === 'agenda' ? row.date >= date : true
    )
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  const selected = new Date(`${date}T00:00`)
  function pick(day: Date) {
    setDate(localDate(day))
    setMode('day')
  }
  function save(event: Appointment) {
    view.onChange({ ...view.records, appointments: saveItem(view.records.appointments, event) })
    setDate(event.date)
    setMode('day')
    edit(undefined)
  }
  return (
    <div className="@container/calendar scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-5 p-4 @2xl/calendar:grid-cols-[17rem_1fr] @2xl/calendar:gap-8 @2xl/calendar:p-6">
        <section className="mx-auto w-full max-w-xs space-y-3">
          <MonthCalendar
            key={date}
            selected={selected}
            today={new Date(`${today}T00:00`)}
            onSelect={pick}
          />
          <Button size="sm" variant="outline" className="w-full" onClick={() => pick(new Date())}>
            {t('aibo.today_2bdce5', 'Today')}
          </Button>
        </section>
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Choice
              label={t('aibo.calendar_range_b82c09', 'Calendar range')}
              value={mode}
              onChange={setMode}
              items={[
                ['agenda', `${date} 이후`],
                ['day', '선택한 하루'],
                ['all', '모든 일정']
              ]}
            />
            <Button size="sm" disabled={Boolean(form)} onClick={() => edit(fromTicket(date, view))}>
              <Plus />
              {t('aibo.new_event_7c2cf9', 'New event')}
            </Button>
          </div>
          {form && (
            <EventForm
              key={form.id}
              initial={form}
              view={view}
              save={save}
              close={() => edit(undefined)}
            />
          )}
          {!rows.length && !form && (
            <p className="text-sm text-muted-foreground">
              {t('aibo.no_events_or_ticket_deadlines_0cb244', 'No events or ticket deadlines.')}
            </p>
          )}
          <div>
            {rows.map((row, index) => {
              const local = row.area.areaId === view.areaId
              const event = row.area.records.appointments.find((a) => a.id === row.id)
              const ticket =
                event?.ticketId &&
                row.area.records.tickets.find((item) => item.id === event.ticketId)
              return (
                <div key={row.id}>
                  {rows[index - 1]?.date !== row.date && (
                    <h3 className="flex gap-2 border-b px-2 py-2 text-sm font-semibold not-first:mt-3">
                      {new Date(`${row.date}T12:00`).toLocaleDateString('ko-KR', {
                        dateStyle: 'full'
                      })}
                      {today === row.date && ' '}
                      {today === row.date && (
                        <Badge variant="outline">{t('aibo.today_2bdce5', 'Today')}</Badge>
                      )}
                    </h3>
                  )}
                  <Row
                    label={row.title}
                    icon={
                      row.kind === 'tickets' ? (
                        <ListChecks />
                      ) : row.time ? (
                        <Clock />
                      ) : (
                        <CalendarDays />
                      )
                    }
                    meta={
                      row.kind === 'tickets' ? (row.done ? '완료' : '마감') : (row.time ?? '종일')
                    }
                    detail={areas.length > 1 ? row.area.title : undefined}
                    current={local && (row.id === form?.id || row.id === view.focusId)}
                    onClick={() => {
                      if (!local) {
                        view.onAreaOpen?.(row.area.areaId, row.kind, row.id)
                        return
                      }
                      if (row.kind === 'tickets') {
                        view.onOpen('tickets', row.id)
                        return
                      }
                      edit(event)
                    }}
                  />
                  {ticket && (
                    <Button
                      variant="link-muted"
                      size="xs"
                      className="ml-6 max-w-3/4"
                      onClick={() =>
                        local
                          ? view.onOpen('tickets', ticket.id)
                          : view.onAreaOpen?.(row.area.areaId, 'tickets', ticket.id)
                      }
                    >
                      <span className="truncate">
                        {t('aibo.related_ticket_ab09d8', 'Related ticket ·')} {ticket.title}
                      </span>
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

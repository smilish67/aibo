import { useToday } from './use-today'
import { useState } from 'react'
import { pendingReviews } from './citation'
import { BellDot, ArrowUpRight, CalendarDays, ListChecks, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Arcadia, NoteRow } from './Arcadia'
import { Tickets, TicketRow } from './Tickets'
import { Calendar } from './Calendar'
import { Channels, ChannelRow } from './Channels'
import { Automation, RuleRow } from './Automation'
import { Choice, Row, Search, labels, matches } from './controls'
import { calendarRows, newDraft, noteTitle, type RecordKind, type RecordsViewProps } from './model'
import { type Translate, useTranslate } from '@/i18n/use-translate'

function actionLabel(kind: RecordKind, t: Translate): string {
  switch (kind) {
    case 'tickets':
      return t('aibo.nav_new_ticket', 'New ticket')
    case 'channels':
      return t('aibo.nav_new_channel', 'New channel')
    case 'calendar':
      return t('aibo.nav_new_event', 'New event')
    case 'automation':
      return t('aibo.nav_new_automation', 'New automation')
    case 'arcadia':
      return t('aibo.nav_new_draft', 'New draft')
  }
}
function reviews(view: RecordsViewProps) {
  if (view.kind !== 'arcadia' && view.kind !== 'tickets') {
    return []
  }
  return pendingReviews(view.records, view.channels).filter((r) => r.kind === view.kind)
}
function Compact(view: RecordsViewProps) {
  const t = useTranslate()
  const today = useToday()
  const { kind, records, onOpen } = view
  const pending = reviews(view).slice(0, 5)
  const visible = (item: { id: string }) => !pending.some((r) => r.id === item.id)
  function rows() {
    switch (kind) {
      case 'channels':
        return view.channels.channels
          .filter((c) => c.areaIds.includes(view.areaId))
          .slice(0, 5)
          .map((c) => <ChannelRow key={c.id} item={c} open={() => onOpen(kind, c.id)} />)
      case 'tickets':
        return records.tickets
          .filter((ticket) => visible(ticket) && ticket.status !== 'done')
          .toSorted((a, b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'))
          .slice(0, 5 - pending.length)
          .map((ticket) => (
            <TicketRow
              key={ticket.id}
              item={ticket}
              today={today}
              open={() => onOpen(kind, ticket.id)}
            />
          ))
      case 'automation':
        return records.rules
          .slice(0, 5)
          .map((r) => <RuleRow key={r.id} item={r} open={() => onOpen(kind, r.id)} today={today} />)
      case 'arcadia':
        return records.notes
          .filter(visible)
          .slice(0, 5 - pending.length)
          .map((n) => <NoteRow key={n.id} note={n} open={() => onOpen(kind, n.id)} />)
      case 'calendar':
        return calendarRows(records)
          .filter((e) => e.date >= today && (e.kind !== 'tickets' || !e.done))
          .slice(0, 5)
          .map((e) => (
            <Row
              key={e.id}
              label={e.title}
              icon={e.kind === 'tickets' ? <ListChecks /> : <CalendarDays />}
              meta={[
                e.date === today ? '오늘' : e.date.slice(5).replace('-', '/'),
                e.kind === 'tickets' ? '마감' : e.time
              ].join(' ')}
              onClick={() => onOpen(e.kind, e.id)}
            />
          ))
    }
  }
  function create() {
    if (kind === 'arcadia') {
      const note = newDraft()
      view.onChange({ ...records, notes: [note, ...records.notes] })
      onOpen(kind, note.id)
      return
    }
    onOpen(kind, 'new')
  }
  return (
    <div className="min-w-0">
      {pending.map((r) => (
        <Row
          key={r.id}
          label={r.title}
          meta="새 근거 확인"
          icon={<BellDot />}
          onClick={() => onOpen(r.kind, r.id)}
        />
      ))}
      {rows()}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Button size="xs" variant="ghost-muted-inset" onClick={create}>
          <Plus />
          {actionLabel(kind, t)}
        </Button>
        <Button size="xs" variant="ghost-muted-inset" onClick={() => onOpen(kind)}>
          {t('aibo.show_all_1f9029', 'Show all')}
          <ArrowUpRight />
        </Button>
      </div>
    </div>
  )
}
function AllRecords(view: RecordsViewProps) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const today = useToday()
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto max-w-3xl space-y-4">
        <Search
          label={t('aibo.search_across_all_areas_c816df', 'Search {{value0}} across all areas', {
            value0: labels[view.kind]
          })}
          value={query}
          onChange={setQuery}
        />
        {view.areas?.map((area) => {
          const open = (id: string) => view.onAreaOpen?.(area.areaId, view.kind, id)
          const records = area.records
          const rows =
            view.kind === 'tickets'
              ? records.tickets
                  .filter((ticket) => matches(query, ticket.title, ticket.details, ticket.owner))
                  .map((ticket) => (
                    <TicketRow
                      key={ticket.id}
                      item={ticket}
                      today={today}
                      open={() => open(ticket.id)}
                    />
                  ))
              : view.kind === 'arcadia'
                ? records.notes
                    .filter((n) =>
                      matches(
                        query,
                        noteTitle(n),
                        n.draft?.body,
                        ...n.versions.flatMap((v) => [v.body, v.title, v.citation])
                      )
                    )
                    .map((n) => <NoteRow key={n.id} note={n} open={() => open(n.id)} />)
                : records.rules
                    .filter((r) => matches(query, r.title))
                    .map((r) => (
                      <RuleRow key={r.id} item={r} today={today} open={() => open(r.id)} />
                    ))
          return (
            <section key={area.areaId} className="space-y-1">
              <Button
                size="sm"
                variant="ghost"
                className="max-w-full"
                onClick={() => view.onAreaOpen?.(area.areaId, view.kind)}
              >
                <span className="truncate">
                  {area.title} · {rows.length}
                </span>
                <ArrowUpRight />
              </Button>
              <div className="border-t pt-1">{rows}</div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Full(view: RecordsViewProps) {
  const t = useTranslate()
  const [scope, setScope] = useState(view.focusId === 'all' ? 'all' : 'local')
  const crossArea =
    view.areas && view.areas.length > 1 && view.kind !== 'channels' && view.onAreaOpen
  const all = scope === 'all' && Boolean(crossArea)
  const pending = all ? [] : reviews(view)
  const tools = { channels: Channels, tickets: Tickets, automation: Automation, arcadia: Arcadia }
  const Tool = view.kind === 'calendar' ? null : tools[view.kind]
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col break-keep bg-background text-foreground">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <h1 className="text-sm font-semibold">{labels[view.kind]}</h1>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{view.title}</span>
        {pending.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" variant="outline">
                <BellDot />
                {t('aibo.check_for_new_evidence_59cb1d', 'Check for new evidence')} {pending.length}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-sm">
              {pending.map((r) => (
                <DropdownMenuItem key={r.id} onSelect={() => view.onOpen(r.kind, r.id)}>
                  <span className="truncate">{r.title}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {crossArea && (
          <Choice
            label={t('aibo.area_scope_0b8bb4', 'Area scope')}
            value={scope}
            onChange={setScope}
            items={[
              ['local', '현재 영역'],
              ['all', '전체 영역']
            ]}
          />
        )}
      </div>
      {view.kind === 'calendar' ? (
        <Calendar view={view} areas={all && view.areas ? view.areas : [view]} />
      ) : all ? (
        <AllRecords {...view} />
      ) : (
        Tool && <Tool {...view} focusId={view.focusId === 'all' ? undefined : view.focusId} />
      )}
    </div>
  )
}
export function RecordsView(view: RecordsViewProps) {
  return view.compact ? (
    <Compact {...view} />
  ) : (
    <Full key={`${view.areaId}/${view.kind}/${view.focusId ?? ''}`} {...view} />
  )
}

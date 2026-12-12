import { useMemo, useState, type CSSProperties } from 'react'
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Globe2,
  Plus,
  Repeat2,
  Search,
  Sun
} from 'lucide-react'
import {
  agendaOn,
  between,
  calendarColors,
  dayOf,
  formatWhen,
  monthShift,
  prettyDay,
  shift,
  weekStart,
  type Occurrence
} from '../../../shared/schedule'
import { useDesk, ipc } from '../app'
import { Badge } from '../character/Character'
import './calendar.css'
import { ImportCalendar } from '../ical'
import { Timetable } from './Timetable'

const dayLabels = ['일', '월', '화', '수', '목', '금', '토']
const formats = ['월', '주', '시간표', '목록'] as const
type CalendarFormat = (typeof formats)[number]
export default function Calendar() {
  const { state, open, now, run, notify, go } = useDesk()
  const { route } = useDesk()
  const zone = state.settings.timezone
  const today = dayOf(now, zone)
  const [day, select] = useState(route.day || today)
  const [mode, setMode] = useState<CalendarFormat>(
    route.tab === 'week'
      ? '주'
      : route.tab === 'timetable'
        ? '시간표'
        : state.settings.workspace.plan.calendar
  )
  const weekly = mode === '주' || mode === '시간표'
  const [query, setQuery] = useState('')
  const [owner, filter] = useState('')
  const [drag, setDrag] = useState<Occurrence>()
  const start = day.slice(0, 7) + '-01'
  const first = weekStart(weekly ? day : start, state.settings.firstDay)
  const last = shift(first, weekly ? 6 : 41)
  const days = useMemo(
    () => Array.from({ length: weekly ? 7 : 42 }, (_, i) => shift(first, i)),
    [first, mode]
  )
  const names = state.settings.firstDay ? [...dayLabels.slice(1), dayLabels[0]] : dayLabels
  const needle = query.toLowerCase().trim()
  const items = useMemo(
    () =>
      between(
        state.schedule.filter(
          (e) =>
            (!owner || e.owner === owner) &&
            (!needle || (e.title + ' ' + e.notes).toLowerCase().includes(needle))
        ),
        first,
        last,
        zone
      ),
    [state.schedule, needle, owner, first, last, zone]
  )
  const map = useMemo(
    () => new Map(days.map((d) => [d, agendaOn(items, d, zone)])),
    [items, days, zone]
  )
  const current = map.get(day) ?? []
  const navigate = (delta: number) =>
    select(weekly ? shift(day, delta * 7) : monthShift(day, delta))
  const add = (d = day, time?: string) => open({ type: 'event', day: d, time })
  const edit = (o: Occurrence) => open({ type: 'event', day: o.day, event: o.event })
  const toggle = (o: Occurrence) =>
    run(() => ipc('calendar:toggle', { id: o.event.id, rev: o.event.rev, day: o.day }))
  const show = (o: Occurrence, short = false) => {
    const p = state.profiles.find((x) => x.id === o.event.owner)
    return (
      <div
        className={'occurrence ' + (o.complete ? 'done' : '')}
        key={o.key}
        style={{ '--event': calendarColors[o.event.color] } as CSSProperties}
      >
        <button
          title={o.complete ? '완료 취소' : '일정 완료'}
          aria-pressed={o.complete}
          className="tick-event"
          onClick={() => toggle(o)}
        >
          {o.complete && <Check size={13} />}
        </button>
        <button className="details-event" onClick={() => edit(o)}>
          <time>
            {formatWhen(o, zone)}
            {o.event.repeat !== 'none' && <Repeat2 size={13} />}
          </time>
          <strong>{o.event.title}</strong>
          {!short && o.event.notes && <span>{o.event.notes.slice(0, 210)}</span>}
          <span className="row">
            {p && (
              <>
                <Badge who={p} size={19} />
                {p.name}
              </>
            )}
            {o.event.zone !== zone && ' · ' + o.event.zone}
          </span>
        </button>
      </div>
    )
  }
  const range = weekly
    ? Number(first.slice(5, 7)) +
      '월 ' +
      Number(first.slice(-2)) +
      '일 – ' +
      Number(last.slice(5, 7)) +
      '월 ' +
      Number(last.slice(-2)) +
      '일'
    : day.slice(0, 4) + '년 ' + Number(day.slice(5, 7)) + '월'
  const listDays = days.filter((d) => d.slice(0, 7) === day.slice(0, 7) && map.get(d)?.length)
  return (
    <div className="calendar-shell">
      <div className="calendar-head">
        <div className="row wrap">
          <h1>{range}</h1>
          <div className="row period-changer">
            <button className="icon-button" aria-label="이전 기간" onClick={() => navigate(-1)}>
              <ChevronLeft size={18} />
            </button>
            <button className="subtle" onClick={() => select(today)}>
              오늘
            </button>
            <button className="icon-button" aria-label="다음 기간" onClick={() => navigate(1)}>
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <div className="row">
          <div className="segment">
            {formats.map((f) => (
              <button key={f} aria-pressed={mode === f} onClick={() => setMode(f)}>
                {f}
              </button>
            ))}
          </div>
          <ImportCalendar />
          <button
            className="icon-button"
            aria-label="캘린더 내보내기"
            title="전체 일정 ICS로 내보내기"
            onClick={() =>
              run(async () => {
                if (await ipc('calendar:export')) notify('전체 일정을 ICS로 내보냈어요.')
              })
            }
          >
            <Download size={17} />
          </button>
          <button className="primary" onClick={() => add()}>
            <Plus size={16} />
            일정 추가
          </button>
        </div>
      </div>
      <div className="calendar-filters">
        <div className="calendar-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="이 기간에서 찾기"
            value={query}
            maxLength={120}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select aria-label="담당 필터" value={owner} onChange={(e) => filter(e.target.value)}>
          <option value="">모든 캐릭터</option>
          {state.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button className="zone" onClick={() => go('settings')}>
          <Globe2 size={14} />
          {zone}
        </button>
      </div>
      {mode === '시간표' ? (
        <Timetable items={items} days={days} selected={day} choose={select} />
      ) : mode === '목록' ? (
        <div className="calendar-list">
          {listDays.length ? (
            listDays.map((d) => (
              <div key={d}>
                <button
                  onClick={() => {
                    select(d)
                    setMode('월')
                  }}
                >
                  <b>{prettyDay(d)}</b>
                </button>
                <section>{map.get(d)!.map((o) => show(o))}</section>
              </div>
            ))
          ) : (
            <div className="empty">
              <CalendarDays size={32} />
              해당하는 일정이 없어요.
              <button className="subtle" onClick={() => add()}>
                일정 추가
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="calendar-body">
          <div className={'cal-grid ' + (mode === '주' ? 'weekly' : '')}>
            {names.map((n) => (
              <div key={n} className={'dow ' + (n === '일' ? 'sun' : '')}>
                {n}
              </div>
            ))}
            {days.map((d, i) => {
              const rows = map.get(d) ?? []
              const week = mode === '주'
              return (
                <div
                  key={d}
                  className={[
                    'cal-cell',
                    day === d ? 'chosen' : '',
                    d === today ? 'today' : '',
                    !week && d.slice(0, 7) !== day.slice(0, 7) ? 'outside' : ''
                  ].join(' ')}
                  onClick={() => select(d)}
                  onDoubleClick={() => add(d)}
                  onDragOver={(e) => {
                    if (drag) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    if (!drag) return
                    e.preventDefault()
                    e.stopPropagation()
                    open({
                      type: 'event',
                      event: drag.event,
                      day: drag.day,
                      single: drag.event.repeat !== 'none',
                      draft: { ...drag.event, day: d }
                    })
                    setDrag(undefined)
                  }}
                >
                  <button
                    className={'date-number ' + (names[i % 7] === '일' ? 'sun' : '')}
                    aria-label={prettyDay(d, true)}
                    aria-pressed={d === day}
                    onClick={(e) => {
                      e.stopPropagation()
                      select(d)
                    }}
                  >
                    {Number(d.slice(-2))}
                  </button>
                  <button
                    className="mini-add"
                    title={prettyDay(d) + ' 일정 추가'}
                    onClick={(e) => {
                      e.stopPropagation()
                      add(d)
                    }}
                  >
                    <Plus size={15} />
                  </button>
                  {rows.slice(0, week ? rows.length : 2).map((o) => (
                    <button
                      key={o.key}
                      className={'cal-item ' + (o.complete ? 'done' : '')}
                      title={formatWhen(o, zone) + ' ' + o.event.title}
                      style={{ '--event': calendarColors[o.event.color] } as CSSProperties}
                      onClick={(e) => {
                        e.stopPropagation()
                        edit(o)
                      }}
                      draggable
                      onDragStart={(e) => {
                        setDrag(o)
                        e.dataTransfer.setData('text/x-aibo-event', o.key)
                      }}
                      onDragEnd={() => setDrag(undefined)}
                    >
                      {week && <small>{o.event.allDay ? '종일' : o.time}</small>}
                      <span>{o.event.title}</span>
                    </button>
                  ))}
                  {!week && rows.length > 2 && (
                    <span className="cal-additional">+{rows.length - 2}</span>
                  )}
                </div>
              )
            })}
          </div>
          <div className="agenda">
            <div className="between">
              <h3>{prettyDay(day)}</h3>
              <button className="icon-button" title="선택한 날짜에 추가" onClick={() => add()}>
                <Plus size={17} />
              </button>
            </div>
            {current.length ? (
              <>
                <p className="hint">
                  {current.length}개 중 {current.filter((o) => o.complete).length}개 완료
                </p>
                {current.map((o) => show(o))}
              </>
            ) : (
              <div className="empty">
                <Sun size={30} />
                <p>{needle || owner ? '필터에 맞는 일정이 없어요.' : '비어 있는 하루예요.'}</p>
                <button className="subtle" onClick={() => add()}>
                  일정 추가
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

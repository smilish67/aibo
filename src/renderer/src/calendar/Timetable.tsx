import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent
} from 'react'
import { ArrowRight, Check, Clock3, ListChecks, Plus, Sparkles, X } from 'lucide-react'
import { useDesk, ipc, useAction, Modal, errorText } from '../app'
import {
  calendarColors,
  dayOf,
  prettyDay,
  shift,
  wall,
  type Occurrence
} from '../../../shared/schedule'
import { arrange, taskBlock, type BlockPreview } from '../../../shared/timeblocks'
import { taskMime, type TaskBrief } from '../../../shared/tasks'
import './timetable.css'

const hours = Array.from({ length: 24 }, (_, i) => i)
const pad = (n: number) => String(n).padStart(2, '0')
const slot = (minutes: number) => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60)
const eventMime = 'application/x-aibo-occurrence'
const rowHeight = 62
const keyFor = (d: string, minute: number) => d + '@' + slot(minute)
function atPointer(e: DragEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>) {
  const rect = e.currentTarget.getBoundingClientRect()
  return Math.min(
    1425,
    Math.max(0, Math.floor(((e.clientY - rect.top) * 24 * 4) / rect.height) * 15)
  )
}
function Review({
  ids,
  first,
  cancel,
  clear
}: {
  ids: string[]
  first: string
  cancel: () => void
  clear: () => void
}) {
  const { who, state, notify, react } = useDesk()
  const { busy, act } = useAction()
  const [review, set] = useState<BlockPreview>()
  const [minutes, change] = useState(state.settings.workspace.plan.minutes)
  const [error, fail] = useState('')
  const [reset, retry] = useState(0)
  const key = ids.join(',')
  useEffect(() => {
    let live = true
    fail('')
    set(undefined)
    if (minutes < 10 || minutes > 240 || !Number.isInteger(minutes)) return
    const handle = setTimeout(() => {
      void ipc<BlockPreview>('calendar:propose', { ids, owner: who.id, first, minutes })
        .then((r) => {
          if (live) set(r)
        })
        .catch((e) => {
          if (live) fail(errorText(e))
        })
    }, 180)
    return () => {
      live = false
      clearTimeout(handle)
    }
  }, [who.id, key, first, minutes, reset])
  const confirm = () =>
    act(async () => {
      if (!review?.drafts.length) return
      try {
        const added = await ipc<unknown[]>('calendar:arrange', {
          token: review.token,
          approved: true
        })
        clear()
        cancel()
        react('happy')
        notify('시간표에 작업 시간 ' + added.length + '개를 넣었어요.')
      } catch (e) {
        fail(errorText(e))
        set(undefined)
      }
    })
  return (
    <Modal
      wide
      title={who.name + '의 시간표 제안'}
      onClose={cancel}
      actions={
        <>
          <button className="subtle" onClick={cancel}>
            닫기
          </button>
          {error ? (
            <button className="primary" onClick={() => retry(reset + 1)}>
              다시 추천
            </button>
          ) : (
            <button className="primary" disabled={busy || !review?.drafts.length} onClick={confirm}>
              <Check size={16} />
              {review?.drafts.length ?? 0}개 시간표에 넣기
            </button>
          )}
        </>
      }
    >
      <div className="between tt-minutes">
        <label>
          한 번에{' '}
          <input
            type="number"
            value={minutes || ''}
            onChange={(e) => {
              set(undefined)
              change(+e.target.value)
            }}
            min={10}
            max={240}
            step={5}
          />{' '}
          분
        </label>
        <span className="fine">
          {prettyDay(first)} – {prettyDay(shift(first, 6))} · {state.settings.timezone}
        </span>
      </div>
      <p className="explain">
        선택한 순서대로 일정 사이의 빈칸을 찾았어요. 마감과 할 일의 상태는 바뀌지 않아요. 각 일정은
        10분 전에 알림을 받아요.
      </p>
      {review && (
        <div className="tt-review">
          {review.drafts.map((item) => (
            <div key={item.taskId}>
              <time>
                {prettyDay(item.day)} {item.time}
              </time>
              <b>{item.title}</b>
            </div>
          ))}
          {review.skipped.map((item) => (
            <div key={item.id}>
              <span>이번에는 제외</span>
              <p>
                {item.title}
                <br />
                <small>{item.reason}</small>
              </p>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <div className="error-note" role="alert">
          {error}
        </div>
      ) : (
        !review && (
          <p className="hint">
            {minutes < 10 || minutes > 240 || !Number.isInteger(minutes)
              ? '10~240분으로 선택해 주세요.'
              : '빈 시간을 찾는 중…'}
          </p>
        )
      )}
    </Modal>
  )
}

export function Timetable({
  days,
  items,
  selected,
  choose
}: {
  days: string[]
  items: Occurrence[]
  selected: string
  choose: (d: string) => void
}) {
  const { state, open, now, go, notify, who } = useDesk()
  const zone = state.settings.timezone
  const plan = state.settings.workspace.plan
  const today = dayOf(now, zone)
  const current = wall(now, zone)
  const currentMinute = current.hour * 60 + current.minute
  const [tasks, load] = useState<TaskBrief[]>([])
  const [search, query] = useState('')
  const [armed, select] = useState('')
  const [picked, pick] = useState<string[]>([])
  const [review, toggle] = useState(false)
  const [showAll, mode] = useState(false)
  const [hover, highlight] = useState('')
  const [failed, fail] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const enabled = who.tools.includes('tasks') && who.tools.includes('schedule')
  const slots = useMemo(() => days.map((day) => arrange(items, day, zone)), [days, items, zone])
  const linked = useMemo(
    () =>
      new Set(
        state.schedule
          .filter(
            (e) =>
              e.taskId && e.day >= today && !e.skipped.includes(e.day) && !e.done.includes(e.day)
          )
          .map((e) => e.taskId)
      ),
    [state.schedule, today]
  )
  useEffect(() => {
    let live = true
    if (enabled)
      ipc<TaskBrief[]>('tasks:listBrief', {})
        .then((rows) => {
          if (live) {
            load(rows)
            fail('')
          }
        })
        .catch((e) => {
          if (live) fail(errorText(e))
        })
    return () => {
      live = false
    }
  }, [state, enabled])
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (plan.start - 1) * rowHeight - 8)
  }, [plan.start, days[0]])
  const visible = tasks.filter(
    (t) =>
      (showAll || !linked.has(t.id)) && t.title.toLowerCase().includes(search.toLowerCase().trim())
  )
  const active = tasks.find((t) => t.id === armed)
  const setTask = (day: string, time: string, id?: string) => {
    choose(day)
    if (!id) {
      open({ type: 'event', day, time })
      return
    }
    const task = enabled ? tasks.find((t) => t.id === id) : null
    if (!task) {
      notify('할 일이 변경됐어요. 목록에서 다시 골라 주세요.')
      return
    }
    select('')
    open({ type: 'event', draft: taskBlock(who.id, zone, day, time, plan.minutes, task) })
  }
  const edit = (o: Occurrence) => open({ type: 'event', event: o.event, day: o.day })
  const drop = (e: DragEvent<HTMLDivElement>, d: string) => {
    const task = e.dataTransfer.getData(taskMime)
    const event = items.find((o) => o.key === e.dataTransfer.getData(eventMime))
    if (!event && !task) return
    e.preventDefault()
    e.stopPropagation()
    highlight('')
    const time = slot(atPointer(e))
    if (task) {
      setTask(d, time, task)
      return
    }
    if (!event) return
    choose(d)
    open({
      type: 'event',
      event: event.event,
      day: event.day,
      single: event.event.repeat !== 'none',
      draft: { ...event.event, day: d, time, allDay: false, zone }
    })
  }
  const all = items.filter((o) => o.event.allDay)
  return (
    <div className="tt-wrap">
      <div className="tt-grid" ref={scroller}>
        <div className="tt-calendar" style={{ '--unit': rowHeight + 'px' } as CSSProperties}>
          <header className="tt-days">
            <div>
              <Clock3 size={15} />
            </div>
            {days.map((d) => (
              <div key={d} data-today={d === today} data-selected={d === selected}>
                <button aria-pressed={selected === d} onClick={() => choose(d)}>
                  {prettyDay(d).slice(-2, -1)} <b>{Number(d.slice(-2))}</b>
                </button>
                {all
                  .filter((o) => o.localDay === d)
                  .map((o) => (
                    <button
                      key={o.key}
                      className="tt-banner clip"
                      title={o.event.title}
                      onClick={() => edit(o)}
                    >
                      {o.event.title}
                    </button>
                  ))}
              </div>
            ))}
          </header>
          <div className="tt-cells">
            <div className="tt-hours">
              {hours.map((h) => (
                <time key={h}>{pad(h)}시</time>
              ))}
            </div>
            {days.map((d, i) => {
              const from = plan.start * rowHeight,
                to = plan.end * rowHeight
              const weekday = wall(new Date(d + 'T12:00:00Z').getTime(), 'UTC').dayOfWeek
              const working = plan.weekdays.includes(weekday)
              return (
                <div
                  className="tt-day"
                  data-day={d}
                  key={d}
                  onClick={(e) => setTask(d, slot(atPointer(e)), armed)}
                  onDragOver={(e) => {
                    if (![taskMime, eventMime].some((t) => e.dataTransfer.types.includes(t))) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = e.dataTransfer.types.includes(taskMime)
                      ? 'copy'
                      : 'move'
                    highlight(keyFor(d, atPointer(e)))
                  }}
                  onDragLeave={(e) => {
                    if (
                      !(e.relatedTarget instanceof Node) ||
                      !e.currentTarget.contains(e.relatedTarget)
                    )
                      highlight('')
                  }}
                  onDrop={(e) => drop(e, d)}
                >
                  {working && (
                    <div className="tt-working" style={{ top: from, height: to - from }} />
                  )}
                  {hours.map((h) => (
                    <button
                      key={h}
                      className="tt-hour"
                      aria-label={prettyDay(d) + ' ' + pad(h) + '시 배치'}
                      title={prettyDay(d) + ' ' + pad(h) + '시'}
                      onClick={(e) => {
                        if (!e.detail) {
                          e.stopPropagation()
                          setTask(d, pad(h) + ':00', armed)
                        }
                      }}
                    />
                  ))}
                  {slots[i].map(({ row, from, to, lane, lanes }) => (
                    <button
                      className={'tt-block ' + (row.complete ? 'is-done' : '')}
                      key={row.key}
                      style={
                        {
                          '--color': calendarColors[row.event.color],
                          left: 'calc(' + (lane / lanes) * 100 + '% + 2px)',
                          width: 'calc(' + 100 / lanes + '% - 4px)',
                          top: (from * rowHeight) / 60,
                          height: Math.max(21, ((to - from) * rowHeight) / 60 - 2)
                        } as CSSProperties
                      }
                      title={row.time + ' – ' + row.endTime + '  ' + row.event.title}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData(eventMime, row.key)
                      }}
                      onDragEnd={() => highlight('')}
                      onClick={(e) => {
                        e.stopPropagation()
                        edit(row)
                      }}
                    >
                      <b style={{ WebkitLineClamp: to - from < 57 ? 1 : 2 }}>{row.event.title}</b>
                      {to - from >= 38 && (
                        <small>
                          {slot(from)} – {slot(to)}
                        </small>
                      )}
                    </button>
                  ))}
                  {d === today && (
                    <div className="tt-now" style={{ top: (currentMinute * rowHeight) / 60 }} />
                  )}
                  {hover.startsWith(d + '@') && (
                    <div
                      className="tt-drop"
                      style={{
                        top:
                          ((+hover.slice(11, 13) * 60 + Number(hover.slice(14))) * rowHeight) / 60
                      }}
                    >
                      {hover.slice(11)}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {enabled ? (
        <aside className="tt-side">
          <header className="between">
            <b>
              <ListChecks size={16} /> 할 일
            </b>
            <button
              className="icon-button"
              title="할 일 추가"
              onClick={() => go('tasks', { tab: 'new' })}
            >
              <Plus size={16} />
            </button>
          </header>
          <p className="hint">
            {active
              ? '배치할 시간을 누르세요.'
              : '할 일을 시간표에 끌어 놓거나 여러 개를 체크해 추천받으세요.'}
          </p>
          {active && (
            <button className="tt-armed" onClick={() => select('')}>
              <span className="clip">{active.title}</span>
              <X size={14} />
            </button>
          )}
          <input
            type="search"
            aria-label="시간표에서 할 일 찾기"
            placeholder="할 일 찾기"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          <div className="segment">
            <button aria-pressed={!showAll} onClick={() => mode(false)}>
              미배정
            </button>
            <button aria-pressed={showAll} onClick={() => mode(true)}>
              전체
            </button>
          </div>
          <div className="tt-pool">
            {visible.map((t) => (
              <div
                className="tt-chip"
                data-picked={armed === t.id}
                key={t.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'copy'
                  e.dataTransfer.setData(taskMime, t.id)
                }}
                onDragEnd={() => highlight('')}
              >
                <input
                  type="checkbox"
                  checked={picked.includes(t.id)}
                  disabled={picked.length >= 12 && !picked.includes(t.id)}
                  onChange={(e) =>
                    pick(e.target.checked ? [...picked, t.id] : picked.filter((id) => id !== t.id))
                  }
                  aria-label={t.title + ' 추천에 포함'}
                />
                <button
                  aria-pressed={armed === t.id}
                  onClick={() => select(armed === t.id ? '' : t.id)}
                  title={t.title}
                >
                  <b>{t.title}</b>
                  <small>
                    {t.due ? prettyDay(t.due) + ' 마감' : '기한 없음'}{' '}
                    {linked.has(t.id) && ' · 배정됨'}
                  </small>
                </button>
                <button
                  className="icon-button"
                  aria-label={t.title + ' 열기'}
                  title="티켓 열기"
                  onClick={() => go('tasks', { tab: t.id })}
                >
                  <ArrowRight size={14} />
                </button>
              </div>
            ))}
            {failed ? (
              <p className="error-note">{failed}</p>
            ) : (
              !visible.length && (
                <p className="hint">
                  {search ? '검색 결과가 없어요.' : '시간을 정할 할 일이 없어요.'}
                </p>
              )
            )}
            {tasks.length === 500 && <p className="hint">목록의 앞 500개만 표시해요.</p>}
          </div>
          <button className="primary" disabled={!picked.length} onClick={() => toggle(true)}>
            <Sparkles size={15} />
            {picked.length ? picked.length + '개 ' : ''}시간 추천
          </button>
        </aside>
      ) : (
        <aside className="tt-side">
          <p>할 일과 일정 도구를 함께 켜면 이곳에서 주간 계획을 세울 수 있어요.</p>
          <button className="subtle" onClick={() => go('settings', { tab: 'guide' })}>
            비서 설정
          </button>
        </aside>
      )}
      {review && (
        <Review
          ids={picked}
          first={days[0]}
          cancel={() => toggle(false)}
          clear={() => {
            pick([])
            select('')
          }}
        />
      )}
    </div>
  )
}

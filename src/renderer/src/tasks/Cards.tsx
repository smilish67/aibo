import { useRef, useState, type DragEvent, type KeyboardEvent, type CSSProperties } from 'react'
import {
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleDashed,
  Flag,
  ListChecks,
  Plus
} from 'lucide-react'
import {
  taskMime,
  priorityLabels,
  completed,
  type TaskBoard,
  type TaskItem
} from '../../../shared/tasks'
import { Badge } from '../character/Character'
import { useDesk } from '../app'
import { relativeDue } from './model'

type Destination = { column: string; before?: string }
type Props = {
  board: TaskBoard
  items: TaskItem[]
  list: boolean
  day: string
  busy: boolean
  edit: (t: TaskItem) => void
  add: (column: string) => void
  move: (t: TaskItem, to: Destination) => void
}
const colors = ['#d99052', '#5f87c7', '#b47aaf', '#488d8d', '#a47861', '#a4894a']

export function Cards({ board, items, list, day, busy, edit, add, move }: Props) {
  const { state } = useDesk()
  const [over, setOver] = useState<Destination>()
  const [limit, more] = useState<Record<string, number>>({})
  const drag = useRef<TaskItem | null>(null)
  const finish = board.columns.at(-1)!.id
  const assigned = new Map(state.profiles.map((p) => [p.id, p]))
  const plans = new Map<string, number>()
  for (const e of state.schedule) if (e.taskId) plans.set(e.taskId, (plans.get(e.taskId) ?? 0) + 1)
  function toggle(t: TaskItem) {
    move(t, { column: completed(board, t) ? board.columns[0].id : finish })
  }
  function key(e: KeyboardEvent, t: TaskItem, column: number, rows: TaskItem[], row: number) {
    if (busy || e.nativeEvent.isComposing || e.repeat) return
    if (e.key === ' ') {
      e.preventDefault()
      toggle(t)
      return
    }
    if (!e.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const adjacent = board.columns[column + (e.key === 'ArrowLeft' ? -1 : 1)]
      if (adjacent) move(t, { column: adjacent.id })
    } else if (e.key === 'ArrowUp' && row > 0)
      move(t, { column: t.column, before: rows[row - 1].id })
    else if (e.key === 'ArrowDown' && row + 1 < rows.length)
      move(t, { column: t.column, before: rows[row + 2]?.id })
  }
  function accept(e: DragEvent, to: Destination, drop = false) {
    const item = drag.current
    if (!item || busy || !e.dataTransfer.types.includes(taskMime)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    if (drop) {
      drag.current = null
      setOver(undefined)
      if (e.dataTransfer.getData(taskMime) === item.id && item.id !== to.before) move(item, to)
    } else if (over?.column !== to.column || over.before !== to.before) setOver(to)
  }
  return (
    <div
      className={'tk-lanes' + (list ? ' is-list' : '')}
      aria-label={list ? '할 일 목록' : '할 일 보드'}
    >
      {board.columns.map((column, i) => {
        const rows = items.filter((t) => t.column === column.id)
        const show = limit[column.id] ?? 80
        const last = column.id === finish
        const target = { column: column.id }
        const active = over?.column === column.id
        return (
          <section
            key={column.id}
            className={'tk-lane' + (active ? ' targeted' : '') + (last ? ' tk-complete' : '')}
            style={{ '--tk-lane': last ? 'var(--ok)' : colors[i % colors.length] } as CSSProperties}
            aria-label={column.name}
            onDragOver={(e) => accept(e, target)}
            onDrop={(e) => accept(e, target, true)}
            onDragLeave={(e) => {
              if (
                active &&
                (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
              )
                setOver(undefined)
            }}
          >
            <header>
              {last ? (
                <CheckCircle2 size={16} />
              ) : i === 0 ? (
                <CircleDashed size={16} />
              ) : (
                <Circle size={15} />
              )}
              <strong className="clip" title={column.name}>
                {column.name}
              </strong>
              <span>{rows.length}</span>
              <button
                className="icon-button"
                aria-label={column.name + ' 열에 추가'}
                title="이 열에 추가"
                onClick={() => add(column.id)}
              >
                <Plus size={17} />
              </button>
            </header>
            <div className="tk-cards">
              {rows.slice(0, show).map((t, row) => {
                const person = t.assignee && assigned.get(t.assignee)
                const due = t.due && relativeDue(t.due, day)
                const to = { ...target, before: t.id }
                const urgent = !last && t.due && t.due < day
                const linked = plans.get(t.id)
                const checked = t.checks.filter((c) => c.done).length
                return (
                  <article
                    key={t.id}
                    className={'tk-card' + (active && over?.before === t.id ? ' before' : '')}
                    draggable={!busy}
                    onDragStart={(e) => {
                      drag.current = t
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData(taskMime, t.id)
                    }}
                    onDragEnd={() => {
                      drag.current = null
                      setOver(undefined)
                    }}
                    onDragOver={(e) => accept(e, to)}
                    onDrop={(e) => accept(e, to, true)}
                  >
                    <button
                      className="tk-tick"
                      aria-label={t.title + (last ? ' 다시 열기' : ' 완료')}
                      disabled={busy}
                      onClick={() => toggle(t)}
                    >
                      {last ? <Check size={13} /> : null}
                    </button>
                    <button
                      className="tk-card-main"
                      aria-label={t.title + ' 편집'}
                      title="Enter로 편집 · Space로 완료 전환 · Alt와 방향키로 이동"
                      data-ticket={t.id}
                      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowDown Alt+ArrowUp Space"
                      onKeyDown={(e) => key(e, t, i, rows, row)}
                      onClick={() => edit(t)}
                    >
                      <span className="tk-copy">
                        <b>{t.title}</b>
                        {!!t.notes && <small>{t.notes}</small>}
                      </span>
                      <span className="tk-info">
                        {t.priority !== 'none' && (
                          <span className={'tk-priority ' + t.priority}>
                            <Flag size={12} />
                            {priorityLabels[t.priority]}
                          </span>
                        )}
                        {due && (
                          <span className={urgent ? 'tk-late' : ''} title={t.due + ' 마감'}>
                            <CalendarDays size={13} />
                            {urgent ? '지남 · ' : ''}
                            {due}
                          </span>
                        )}
                        {t.checks.length > 0 && (
                          <span title="체크리스트">
                            <ListChecks size={14} />
                            {checked}/{t.checks.length}
                          </span>
                        )}
                        {linked && (
                          <span title={'연결한 일정 ' + linked + '개'}>
                            <CalendarClock size={14} />
                            {linked}
                          </span>
                        )}
                        {person ? (
                          <span className="tk-who">
                            <Badge size={24} who={person} />
                            <span className="clip">{person.name}</span>
                          </span>
                        ) : t.assignee ? (
                          <span>이전 캐릭터</span>
                        ) : null}
                      </span>
                    </button>
                  </article>
                )
              })}
              {rows.length > show && (
                <button
                  className="tk-new"
                  onClick={() => more((x) => ({ ...x, [column.id]: show + 80 }))}
                >
                  <ChevronDown size={14} />
                  {rows.length - show}개 더 보기
                </button>
              )}
              <button
                className={'tk-new' + (active && !over?.before ? ' before' : '')}
                onClick={() => add(column.id)}
              >
                <Plus size={14} />
                {rows.length ? '할 일 추가' : last ? '완료한 일 기록' : '여기에 추가'}
              </button>
            </div>
          </section>
        )
      })}
    </div>
  )
}

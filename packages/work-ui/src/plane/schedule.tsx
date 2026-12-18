/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. ISO calendar days, native drop handlers and pointer-captured Aibo timeline blocks.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/calendar/day-tile.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/calendar/utils.ts
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/gantt/base-gantt-root.tsx
 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight, GripVertical, Plus } from 'lucide-react'
import { usePlane } from './context.tsx'
import { day, handleSortOrder, plusDays, type Row } from './model.ts'
import { OpenRow } from './list.tsx'
import { QuickAdd } from './create.tsx'

const weekdays = ['일', '월', '화', '수', '목', '금', '토']
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
function mondayOffset(iso: string) {
  return (new Date(iso).getUTCDay() + 6) % 7
}
function month(iso: string, diff: number) {
  const value = new Date(iso.slice(0, 7) + '-01')
  value.setUTCMonth(value.getUTCMonth() + diff)
  return value.toISOString().slice(0, 10)
}
export function Calendar() {
  const { rows, canWrite, edit, project, patch, setError, selected, opt } = usePlane()
  const today = day()
  const [focus, setFocus] = useState(today)
  const [week, toggle] = useState(false)
  const [drag, setDrag] = useState<Row>()
  const [target, hover] = useState('')
  const first = week ? focus : month(focus, 0)
  const start = plusDays(first, -mondayOffset(first))
  const count = week ? 7 : Math.ceil(days(start, month(first, 1)) / 7) * 7
  const byDay = new Map<string, Row[]>()
  for (const row of rows) {
    const key = row.dueDate ?? ''
    byDay.set(key, [...(byDay.get(key) ?? []), row])
  }
  const handleDrop = (destinationDate: string) => {
    hover('')
    setDrag(undefined)
    if (!drag || drag.dueDate === destinationDate) return
    if (drag.startDate && days(drag.startDate, destinationDate) < 0) {
      setError('마감일은 시작일보다 빠를 수 없습니다.')
      return
    }
    void patch(drag, { dueDate: destinationDate })
  }
  const card = (r: Row) => (
    <div
      key={r.id}
      className="pl-event"
      data-issue={r.id}
      data-selected={selected === r.id}
      style={{ borderLeftColor: opt.states.get(r.stateId)?.color }}
      draggable={canWrite && !r.archivedAt}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', r.id)
        setDrag(r)
      }}
      onDragEnd={() => {
        hover('')
        setDrag(undefined)
      }}
    >
      <OpenRow row={r} />
    </div>
  )
  const step = (dir: number) => setFocus(week ? plusDays(focus, dir * 7) : month(focus, dir))
  return (
    <>
      <div className="pl-dates">
        <button aria-label="이전 기간" onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <strong>
          {week
            ? start + ' – ' + plusDays(start, 6).slice(5)
            : focus.slice(0, 4) + '년 ' + Number(focus.slice(5, 7)) + '월'}
        </strong>
        <button aria-label="다음 기간" onClick={() => step(1)}>
          <ChevronRight />
        </button>
        <button onClick={() => setFocus(today)}>오늘</button>
        <button onClick={() => toggle(!week)}>{week ? '월간' : '주간'}</button>
      </div>
      <div className="aw-scroll">
        {byDay.has('') && (
          <div className="pl-unscheduled">
            <small>마감일 없음</small>
            {byDay.get('')?.map(card)}
          </div>
        )}
        <div className="pl-calendar" data-week={week}>
          {Array.from({ length: 7 }, (_, i) => (
            <strong key={i}>{weekdays[(i + 1) % 7]}</strong>
          ))}
          {Array.from({ length: count }, (_, i) => {
            const iso = plusDays(start, i)
            return (
              <div
                key={iso}
                data-day={iso}
                data-over={target === iso}
                data-today={today === iso}
                data-dim={!week && iso.slice(0, 7) !== focus.slice(0, 7)}
                onDragOver={(e) => {
                  if (drag) {
                    e.preventDefault()
                    hover(iso)
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  handleDrop(iso)
                }}
              >
                <div className="pl-line">
                  <time>{Number(iso.slice(8))}</time>
                  {canWrite && project && (
                    <button
                      aria-label={iso + ' 이슈 추가'}
                      onClick={() => edit({ project, seed: { dueDate: iso } })}
                    >
                      <Plus />
                    </button>
                  )}
                </div>
                {byDay.get(iso)?.map(card)}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

type Edge = 'start' | 'end' | 'move'
type Interval = { startDate: string; dueDate: string }
function shift(base: Interval, edge: Edge, n: number) {
  const startDate = edge === 'end' ? base.startDate : plusDays(base.startDate, n)
  const dueDate = edge === 'start' ? base.dueDate : plusDays(base.dueDate, n)
  return startDate > dueDate ? base : { startDate, dueDate }
}
function GanttTrack({
  row,
  start,
  unit,
  count
}: {
  row: Row
  start: string
  unit: number
  count: number
}) {
  const { patch, canWrite, opt } = usePlane()
  const [drag, set] = useState<{ base: Interval; edge: Edge; x: number; current: Interval }>()
  const enabled = canWrite && !row.archivedAt
  const base = {
    startDate: row.startDate ?? row.dueDate ?? start,
    dueDate: row.dueDate ?? row.startDate ?? start
  }
  const value = drag?.current ?? base
  const offset = days(start, value.startDate)
  const length = days(value.startDate, value.dueDate) + 1
  const visible = offset < count && offset + length > 0
  const range = value.startDate + ' – ' + value.dueDate
  function control(edge: Edge, label: string) {
    return (
      <button
        key={edge}
        disabled={!enabled}
        data-handle={edge}
        aria-label={row.issueKey + ' ' + label}
        title={range + ' · 방향키로 조정'}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            void patch(row, shift(base, edge, e.key === 'ArrowRight' ? 1 : -1))
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          set({ base, edge, x: e.clientX, current: base })
        }}
        onPointerMove={(e) => {
          if (drag)
            set({
              ...drag,
              current: shift(drag.base, drag.edge, Math.round((e.clientX - drag.x) / unit))
            })
        }}
        onPointerCancel={() => set(undefined)}
        onPointerUp={(e) => {
          if (!drag) return
          const n = Math.round((e.clientX - drag.x) / unit)
          if (n) void patch(row, shift(drag.base, drag.edge, n))
          set(undefined)
        }}
      >
        {edge === 'move' ? row.title : null}
      </button>
    )
  }
  return (
    <div className="pl-track">
      {row.startDate || row.dueDate
        ? (visible || drag) && (
            <div
              className="pl-block"
              style={{
                left: offset * unit,
                width: length * unit,
                backgroundColor: opt.states.get(row.stateId)?.color
              }}
            >
              {control('start', '시작일 조정')}
              {control('move', '일정 이동')}
              {control('end', '마감일 조정')}
              {drag && <output>{range}</output>}
            </div>
          )
        : enabled && (
            <button
              className="pl-plan"
              onClick={(e) => {
                const d = e.detail
                  ? plusDays(
                      start,
                      Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / unit)
                    )
                  : start
                void patch(row, { startDate: d, dueDate: plusDays(d, 1) })
              }}
            >
              ＋ 일정 추가
            </button>
          )}
    </div>
  )
}
export function Gantt() {
  const { rows, view, patch, canWrite, selected } = usePlane()
  const today = day()
  const [start, set] = useState(plusDays(today, -3))
  const [unit, zoom] = useState(38)
  const [moving, move] = useState<Row>()
  const count = unit === 38 ? 35 : 63
  const reorder = view.order === 'sortOrder' && canWrite
  return (
    <>
      <div className="pl-dates">
        <button aria-label="이전 주" onClick={() => set(plusDays(start, -7))}>
          <ChevronLeft />
        </button>
        <input
          type="date"
          aria-label="간트 시작일"
          value={start}
          onChange={(e) => {
            if (e.target.value) set(e.target.value)
          }}
        />
        <button aria-label="다음 주" onClick={() => set(plusDays(start, 7))}>
          <ChevronRight />
        </button>
        <button onClick={() => set(plusDays(today, -3))}>오늘</button>
        <button onClick={() => zoom(unit === 38 ? 24 : 38)}>{unit === 38 ? '축소' : '확대'}</button>
      </div>
      <div className="aw-scroll">
        <div
          className="pl-gantt"
          style={{ '--unit': unit + 'px', '--days': count } as React.CSSProperties}
        >
          <div className="pl-scale">
            <strong>이슈</strong>
            {Array.from({ length: count }, (_, idx) => {
              const iso = plusDays(start, idx)
              return (
                <time key={iso} title={iso} data-today={iso === today}>
                  {weekdays[new Date(iso).getUTCDay()]}
                  <br />
                  {iso.slice(8)}
                </time>
              )
            })}
          </div>
          {rows.map((row) => (
            <div
              key={row.id}
              className="pl-gantt-row"
              data-issue={row.id}
              data-selected={selected === row.id}
              onDragOver={(e) => {
                if (moving) e.preventDefault()
              }}
              onDrop={(e) => {
                if (!moving || moving === row) return
                e.preventDefault()
                const after =
                  e.clientY >
                  e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2
                void patch(moving, {
                  sortOrder: handleSortOrder(
                    rows.filter((r) => r.id !== moving.id),
                    row.id,
                    after
                  )
                })
                move(undefined)
              }}
            >
              <div className="pl-gantt-name">
                {reorder && !row.archivedAt && (
                  <span
                    draggable
                    title="행 순서 변경"
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', row.id)
                      move(row)
                    }}
                    onDragEnd={() => move(undefined)}
                  >
                    <GripVertical />
                  </span>
                )}
                <OpenRow row={row} />
                {(row.startDate || row.dueDate) && (
                  <button
                    aria-label={row.issueKey + ' 일정으로 이동'}
                    onClick={(e) => {
                      e.currentTarget.closest('.aw-scroll')?.scrollTo({ left: 0 })
                      set(plusDays(row.startDate ?? row.dueDate!, -2))
                    }}
                  >
                    <ChevronRight />
                  </button>
                )}
              </div>
              <GanttTrack row={row} start={start} unit={unit} count={count} />
            </div>
          ))}
        </div>
        <QuickAdd seed={{ startDate: today, dueDate: plusDays(today, 1) }} />
      </div>
    </>
  )
}

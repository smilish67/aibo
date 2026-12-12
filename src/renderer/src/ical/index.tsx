import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarPlus, CircleAlert, FileInput, LoaderCircle, Repeat2, Search } from 'lucide-react'
import {
  calendarConflictDays,
  needsReview,
  overlap,
  type ImportEvent,
  type CalendarPreview,
  type ImportResult,
  type ImportSelection
} from '../../../shared/ical'
import { clock, dayOf, repeatLabels } from '../../../shared/schedule'
import { errorText, ipc, Modal, useDesk } from '../app'
import './ical.css'

function discard(token: string) {
  void ipc('ical:discard', { token }).catch(() => {})
}
const stamp = (ms: number, zone: string) => dayOf(ms, zone) + ' ' + clock(ms, zone)
function range(event: ImportEvent, zone: string) {
  if (event.allDay) return event.day + ' · 종일'
  return (
    stamp(event.start, zone) +
    ' – ' +
    (dayOf(event.start, zone) === dayOf(event.end, zone)
      ? clock(event.end, zone)
      : stamp(event.end, zone))
  )
}

function Review({ data, close }: { data: CalendarPreview; close: () => void }) {
  const { who, notify, go } = useDesk()
  const [filter, filterBy] = useState('all')
  const [query, search] = useState('')
  const [selected, pick] = useState(new Set<string>())
  const [allowOverlap, allow] = useState(false)
  const [reviewed, approve] = useState(false)
  const [notes, include] = useState(false)
  const [busy, saving] = useState(false)
  const [failure, fail] = useState('')
  const locked = useRef(false)
  const active = useRef(true)
  const list = useRef<HTMLDivElement>(null)
  const { items, zone } = data
  const valid = useMemo(() => items.filter((r): r is ImportEvent => r.kind === 'event'), [items])
  const names = useMemo(() => new Map(valid.map((e) => [e.id, e.title])), [valid])
  const chosen = valid.filter((e) => selected.has(e.id))
  const conflicts = chosen.filter((e) => overlap(e, selected)).length
  const review = chosen.some((e) => needsReview(e, zone))
  const hasNotes = chosen.some((e) => e.notes)
  const blocked = busy || !selected.size || (review && !reviewed) || (!!conflicts && !allowOverlap)
  const visible = items.filter((e) => {
    if (filter === 'selected' && !selected.has(e.id)) return false
    if (filter === 'excluded' && e.kind === 'event') return false
    if (filter === 'overlap' && (e.kind !== 'event' || !overlap(e))) return false
    if (filter === 'repeat' && (e.kind !== 'event' || e.repeat === 'none')) return false
    return (e.title + ' ' + (e.kind === 'event' ? e.day : ''))
      .toLowerCase()
      .includes(query.toLowerCase().trim())
  })
  const free = visible.filter((e) => e.kind === 'event' && !overlap(e) && !selected.has(e.id))
  function change(next: Set<string>) {
    pick(next)
    allow(false)
    approve(false)
    include(false)
    fail('')
  }
  useEffect(() => {
    active.current = true
    const timer = window.setTimeout(
      () => {
        if (!locked.current) {
          close()
          notify('미리보기를 연 지 10분이 지나 닫았어요. 파일을 다시 선택해 주세요.')
        }
      },
      Math.max(0, data.expires - Date.now())
    )
    return () => {
      active.current = false
      clearTimeout(timer)
    }
  }, [data])
  useEffect(() => {
    list.current?.scrollTo({ top: 0 })
  }, [query, filter])
  async function commit() {
    if (locked.current || blocked) return
    locked.current = true
    saving(true)
    fail('')
    try {
      const request: ImportSelection = {
        token: data.token,
        selected: [...selected],
        allowOverlap,
        reviewed,
        notes: notes && hasNotes,
        approved: true
      }
      const result = await ipc<ImportResult>('ical:commit', request)
      if (!active.current) return
      close()
      notify('새 일정 ' + result.saved + '건을 저장했어요.')
      go('calendar', { day: result.day })
    } catch (e) {
      if (active.current) fail(errorText(e))
    } finally {
      locked.current = false
      if (active.current) saving(false)
    }
  }

  return (
    <Modal
      wide
      className="ics-review"
      title="가져올 일정 확인"
      onClose={() => {
        if (!locked.current) close()
      }}
      actions={
        <>
          <span className="ics-meter" aria-live="polite">
            선택 {selected.size}건{conflicts ? ' · 겹침 ' + conflicts + '건' : ''}
          </span>
          <button className="subtle" disabled={busy} onClick={close}>
            {valid.length ? '취소' : '확인'}
          </button>
          {!!valid.length && (
            <button className="primary" disabled={blocked} onClick={() => void commit()}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <CalendarPlus size={16} />}
              선택한 일정 저장
            </button>
          )}
        </>
      }
    >
      <div className="ics-summary">
        <strong>
          {who.name}의 일정 · {zone} 기준
        </strong>
        <p>
          전체 {items.length}건 · 가져오기 가능 {valid.length}건 · 중복{' '}
          {items.filter((e) => e.kind === 'duplicate').length}건 · 제외{' '}
          {items.filter((e) => e.kind === 'invalid').length}건
        </p>
        <p className="hint">
          원본은 그대로 두고 이 기기에 새 일정으로 저장해요. 알림은 끄고 초대와 첨부는 제외해요.
        </p>
      </div>
      <div className="ics-tools">
        <label className="ics-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="일정 파일에서 찾기"
            placeholder="제목이나 날짜"
            maxLength={120}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select
          aria-label="일정 파일 필터"
          value={filter}
          onChange={(e) => filterBy(e.target.value)}
        >
          <option value="all">전체 {items.length}건</option>
          <option value="selected">선택한 일정</option>
          <option value="repeat">반복 일정</option>
          <option value="overlap">시간 겹침</option>
          <option value="excluded">제외한 일정</option>
        </select>
      </div>
      {!!valid.length && (
        <div className="between wrap ics-pick">
          <button
            className="link-button"
            disabled={!free.length || busy}
            onClick={() => change(new Set([...selected, ...free.map((x) => x.id)]))}
          >
            표시된 일정 중 겹침 없는 {free.length}건 선택
          </button>
          <button
            className="link-button"
            disabled={!selected.size || busy}
            onClick={() => change(new Set())}
          >
            모두 해제
          </button>
        </div>
      )}
      <div role="list" aria-label="일정 파일 미리보기" className="ics-items" ref={list}>
        {visible.map((e) => {
          if (e.kind !== 'event')
            return (
              <div key={e.id} className="ics-excluded" role="listitem">
                <span>{e.kind === 'duplicate' ? '중복' : '제외'}</span>
                <div>
                  <strong>{e.title}</strong>
                  <p>
                    {e.line}행 · {e.reason}
                  </p>
                </div>
              </div>
            )
          return (
            <div
              key={e.id}
              role="listitem"
              className={'ics-choice' + (selected.has(e.id) ? ' checked' : '')}
            >
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  aria-label={e.title + ' 선택'}
                  checked={selected.has(e.id)}
                  onChange={(ev) => {
                    const next = new Set(selected)
                    if (ev.target.checked) next.add(e.id)
                    else next.delete(e.id)
                    change(next)
                  }}
                />
                <span className="ics-event">
                  <b>{e.title}</b>
                  <span>{range(e, zone)}</span>
                  {!e.allDay && e.zone !== zone && (
                    <span>
                      원본 · {e.zone} {e.day} {e.time}
                    </span>
                  )}
                  {e.repeat !== 'none' && (
                    <span className="ics-recurs">
                      <Repeat2 size={13} /> {repeatLabels[e.repeat]} ·{' '}
                      {e.until ? e.until + '까지' : '종료일 없음'}
                      {e.allDay ? '' : ' · ' + e.zone}
                    </span>
                  )}
                  {e.guidance.map((n) => (
                    <span className="ics-attention" key={n}>
                      {n}
                    </span>
                  ))}
                  {e.existing > 0 && (
                    <span className="ics-attention">
                      <CircleAlert size={13} /> 기존 일정 {e.existing}건과 겹쳐요.
                      {e.firstOverlap !== undefined ? ' ' + stamp(e.firstOverlap, zone) : ''}
                    </span>
                  )}
                  {e.related.length > 0 && (
                    <span className="ics-attention">
                      파일 안에서 ‘{names.get(e.related[0])}’
                      {e.related.length > 1 ? ' 외 ' + (e.related.length - 1) + '건' : ''}과 겹쳐요.
                    </span>
                  )}
                </span>
              </label>
              {e.skipped.length > 0 && (
                <details>
                  <summary>반복에서 제외한 날짜 {e.skipped.length}개</summary>
                  {e.skipped.join(', ')}
                </details>
              )}
              {e.notes && (
                <details>
                  <summary>장소와 설명 미리보기</summary>
                  <p>{e.notes}</p>
                </details>
              )}
            </div>
          )
        })}
        {!visible.length && <p className="empty">이 조건에 맞는 일정이 없어요.</p>}
      </div>
      {valid.length > 0 && (
        <div className="ics-confirm">
          <p className="hint">
            종일·완료 일정은 제외하고, 반복은 시작일부터 {calendarConflictDays}일 뒤까지 겹침을
            확인해요. 진행 중이면 오늘부터도 확인해요.
          </p>
          {hasNotes && (
            <label>
              <input
                type="checkbox"
                checked={notes}
                disabled={busy}
                onChange={(e) => include(e.target.checked)}
              />
              선택한 일정의 장소와 설명도 저장할게요.
            </label>
          )}
          {review && (
            <label>
              <input
                type="checkbox"
                checked={reviewed}
                disabled={busy}
                onChange={(e) => approve(e.target.checked)}
              />
              시간대와 반복 조건, 안내 사항을 확인했어요.
            </label>
          )}
          {conflicts > 0 && (
            <label>
              <input
                type="checkbox"
                checked={allowOverlap}
                disabled={busy}
                onChange={(e) => allow(e.target.checked)}
              />
              시간이 겹치는 일정도 함께 저장할게요.
            </label>
          )}
        </div>
      )}
      {failure && (
        <p className="error-note" role="alert">
          {failure}
        </p>
      )}
    </Modal>
  )
}

export function ImportCalendar() {
  const { state, who, notify } = useDesk()
  const [preview, view] = useState<CalendarPreview>()
  const [busy, opening] = useState(false)
  const token = useRef('')
  const owner = who.id
  const zone = state.settings.timezone
  function end() {
    const saved = token.current
    token.current = ''
    if (saved) discard(saved)
  }
  function close() {
    end()
    view(undefined)
    opening(false)
  }
  useEffect(() => {
    view(undefined)
    opening(false)
    return () => end()
  }, [owner, zone])
  async function choose() {
    if (token.current) return
    if (!who.tools.includes('schedule')) {
      notify('이 캐릭터의 일정 도구를 먼저 켜 주세요.')
      return
    }
    const id = crypto.randomUUID()
    token.current = id
    opening(true)
    try {
      const data = await ipc<CalendarPreview | null>('ical:pick', { owner, token: id })
      if (token.current !== id) return
      if (data) view(data)
      else token.current = ''
    } catch (e) {
      if (token.current === id) {
        end()
        notify(errorText(e))
      }
    } finally {
      if (token.current === id || !token.current) opening(false)
    }
  }
  return (
    <>
      <button
        className="icon-button"
        aria-label="일정 가져오기"
        title="일정 가져오기 (.ics)"
        disabled={busy || !!preview}
        onClick={() => void choose()}
      >
        {busy ? <LoaderCircle size={17} className="spin" /> : <FileInput size={17} />}
      </button>
      {preview &&
        preview.owner === owner &&
        preview.zone === zone &&
        createPortal(<Review data={preview} close={close} />, document.body)}
    </>
  )
}

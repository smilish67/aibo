import { useState } from 'react'
import { ArrowRight, CalendarClock, Check, RefreshCw, Search } from 'lucide-react'
import {
  overlaps,
  sekaiBatch,
  sekaiState,
  type SekaiChoice,
  type SekaiPreview,
  type SekaiRow
} from '../../../shared/sekai'
import { normalizeTask } from '../../../shared/tasks'
import { Modal } from '../app'

const statuses = {
  new: '',
  resume: '저장된 할 일에서 이어서 마무리',
  saved: '이미 가져온 티켓',
  duplicate: '같은 제목과 마감일이 있는 할 일',
  changed: '원본이나 기존 사본이 변경되어 제외'
}
const canChoose = (r: SekaiRow) => r.status === 'new' || r.status === 'resume'
type Selection = Record<string, boolean>
function check(rows: SekaiRow[], options: Selection) {
  const times: SekaiRow[] = []
  const names = new Set<string>()
  for (const row of rows) {
    const id = normalizeTask(row.title) + '\n' + row.due
    if (names.has(id)) return '제목과 마감일이 같은 할 일은 하나만 골라 주세요.'
    names.add(id)
    if (!options[row.key]) continue
    if (times.some((r) => overlaps(row, r)))
      return '선택한 시간이 겹쳐요. 겹치는 일정 중 하나를 해제해 주세요.'
    times.push(row)
  }
  return ''
}

type Props = {
  preview: SekaiPreview
  saving: boolean
  onCancel: () => void
  onRefresh: () => void
  onApply: (rows: SekaiChoice[]) => void
}

export function Review({ preview: p, saving, onCancel, onApply, onRefresh }: Props) {
  const [review, setReview] = useState(false)
  const [term, search] = useState('')
  const [count, show] = useState(60)
  const [all, showAll] = useState(false)
  const [options, setOptions] = useState<Selection>({})
  const chosen = p.rows.filter((r) => r.key in options)
  const available = p.rows.filter(canChoose)
  const omitted = p.rows.length - available.length
  const filtered = (all || !available.length ? p.rows : available).filter((row) =>
    normalizeTask(row.title).includes(normalizeTask(term))
  )
  const visible = review ? chosen : filtered.slice(0, count)
  const selectable = visible.filter(canChoose)
  const active = selectable.length > 0 && selectable.every((row) => row.key in options)
  const timed = chosen.filter((r) => r.slot && !r.slot.blocked)
  const included = timed.filter((r) => options[r.key]).length
  const adding = chosen.filter((r) => r.status === 'new').length
  const issue = check(chosen, options)
  const full = chosen.length >= sekaiBatch
  const details =
    '할 일 ' +
    adding +
    '개 · 일정 ' +
    included +
    '개' +
    (adding < chosen.length ? ' · 이어서 ' + (chosen.length - adding) + '개' : '')
  function toggle(rows: SekaiRow[], value: boolean) {
    const next = { ...options }
    for (const row of rows) {
      if (!value) delete next[row.key]
      else if (!(row.key in next) && Object.keys(next).length < sekaiBatch) next[row.key] = false
    }
    setOptions(next)
  }
  function setSchedule(rows: SekaiRow[], include: boolean) {
    const next = { ...options }
    for (const row of rows) next[row.key] = include
    setOptions(next)
  }
  function confirm() {
    if (!chosen.length || issue || saving) return
    onApply(chosen.map((row) => ({ key: row.key, schedule: options[row.key] })))
  }
  return (
    <Modal
      key={review ? 'confirm' : 'select'}
      wide
      title={review ? '아이보에 저장할 사본' : '개인 티켓 선택'}
      className="sk-review"
      onClose={() => {
        if (!saving) onCancel()
      }}
      actions={
        <>
          <div className="sk-totals" role="status">
            {issue ? (
              <b className="sk-error">{issue}</b>
            ) : (
              <>
                <strong>{details}</strong>
                {!review && (
                  <span>
                    {chosen.length}개 선택 · 한 번에 {sekaiBatch}개까지
                  </span>
                )}
              </>
            )}
          </div>
          <button
            className="light"
            disabled={saving}
            onClick={() => (review ? setReview(false) : onCancel())}
          >
            {review ? '선택 수정' : '취소'}
          </button>
          {review ? (
            <button
              className="primary"
              disabled={saving || !!issue || !chosen.length}
              onClick={confirm}
            >
              <Check size={16} />
              {saving ? '저장 중…' : '확인한 사본 저장'}
            </button>
          ) : (
            <button
              className="primary"
              disabled={!chosen.length || !!issue}
              onClick={() => setReview(true)}
            >
              선택 검토
              <ArrowRight size={15} />
            </button>
          )}
        </>
      }
    >
      <div className="sk-dest">
        <div>
          <span>{p.source === 'local' ? '세카이' : '개인 JSON'}</span>
          <ArrowRight size={16} />
          <strong>{p.board}</strong>
          <span>담당</span>
          <b>{p.assignee}</b>
        </div>
        <p>
          {p.zone === 'Asia/Seoul' ? '서울 시간' : '서울 → ' + p.zone + ' 시각'} · 마감일은 원래
          날짜 유지 · 알림 없음
        </p>
      </div>
      {review ? (
        <p className="sk-instruction">
          저장 전에{' '}
          {p.source === 'local'
            ? '같은 세카이 주소에서 목록을 다시 읽고'
            : '선택한 파일을 다시 읽고'}{' '}
          변경 여부를 확인해요. 할 일에 연결할 일정은 아래에 표시된 것만 추가해요.
        </p>
      ) : (
        <>
          <div className="sk-tools">
            <label>
              <Search size={16} />
              <input
                type="search"
                aria-label="티켓 제목 검색"
                value={term}
                placeholder="티켓 제목 검색"
                onChange={(e) => {
                  search(e.target.value)
                  show(60)
                }}
              />
            </label>
            <button className="subtle" onClick={onRefresh}>
              <RefreshCw size={14} />
              {p.source === 'local' ? '다시 불러오기' : '파일 다시 선택'}
            </button>
          </div>
          <div className="sk-stats">
            <strong>선택 가능 {available.length}개</strong>
            {omitted > 0 && available.length > 0 && (
              <label>
                <input type="checkbox" checked={all} onChange={(e) => showAll(e.target.checked)} />
                중복·변경 {omitted}개 보기
              </label>
            )}
            {p.excluded > 0 && <span>연결·형식·링크 등 {p.excluded}개 제외</span>}
          </div>
          {!!available.length && (
            <div className="sk-bulk">
              <button
                className="link-button"
                disabled={!selectable.length || (!active && full)}
                onClick={() => toggle(selectable, !active)}
              >
                {active ? '목록 선택 해제' : '보이는 항목 선택'}
              </button>
              {!!timed.length && (
                <button
                  className="link-button"
                  onClick={() => setSchedule(timed, included !== timed.length)}
                >
                  {included === timed.length ? '선택한 일정 해제' : '선택한 시간도 추가'}
                </button>
              )}
              {!!chosen.length && (
                <button className="link-button sk-clear" onClick={() => setOptions({})}>
                  모두 해제
                </button>
              )}
            </div>
          )}
        </>
      )}
      <div className="sk-list">
        {!visible.length && (
          <p className="sk-empty">
            {term ? '검색한 제목이 없어요.' : '가져올 개인 티켓이 없어요.'}
          </p>
        )}
        {visible.map((row) => {
          const selected = row.key in options
          const locked = !canChoose(row)
          const slot = row.slot
          return (
            <article
              key={row.key}
              className={(selected ? 'is-selected ' : '') + (locked ? 'is-locked' : '')}
            >
              <label className="sk-task">
                {!review && (
                  <input
                    type="checkbox"
                    aria-label={row.title + ' 선택'}
                    checked={selected}
                    disabled={locked || (!selected && full)}
                    onChange={(e) => toggle([row], e.target.checked)}
                  />
                )}
                <span>
                  <strong>{row.title}</strong>
                  <span className="sk-meta">
                    <span>
                      {sekaiState[row.state]}
                      {sekaiState[row.state] !== row.column && (
                        <>
                          {' '}
                          <ArrowRight size={12} /> {row.column}
                        </>
                      )}
                    </span>
                    <span>{row.due ? '마감 ' + row.due : '마감 없음'}</span>
                    {statuses[row.status] && <b>{statuses[row.status]}</b>}
                  </span>
                </span>
              </label>
              {slot && (!review || options[row.key]) && (
                <label className="sk-slot">
                  {review ? (
                    <CalendarClock size={15} />
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={row.title + ' 일정 추가'}
                      disabled={!selected || !!slot.blocked}
                      checked={selected && options[row.key]}
                      onChange={(e) => setSchedule([row], e.target.checked)}
                    />
                  )}
                  <span>
                    {options[row.key] ? '일정 추가' : '시간 배정'} ·{' '}
                    <span className="sk-original">{slot.original}</span>
                    {slot.local !== slot.original && (
                      <span className="sk-local"> → {slot.local}</span>
                    )}
                    {!locked && slot.blocked && (
                      <span className="sk-blocked">할 일만 가능 · {slot.blocked}</span>
                    )}
                  </span>
                </label>
              )}
              {review && slot && !options[row.key] && (
                <span className="sk-only">일정은 추가하지 않음</span>
              )}
            </article>
          )
        })}
      </div>
      {!review && filtered.length > count && (
        <button className="subtle" onClick={() => show((value) => value + 60)}>
          다음 항목 보기 ({filtered.length - count}개 남음)
        </button>
      )}
      {!review && (
        <p className="sk-fine">
          각 할 일을 먼저 고르고, 필요한 시간만 따로 체크하세요. 5분이 지나거나 목록을 다시 불러오면
          선택이 초기화돼요.
        </p>
      )}
    </Modal>
  )
}

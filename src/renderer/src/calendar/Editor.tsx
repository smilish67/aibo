import { useState } from 'react'
import { AlertTriangle, Check, Trash2 } from 'lucide-react'
import { Modal, useAction, useDesk, ipc, type Sheet, errorText } from '../app'
import {
  blankEvent,
  calendarColors,
  conflictKey,
  formatWhen,
  prettyDay,
  repeatLabels,
  type EventDraft,
  type Occurrence
} from '../../../shared/schedule'
export function TimeZones({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const list = [
    ...new Set([
      value,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      'Asia/Seoul',
      'UTC',
      'America/New_York',
      'Europe/London',
      'Asia/Tokyo',
      ...Intl.supportedValuesOf('timeZone')
    ])
  ]
  return (
    <select aria-label="시간대" value={value} onChange={(e) => onChange(e.target.value)}>
      {list.map((z) => (
        <option key={z} value={z}>
          {z.replaceAll('_', ' ')}
        </option>
      ))}
    </select>
  )
}
export function EventEditor({ sheet }: { sheet: Extract<Sheet, { type: 'event' }> }) {
  const { state, who, close, notify, go } = useDesk()
  const { busy, act } = useAction()
  const e = sheet.event,
    zone = state.settings.timezone
  const canSplit = e && e.repeat !== 'none' && sheet.day
  const [single, setSingle] = useState(sheet.single ?? !!canSplit)
  const [draft, set] = useState<EventDraft>(() => {
    if (sheet.draft)
      return {
        ...sheet.draft,
        ...(e && canSplit && single ? { repeat: 'none', until: undefined } : {})
      } as EventDraft
    if (!e) return blankEvent(who.id, zone, sheet.day, sheet.time)
    return canSplit && single ? { ...e, day: sheet.day!, repeat: 'none', until: undefined } : e
  })
  const [conflicts, setConflicts] = useState<Occurrence[]>([])
  const [error, setError] = useState('')
  const [remove, setRemove] = useState(false)
  const change = (p: Partial<EventDraft>) => {
    set((d) => ({ ...d, ...p }))
    setConflicts([])
    setError('')
    setRemove(false)
  }
  const submit = () =>
    act(async () => {
      try {
        setError('')
        if (e && remove) {
          await ipc('calendar:delete', { id: e.id, rev: e.rev, day: sheet.day ?? e.day, single })
          close()
          notify('일정을 삭제했어요.')
          return
        }
        const args = {
          draft: {
            ...draft,
            time: draft.allDay ? '00:00' : draft.time,
            until: draft.repeat === 'none' ? undefined : draft.until
          },
          conflicts: conflictKey(conflicts)
        }
        const result = sheet.proposal
          ? await ipc('chat:decide', { ...args, id: sheet.proposal, accept: true })
          : await ipc('calendar:save', {
              ...args,
              id: e?.id,
              rev: e?.rev,
              single: single ? sheet.day : undefined
            })
        if (result.conflicts?.length) {
          setConflicts(result.conflicts)
          return
        }
        close()
        notify(e ? '일정을 수정했어요.' : '일정을 추가했어요.', {
          label: '달력 보기',
          do: () => go('calendar', { day: draft.day })
        })
      } catch (err) {
        setError(errorText(err))
      }
    })
  return (
    <Modal
      title={e ? '일정 수정' : '새 일정'}
      wide
      actions={
        <>
          {e && (
            <button
              className="light danger"
              disabled={busy}
              onClick={() => {
                setRemove(!remove)
                setConflicts([])
              }}
            >
              <Trash2 size={15} />
              {remove ? '삭제 취소' : '삭제'}
            </button>
          )}
          <div className="grow" />
          <button className="subtle" onClick={close}>
            취소
          </button>
          <button
            className={'primary ' + (remove ? 'danger' : '')}
            onClick={submit}
            disabled={busy || (!remove && (!draft.title.trim() || !draft.day))}
          >
            {remove
              ? '삭제 확인'
              : conflicts.length
                ? '겹쳐도 저장'
                : e
                  ? '변경 저장'
                  : '일정 추가'}
          </button>
        </>
      }
    >
      {draft.taskId && (
        <div className="between">
          <p className="fine">티켓과 연결된 작업 시간이에요. 마감은 그대로 두어요.</p>
          <button className="link-button" onClick={() => go('tasks', { tab: draft.taskId })}>
            할 일 열기
          </button>
        </div>
      )}
      {canSplit && (
        <div className="segment">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              aria-pressed={single === v}
              onClick={() => {
                setSingle(v)
                change({
                  day: v ? sheet.day! : e.day,
                  repeat: v ? 'none' : e.repeat,
                  until: v ? undefined : e.until
                })
              }}
            >
              {v ? '이 일정만' : '반복 일정 전체'}
            </button>
          ))}
        </div>
      )}
      <div className="fields">
        <label className="full">
          일정 이름
          <input
            autoComplete="off"
            data-focus
            placeholder="무슨 일이 있나요?"
            maxLength={120}
            value={draft.title}
            onChange={(ev) => change({ title: ev.target.value })}
            onKeyDown={(ev) => {
              if (
                ev.key === 'Enter' &&
                !ev.nativeEvent.isComposing &&
                draft.title.trim() &&
                !conflicts.length &&
                !remove
              )
                submit()
            }}
          />
        </label>
        <label>
          시작일
          <input
            type="date"
            value={draft.day}
            onChange={(ev) => change({ day: ev.target.value })}
          />
        </label>
        <label>
          담당 캐릭터
          <select
            value={draft.owner}
            disabled={!!sheet.proposal}
            onChange={(ev) => change({ owner: ev.target.value })}
          >
            {state.profiles
              .filter((p) => !p.archived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <div className="field">
          <span className="between">
            시작 시각
            <label style={{ flexDirection: 'row', alignItems: 'center', fontSize: 12 }}>
              <input
                type="checkbox"
                checked={draft.allDay}
                onChange={(ev) =>
                  change({ allDay: ev.target.checked, reminder: ev.target.checked ? 0 : 10 })
                }
              />
              종일
            </label>
          </span>
          <input
            aria-label="시작 시각"
            type="time"
            value={draft.time}
            disabled={draft.allDay}
            onChange={(ev) => change({ time: ev.target.value })}
          />
        </div>
        <label>
          소요 시간(분)
          <input
            type="number"
            min={1}
            max={10080}
            value={draft.duration || ''}
            disabled={draft.allDay}
            onChange={(ev) => change({ duration: +ev.target.value })}
          />
        </label>
        <label>
          반복
          <select
            disabled={single}
            value={draft.repeat}
            onChange={(ev) => change({ repeat: ev.target.value as EventDraft['repeat'] })}
          >
            {Object.entries(repeatLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          반복 종료일
          <input
            type="date"
            value={draft.until ?? ''}
            min={draft.day}
            disabled={draft.repeat === 'none'}
            onChange={(ev) => change({ until: ev.target.value || undefined })}
          />
        </label>
        <label>
          알림
          <select value={draft.reminder} onChange={(ev) => change({ reminder: +ev.target.value })}>
            {[-1, 0, 5, 10, 15, 30, 60, 1440].map((n) => (
              <option key={n} value={n}>
                {n === -1
                  ? '알림 끄기'
                  : n === 0
                    ? draft.allDay
                      ? '당일 오전 9시'
                      : '시작할 때'
                    : n === 1440
                      ? '하루 전'
                      : n + '분 전'}
              </option>
            ))}
          </select>
        </label>
        <label>
          시간대
          <TimeZones value={draft.zone} onChange={(zone) => change({ zone })} />
        </label>
        <label className="full">
          메모
          <textarea
            rows={2}
            value={draft.notes}
            maxLength={8000}
            onChange={(ev) => change({ notes: ev.target.value })}
            placeholder="장소나 준비할 것"
          />
        </label>
        <div className="row full">
          {calendarColors.map((c, i) => (
            <button
              key={c}
              title={['귤색', '청록', '보라', '파랑', '황토', '분홍'][i]}
              aria-pressed={draft.color === i}
              onClick={() => change({ color: i })}
              style={{ width: 25, height: 25, borderRadius: '50%', background: c, color: 'white' }}
            >
              {draft.color === i && <Check size={17} />}
            </button>
          ))}
        </div>
      </div>
      {remove && (
        <p className="error-note">
          {single ? '이 날짜의 일정만' : e?.repeat === 'none' ? '이 일정을' : '반복 일정을 모두'}{' '}
          삭제할까요? 삭제하면 되돌릴 수 없어요.
        </p>
      )}
      {!!conflicts.length && (
        <div className="conflicts">
          <strong>
            <AlertTriangle size={16} /> 겹치는 일정이 {conflicts.length}개 있어요.
          </strong>
          {conflicts.slice(0, 5).map((o) => (
            <p key={o.key}>
              {prettyDay(o.localDay)} · {formatWhen(o, zone)} · {o.event.title}
            </p>
          ))}
          {draft.repeat !== 'none' && <p>반복 일정은 시작 후 93일까지 확인해요.</p>}
        </div>
      )}
      {error && (
        <div className="error-note" role="alert">
          {error}
        </div>
      )}
    </Modal>
  )
}

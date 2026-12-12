import { useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  CalendarPlus,
  Check,
  ChevronRight,
  MessageCircle,
  Plus,
  Trash2,
  UsersRound,
  X
} from 'lucide-react'
import { dayOf, prettyDay, shift } from '../../../shared/schedule'
import {
  taskPriorities,
  priorityLabels,
  type TaskDraft,
  type TaskItem,
  type TaskWorkspace
} from '../../../shared/tasks'
import { errorText, ipc, Modal, useAction, useDesk } from '../app'
import { Badge } from '../character/Character'
import { collaborationDraft, ref, scheduleDraft, taskText } from './model'

export type EditTask = { draft: TaskDraft; original?: TaskItem; source?: string }
export function TaskEditor({
  space,
  edit,
  close,
  saved
}: {
  space: TaskWorkspace
  edit: EditTask
  close: () => void
  saved: (board: string, text: string) => void
}) {
  const { state, who, open, now, insert } = useDesk()
  const { act, busy } = useAction()
  const { original } = edit
  const [d, set] = useState(edit.draft)
  const [prompt, ask] = useState<'discard' | 'delete'>()
  const [error, fail] = useState('')
  const checks = useRef<HTMLDivElement>(null)
  const errorBox = useRef<HTMLDivElement>(null)
  const selected = space.boards.find((b) => b.id === d.board)
  const participants = state.profiles.filter((p) => !p.archived)
  const assignee = participants.find((p) => p.id === d.assignee)
  const zone = state.settings.timezone
  const today = dayOf(now, zone)
  const fromArchive = original?.archived
  const dirty = JSON.stringify(d) !== JSON.stringify(edit.draft)
  const change = (fields: Partial<TaskDraft>) => {
    set((current) => ({ ...current, ...fields }))
    fail('')
    ask(undefined)
  }
  const cancel = () => {
    if (busy) return
    if (dirty) {
      ask('discard')
      return
    }
    close()
  }
  const schedule = who.tools.includes('schedule')
    ? state.schedule.filter((e) => e.taskId === original?.id && !!original)
    : []
  const submit = (op: 'save' | 'archive' | 'delete') =>
    act(async () => {
      try {
        if (op === 'save') {
          const task = await ipc<TaskItem>('tasks:save', {
            draft: d,
            original: original && ref(original)
          })
          saved(task.board, original ? '할 일을 수정했어요.' : '할 일을 추가했어요.')
        } else if (original) {
          if (op === 'archive')
            await ipc('tasks:archive', { ...ref(original), archived: !fromArchive })
          else await ipc('tasks:delete', { ...ref(original), approved: true })
          saved(
            original.board,
            op === 'archive'
              ? fromArchive
                ? '할 일을 복원했어요.'
                : '할 일을 보관했어요.'
              : '할 일을 삭제했어요.'
          )
        }
      } catch (e) {
        fail(errorText(e))
        requestAnimationFrame(() => errorBox.current?.scrollIntoView({ block: 'nearest' }))
      }
    })
  function addCheck() {
    if (d.checks.length >= 40) return
    const next = d.checks.length
    change({ checks: [...d.checks, { text: '', done: false }] })
    requestAnimationFrame(() =>
      checks.current?.querySelectorAll<HTMLInputElement>('input[type=text]')[next]?.focus()
    )
  }
  const ready = !busy && !!d.title.trim() && !!selected && d.checks.every((c) => c.text.trim())
  const links = original && selected && !fromArchive && !dirty
  const connect = (kind: 'chat' | 'event' | 'team') => {
    if (!links || !original || !selected) return
    close()
    if (kind === 'chat')
      insert({ text: '이 할 일을 어떻게 진행하면 좋을까요?\n\n' + taskText(original, selected) })
    if (kind === 'event')
      open({
        type: 'event',
        draft: scheduleDraft(
          original,
          selected,
          assignee?.tools.includes('schedule') ? assignee.id : who.id,
          zone,
          now
        )
      })
    if (kind === 'team') {
      const members =
        assignee && assignee.id !== who.id && assignee.tools.includes('team')
          ? [who.id, assignee.id]
          : undefined
      open({
        type: 'job',
        draft: { ...collaborationDraft(original, selected, zone, now), members }
      })
    }
  }
  return (
    <Modal
      title={fromArchive ? '보관한 할 일' : original ? '할 일 편집' : '새 할 일'}
      className="tk-dialog"
      wide
      onClose={cancel}
      actions={
        prompt ? (
          <>
            <span className="tk-prompt">
              {prompt === 'delete'
                ? '할 일을 영구 삭제할까요? 연결한 일정은 남아요.'
                : '저장하지 않은 변경을 버릴까요?'}
            </span>
            <button className="subtle" disabled={busy} onClick={() => ask(undefined)}>
              돌아가기
            </button>
            <button
              className="primary danger"
              disabled={busy}
              onClick={() => (prompt === 'delete' ? submit('delete') : close())}
            >
              {prompt === 'delete' ? '영구 삭제' : '버리기'}
            </button>
          </>
        ) : (
          <>
            {original &&
              (fromArchive ? (
                <button className="light danger" disabled={busy} onClick={() => ask('delete')}>
                  <Trash2 size={15} />
                  삭제
                </button>
              ) : (
                <button
                  className="light"
                  disabled={busy || dirty}
                  onClick={() => submit('archive')}
                >
                  <Archive size={15} />
                  보관
                </button>
              ))}
            <span className="grow" />
            <button className="subtle" disabled={busy} onClick={cancel}>
              {fromArchive ? '닫기' : '취소'}
            </button>
            {fromArchive ? (
              <button className="primary" disabled={busy} onClick={() => submit('archive')}>
                <ArchiveRestore size={15} />
                복원
              </button>
            ) : (
              <button className="primary" disabled={!ready} onClick={() => submit('save')}>
                <Check size={15} />
                {original ? '변경 저장' : '추가하기'}
              </button>
            )}
          </>
        )
      }
    >
      {edit.source && (
        <p className="hint">
          {edit.source}에서 로컬 할 일로 복사합니다. 이후에는 각각 별도로 관리해요.
        </p>
      )}
      <fieldset
        disabled={busy || fromArchive}
        className="tk-edit"
        onKeyDown={(e) => {
          if (
            (e.ctrlKey || e.metaKey) &&
            e.key === 'Enter' &&
            !e.nativeEvent.isComposing &&
            !fromArchive &&
            ready &&
            !prompt
          ) {
            e.preventDefault()
            submit('save')
          }
        }}
      >
        <label className="field">
          제목
          <input
            data-focus
            value={d.title}
            placeholder="어떤 일을 같이 할까요?"
            maxLength={255}
            onChange={(e) => change({ title: e.target.value })}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                !e.ctrlKey &&
                !e.metaKey &&
                ready &&
                !prompt &&
                !original
              ) {
                e.preventDefault()
                submit('save')
              }
            }}
          />
        </label>
        <div className="fields">
          <label>
            프로젝트
            <select
              aria-label="프로젝트"
              value={d.board}
              onChange={(e) => {
                const b = space.boards.find((b) => b.id === e.target.value)!
                const finished = selected?.columns.at(-1)?.id === d.column
                change({ board: b.id, column: (finished ? b.columns.at(-1)! : b.columns[0]).id })
              }}
            >
              {space.boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            상태
            <select
              aria-label="상태"
              value={d.column}
              onChange={(e) => change({ column: e.target.value })}
            >
              {selected?.columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            담당 캐릭터
            <span className="row">
              {assignee && <Badge size={30} who={assignee} />}
              <select
                aria-label="담당 캐릭터"
                value={d.assignee ?? ''}
                onChange={(e) => change({ assignee: e.target.value || undefined })}
              >
                <option value="">미지정</option>
                {!assignee && d.assignee && <option value={d.assignee}>이전 캐릭터</option>}
                {participants.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label>
            우선순위
            <select
              aria-label="우선순위"
              value={d.priority}
              onChange={(e) => change({ priority: e.target.value as TaskDraft['priority'] })}
            >
              {taskPriorities.map((p) => (
                <option key={p} value={p}>
                  {priorityLabels[p]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="tk-due-row">
          <label className="field grow">
            마감일
            <input
              type="date"
              value={d.due ?? ''}
              onChange={(e) => change({ due: e.target.value || undefined })}
            />
          </label>
          {!fromArchive && (
            <div className="row">
              {[today, shift(today, 1)].map((date, i) => (
                <button
                  className="subtle"
                  key={date}
                  aria-pressed={d.due === date}
                  onClick={() => change({ due: date })}
                >
                  {i ? '내일' : '오늘'}
                </button>
              ))}
              <button
                className="light"
                disabled={!d.due}
                onClick={() => change({ due: undefined })}
              >
                지우기
              </button>
            </div>
          )}
        </div>
        <label className="field">
          메모
          <textarea
            rows={3}
            maxLength={6000}
            placeholder="기억할 내용이나 준비물을 남겨 주세요."
            value={d.notes}
            onChange={(e) => change({ notes: e.target.value })}
          />
        </label>
        <div className="tk-checklist" ref={checks}>
          <div className="between">
            <b>
              체크리스트{' '}
              {d.checks.length > 0 && (
                <small>
                  {d.checks.filter((c) => c.done).length} / {d.checks.length}
                </small>
              )}
            </b>
            {!fromArchive && (
              <button className="link-button" disabled={d.checks.length >= 40} onClick={addCheck}>
                <Plus size={15} />
                항목 추가
              </button>
            )}
          </div>
          {d.checks.map((c, i) => (
            <div key={i} className="row">
              <input
                aria-label={i + 1 + '번 항목 완료'}
                type="checkbox"
                checked={c.done}
                onChange={(e) =>
                  change({
                    checks: d.checks.map((old, j) =>
                      i === j ? { ...c, done: e.target.checked } : old
                    )
                  })
                }
              />
              <input
                type="text"
                className="grow"
                value={c.text}
                maxLength={180}
                aria-label={i + 1 + '번 항목'}
                placeholder="작은 단계로 나눠 보세요."
                onChange={(e) =>
                  change({
                    checks: d.checks.map((old, j) =>
                      i === j ? { ...c, text: e.target.value } : old
                    )
                  })
                }
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.nativeEvent.isComposing &&
                    c.text.trim()
                  ) {
                    e.preventDefault()
                    addCheck()
                  }
                }}
              />
              {!fromArchive && (
                <button
                  className="icon-button"
                  aria-label={i + 1 + '번 항목 삭제'}
                  onClick={() => change({ checks: d.checks.filter((_, j) => i !== j) })}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          ))}
        </div>
      </fieldset>
      {original && !fromArchive && (
        <div className="tk-links">
          <div className="row wrap">
            <button className="subtle" disabled={busy || !links} onClick={() => connect('chat')}>
              <MessageCircle size={15} />
              대화에 넣기
            </button>
            {who.tools.includes('schedule') && (
              <button className="subtle" disabled={busy || !links} onClick={() => connect('event')}>
                <CalendarPlus size={15} />
                시간 잡기
              </button>
            )}
            {who.tools.includes('team') && (
              <button className="subtle" disabled={busy || !links} onClick={() => connect('team')}>
                <UsersRound size={15} />
                협업 요청
              </button>
            )}
          </div>
          <p className="hint">
            {dirty
              ? '바뀐 내용을 저장한 뒤 연결할 수 있어요.'
              : who.name +
                '의 대화, 일정, 협업에 초안을 열어요. 마감일은 그대로 두고 직접 확인한 뒤 진행해요.'}
          </p>
          {schedule.map((e) => (
            <button
              className="tk-event"
              key={e.id}
              disabled={busy || dirty}
              onClick={() => {
                close()
                open({ type: 'event', event: e })
              }}
            >
              <span className="clip">
                {prettyDay(e.day, true)} · {e.title}
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      )}
      {error && (
        <div ref={errorBox} className="error-note" role="alert">
          {error}
        </div>
      )}
    </Modal>
  )
}

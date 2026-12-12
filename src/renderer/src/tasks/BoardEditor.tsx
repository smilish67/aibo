import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, CheckCircle2, Plus, Trash2, X } from 'lucide-react'
import {
  newTaskColumns,
  taskColors,
  type TaskBoard,
  type TaskWorkspace
} from '../../../shared/tasks'
import { errorText, ipc, Modal, useAction } from '../app'
import { ref } from './model'

export function BoardEditor({
  board,
  space,
  close,
  done
}: {
  board?: TaskBoard
  space: TaskWorkspace
  close: () => void
  done: (w: TaskWorkspace) => void
}) {
  const { act, busy } = useAction()
  const [name, rename] = useState(board?.name ?? '')
  const [color, paint] = useState(board?.color ?? space.boards.length % taskColors.length)
  const [columns, edit] = useState(() => board?.columns ?? newTaskColumns())
  const [error, fail] = useState('')
  const [remove, ask] = useState(false)
  function move(index: number, delta: number) {
    const copy = columns.slice()
    copy.splice(index + delta, 0, ...copy.splice(index, 1))
    edit(copy)
  }
  const save = () =>
    act(async () => {
      try {
        const next =
          remove && board
            ? await ipc<TaskWorkspace>('tasks:boardRemove', ref(board))
            : await ipc<TaskWorkspace>('tasks:boardSave', {
                original: board && ref(board),
                name,
                color,
                columns
              })
        done(next)
      } catch (e) {
        fail(errorText(e))
      }
    })
  const valid = name.trim() && columns.every((c) => c.name.trim())
  const closeIfReady = () => {
    if (!busy) close()
  }
  return (
    <Modal
      title={board ? '프로젝트 편집' : '새 프로젝트'}
      className="tk-dialog"
      onClose={closeIfReady}
      actions={
        <>
          {board && space.boards.length > 1 && !remove && (
            <button
              className="light danger"
              disabled={busy || !!space.tasks.length}
              title="보관한 할 일까지 모두 옮겨야 삭제할 수 있어요."
              onClick={() => ask(true)}
            >
              <Trash2 size={15} />
              삭제
            </button>
          )}
          <span className="grow" />
          <button
            className="subtle"
            disabled={busy}
            onClick={() => (remove ? ask(false) : closeIfReady())}
          >
            취소
          </button>
          <button
            className={'primary' + (remove ? ' danger' : '')}
            disabled={busy || (!remove && !valid)}
            onClick={save}
          >
            {remove ? '프로젝트 삭제' : board ? '변경 저장' : '만들기'}
          </button>
        </>
      }
    >
      {remove ? (
        <p className="error-note">‘{board?.name}’ 프로젝트를 삭제할까요? 되돌릴 수 없어요.</p>
      ) : (
        <>
          <label className="field">
            프로젝트 이름
            <input
              autoComplete="off"
              data-focus
              maxLength={48}
              value={name}
              onChange={(e) => rename(e.target.value)}
              placeholder="예를 들면, 첫 그림책 만들기"
            />
          </label>
          <div className="row wrap tk-colors">
            {taskColors.map((c, i) => (
              <button
                key={c}
                aria-label={['귤색', '초록', '보라', '파랑', '노랑', '분홍'][i]}
                aria-pressed={i === color}
                onClick={() => paint(i)}
                style={{ background: c }}
              >
                {i === color && <Check size={17} />}
              </button>
            ))}
          </div>
          <div className="between">
            <b>보드 열</b>
            <button
              className="link-button"
              disabled={columns.length >= 10}
              onClick={() => {
                const next = columns.slice()
                next.splice(-1, 0, { id: crypto.randomUUID(), name: '' })
                edit(next)
              }}
            >
              <Plus size={16} />열 추가
            </button>
          </div>
          <div className="tk-column-edit">
            {columns.map((c, i) => {
              const last = i === columns.length - 1
              const count = board && space.tasks.filter((t) => t.column === c.id).length
              return (
                <div className="row" key={c.id}>
                  <input
                    className="grow"
                    maxLength={24}
                    aria-label={last ? '완료 열 이름' : i + 1 + '번째 열 이름'}
                    placeholder="열 이름"
                    value={c.name}
                    onChange={(e) =>
                      edit(columns.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))
                    }
                  />
                  {last ? (
                    <span className="tk-final">
                      <CheckCircle2 size={16} />
                      완료 열
                    </span>
                  ) : (
                    <>
                      <button
                        className="icon-button"
                        disabled={i === 0}
                        aria-label={c.name + ' 앞으로'}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        className="icon-button"
                        disabled={i >= columns.length - 2}
                        aria-label={c.name + ' 뒤로'}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                      <button
                        className="icon-button"
                        disabled={!!count || columns.length <= 2}
                        title={
                          count ? '이 열에 남은 할 일 ' + count + '개를 먼저 옮겨 주세요.' : ''
                        }
                        aria-label={c.name + ' 열 삭제'}
                        onClick={() => edit(columns.filter((x) => x.id !== c.id))}
                      >
                        <X size={15} />
                      </button>
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <p className="hint">
            마지막 열은 이름을 바꿔도 완료로 처리해요. 열을 삭제하려면 보관한 항목까지 모두 옮겨
            주세요.
          </p>
        </>
      )}
      {error && (
        <div role="alert" className="error-note">
          {error}
        </div>
      )}
    </Modal>
  )
}

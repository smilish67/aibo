import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Undo2,
  WandSparkles,
  X
} from 'lucide-react'
import {
  ROOM_VERSION_LIMIT,
  type RoomFile,
  type RoomGroupSuggestion,
  type RoomGroupPlan,
  type RoomGroupMove
} from '../../../shared/workroom'
import { fileRef, errorText } from './view-model'
import './organization.css'

interface Props {
  assistantName: string
  characterId: string
  selected: RoomFile[]
  groups: string[]
  close: () => void
  onChanged: (files: RoomFile[]) => void
}
type Draft = RoomGroupSuggestion & { target: string; include: boolean }
type Stage = 'choose' | 'preview' | 'applied' | 'restored'
const PAGE_SIZE = 30
function full(item: Draft) {
  return item.file.revision > ROOM_VERSION_LIMIT - 2
}
function different(item: Draft) {
  return item.target.trim().normalize('NFC') !== item.file.group
}
function movable(item: Draft) {
  return different(item) && !full(item)
}
function valid(item: Draft) {
  const name = item.target.trim()
  return (
    !!name &&
    name !== '.' &&
    name !== '..' &&
    !/[/\\\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name)
  )
}

function Movement({ move, restored }: { move: RoomGroupMove; restored: boolean }) {
  const before = restored ? move.toName : move.name,
    after = restored ? move.name : move.toName
  const from = restored ? move.toGroup : move.group,
    to = restored ? move.group : move.toGroup
  const revision = move.revision + (restored ? 1 : 0)
  return (
    <li>
      <div>
        <span>
          {from} · v{revision}
        </span>
        <b>{before}</b>
      </div>
      <ArrowRight size={16} aria-hidden />
      <div>
        <span>
          {to} · v{revision + 1}
        </span>
        <b>{after}</b>
      </div>
    </li>
  )
}

export function OrganizeDialog({
  assistantName,
  characterId,
  selected,
  groups,
  close,
  onChanged
}: Props) {
  const ref = useRef<HTMLDialogElement>(null),
    list = useRef<HTMLUListElement>(null)
  const heading = useId(),
    options = useId()
  const [draft, setDraft] = useState<Draft[] | null>(null)
  const [page, setPage] = useState(0)
  const [stage, setStage] = useState<Stage>('choose')
  const [plan, setPlan] = useState<RoomGroupPlan | null>(null)
  const [failure, setFailure] = useState('')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const alive = useRef(true)
  const chosen = draft?.filter((item) => item.include && movable(item)) ?? []
  const invalid = chosen.some((item) => !valid(item))
  const allChosen = !!chosen.length && !draft?.some((item) => movable(item) && !item.include)
  const pages = Math.ceil((draft?.length ?? 0) / PAGE_SIZE)
  const projects = new Set(plan?.moves.map((move) => move.toGroup)).size
  const renames = plan?.moves.filter((move) => move.toName !== move.name).length ?? 0
  const done = stage === 'applied' || stage === 'restored'

  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    alive.current = true
    return () => {
      alive.current = false
      dialog.close()
    }
  }, [])
  useEffect(() => {
    let active = true
    window.aibo
      .invoke<RoomGroupSuggestion[]>('files:suggestGroups', {
        characterId,
        files: selected.length ? selected.map(fileRef) : undefined
      })
      .then((result) => {
        if (active)
          setDraft(result.map((item) => ({ ...item, target: item.suggested, include: true })))
      })
      .catch((error) => {
        if (active) setFailure(errorText(error))
      })
    return () => {
      active = false
    }
  }, [characterId, selected])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [page, stage])

  function update(item: Draft, change: Partial<Pick<Draft, 'include' | 'target'>>) {
    setDraft(
      (prev) => prev?.map((entry) => (entry === item ? { ...entry, ...change } : entry)) ?? null
    )
    setFailure('')
  }
  function cancel() {
    if (!lock.current) close()
  }
  async function advance() {
    if (lock.current || stage === 'restored') return
    lock.current = true
    setPending(true)
    setFailure('')
    try {
      if (stage === 'choose') {
        if (!chosen.length || invalid) return
        const result = await window.aibo.invoke<RoomGroupPlan>('files:previewGroups', {
          characterId,
          files: chosen.map(({ file, target }) => ({
            id: file.id,
            revision: file.revision,
            toGroup: target
          }))
        })
        if (!alive.current) return
        setPlan(result)
        setStage('preview')
      } else if (plan) {
        const undo = stage === 'applied'
        const result = await window.aibo.invoke<RoomFile[]>(
          undo ? 'files:undoGroups' : 'files:applyGroups',
          {
            characterId,
            ...plan,
            confirmed: true
          }
        )
        if (!alive.current) return
        onChanged(result)
        setStage(undo ? 'restored' : 'applied')
      }
    } catch (error) {
      if (alive.current) setFailure(errorText(error))
    } finally {
      lock.current = false
      if (alive.current) setPending(false)
    }
  }

  return (
    <dialog
      className="wr-dialog wr-organizer"
      ref={ref}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="wr-organizer-inner" aria-busy={pending}>
        <header>
          <h3 id={heading}>
            {done ? <CheckCircle2 size={19} /> : <WandSparkles size={19} />}
            {stage === 'choose'
              ? assistantName + '의 정리 제안'
              : stage === 'preview'
                ? '정리할 파일 확인'
                : stage === 'restored'
                  ? '정리를 되돌렸어요'
                  : '파일을 정리했어요'}
          </h3>
          <button type="button" aria-label="닫기" disabled={pending} onClick={cancel}>
            <X size={17} />
          </button>
        </header>
        {stage === 'choose' && (
          <>
            <p className="wr-organizer-info">
              파일 이름과 형식으로 이 기기에서 분류했어요. 파일 내용이나 경로를 외부로 보내지
              않아요.
            </p>
            {!draft && !failure && <p role="status">정리할 파일을 살펴보고 있어요…</p>}
            {draft?.length === 0 && (
              <p>받은 파일이 비어 있어요. 보관함에서 정리할 파일을 직접 선택할 수도 있어요.</p>
            )}
            {draft && draft.length > 0 && (
              <>
                <div className="wr-organizer-count">
                  <strong>
                    {selected.length ? '선택 파일' : '받은 파일 전체'} {draft.length}개
                  </strong>
                  <button
                    disabled={pending || !draft.some(movable)}
                    onClick={() => {
                      setDraft(draft.map((item) => ({ ...item, include: !allChosen })))
                      setFailure('')
                    }}
                  >
                    {allChosen ? '전체 해제' : '전체 선택'}
                  </button>
                  {pages > 1 && (
                    <div>
                      <button
                        disabled={page <= 0 || pending}
                        aria-label="이전 목록"
                        onClick={() => setPage(page - 1)}
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span>
                        {page + 1} / {pages}
                      </span>
                      <button
                        disabled={page >= pages - 1 || pending}
                        aria-label="다음 목록"
                        onClick={() => setPage(page + 1)}
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  )}
                </div>
                <datalist id={options}>
                  {Array.from(new Set([...groups, ...draft.map((item) => item.suggested)])).map(
                    (group) => (
                      <option key={group} value={group} />
                    )
                  )}
                </datalist>
                <ul className="wr-organizer-list" ref={list}>
                  {draft.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((item) => {
                    const { file, include, target, suggested, reason } = item
                    const selected = include && movable(item)
                    return (
                      <li key={file.id} data-selected={selected}>
                        <label>
                          <input
                            type="checkbox"
                            disabled={pending || !movable(item)}
                            checked={selected}
                            aria-label={file.name + ' 정리'}
                            onChange={(e) => update(item, { include: e.target.checked })}
                          />
                          <div>
                            <b>{file.name}</b>
                            <span>
                              {file.group} · v{file.revision}
                            </span>
                          </div>
                        </label>
                        <ArrowRight size={16} aria-hidden />
                        <div>
                          <input
                            list={options}
                            type="text"
                            maxLength={70}
                            value={target}
                            placeholder="이동할 프로젝트"
                            aria-label={file.name + '의 새 프로젝트'}
                            disabled={pending || full(item)}
                            aria-invalid={selected && !valid(item)}
                            onChange={(e) => update(item, { target: e.target.value })}
                          />
                          <span>
                            {full(item) ? (
                              '버전이 가득 찼어요'
                            ) : !different(item) ? (
                              '현재 프로젝트 유지'
                            ) : target === suggested ? (
                              reason
                            ) : (
                              <button
                                type="button"
                                className="wr-original"
                                disabled={pending}
                                onClick={() => update(item, { target: suggested })}
                              >
                                제안으로 복원 · {suggested}
                              </button>
                            )}
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </>
        )}
        {plan && stage !== 'choose' && (
          <>
            <p role="status" className="wr-organizer-info">
              {stage === 'preview'
                ? '선택한 ' +
                  plan.moves.length +
                  '개 파일을 프로젝트 ' +
                  projects +
                  '곳으로 옮겨요. ' +
                  (renames ? '같은 이름이 겹쳐 ' + renames + '개에 번호를 붙여요. ' : '') +
                  '원본과 보관함의 이전 버전은 그대로 남아요.'
                : stage === 'applied'
                  ? '파일 ' +
                    plan.moves.length +
                    '개의 프로젝트를 변경했어요. 이 창을 닫은 뒤에는 각 파일의 버전에서 복원할 수 있어요.'
                  : '파일 ' +
                    plan.moves.length +
                    '개의 이전 이름과 프로젝트를 새 버전으로 복원했어요.'}
            </p>
            <ul ref={list} className="wr-organizer-list wr-organizer-review">
              {plan.moves.map((move) => (
                <Movement key={move.id} move={move} restored={stage === 'restored'} />
              ))}
            </ul>
          </>
        )}
        {(invalid || failure) && (
          <p role="alert" className="wr-error">
            {invalid ? '프로젝트 이름을 경로 없이 입력해 주세요.' : failure}
          </p>
        )}
        <footer>
          {stage === 'preview' && (
            <button
              disabled={pending}
              onClick={() => {
                setFailure('')
                setStage('choose')
                setPlan(null)
              }}
            >
              수정
            </button>
          )}
          {stage === 'applied' && (
            <button disabled={pending} onClick={() => void advance()}>
              <Undo2 size={16} />
              정리 되돌리기
            </button>
          )}
          <button disabled={pending} className={done ? 'wr-primary' : ''} onClick={cancel}>
            {done ? '완료' : '취소'}
          </button>
          {stage === 'choose' && !!draft?.length && (
            <button
              className="wr-primary"
              disabled={pending || !chosen.length || invalid}
              onClick={() => void advance()}
            >
              {chosen.length}개 미리보기
            </button>
          )}
          {stage === 'preview' && plan && (
            <button className="wr-primary" disabled={pending} onClick={() => void advance()}>
              {plan.moves.length}개 정리하기
            </button>
          )}
        </footer>
      </div>
    </dialog>
  )
}

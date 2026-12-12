import { useEffect, useRef, useState } from 'react'
import { Check, LockKeyhole, Star } from 'lucide-react'
import {
  KNOWLEDGE_BODY,
  KNOWLEDGE_TITLE,
  noteKinds,
  noteStates,
  type LocalNote,
  type NoteDraft,
  type NoteKind,
  type NoteState
} from '../../../shared/knowledge'
import { Modal } from '../app'
import { call, contents, Failure, noteRef, Reading, useRequest } from './common'

export type EditIntent = { draft: NoteDraft; original?: LocalNote }
interface Props {
  change: EditIntent
  projects: string[]
  close: () => void
  saved: (note: LocalNote) => void
}
export function Editor({ change: { draft: initial, original }, projects, close, saved }: Props) {
  const [draft, update] = useState<NoteDraft>(initial)
  const [discard, confirmDiscard] = useState(false)
  const [preview, show] = useState(false)
  const [copy, offerCopy] = useState(false)
  const { busy, issue, run, mounted } = useRequest()
  const patch = (data: Partial<NoteDraft>) => update((old) => ({ ...old, ...data }))
  const dirty = JSON.stringify(contents(initial)) !== JSON.stringify(contents(draft))
  const reason = draft.kind === 'decision'
  const source = ['evidence', 'bookmark'].includes(draft.kind)
  const required = [
    !draft.title.trim() && '제목',
    !draft.body.trim() && '본문',
    reason && !draft.reason.trim() && '결정 이유',
    source && !draft.source.trim() && '출처'
  ].filter(Boolean)
  const valid =
    !!draft.title.trim() &&
    !!draft.body.trim() &&
    draft.title.length <= KNOWLEDGE_TITLE &&
    draft.body.length <= KNOWLEDGE_BODY &&
    (!reason || !!draft.reason.trim()) &&
    (!source || !!draft.source.trim())
  const submit = (asCopy = false) => {
    if (!valid || busy || discard) return
    void run(async () => {
      try {
        const note = await call<LocalNote>('save', {
          ...(!asCopy && original ? noteRef(original) : {}),
          draft
        })
        if (mounted.current) saved(note)
      } catch (error) {
        if (original && mounted.current) offerCopy(true)
        throw error
      }
    })
  }
  const saveKey = useRef(submit)
  saveKey.current = submit
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        !event.isComposing &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault()
        event.stopPropagation()
        saveKey.current()
      }
    }
    window.addEventListener('keydown', handle, true)
    return () => window.removeEventListener('keydown', handle, true)
  }, [])
  const cancel = () => {
    if (!busy) {
      if (discard) confirmDiscard(false)
      else if (dirty) confirmDiscard(true)
      else close()
    }
  }
  return (
    <Modal
      title={original ? '노트 편집' : '새 노트'}
      onClose={cancel}
      wide
      className="ks-modal ks-editor"
      actions={
        discard ? (
          <>
            <strong>쓰던 내용을 버릴까요?</strong>
            <button className="subtle" onClick={cancel}>
              계속 쓰기
            </button>
            <button className="primary danger" onClick={close}>
              버리고 닫기
            </button>
          </>
        ) : (
          <>
            {!valid && (
              <span className="fine grow" role="status">
                {required.length
                  ? required.join(', ') + ' 입력 필요'
                  : '본문을 36,000자 이내로 줄여 주세요.'}
              </span>
            )}
            {copy && (
              <button className="subtle" disabled={busy || !valid} onClick={() => submit(true)}>
                새 노트로 보관
              </button>
            )}
            <button className="light" disabled={busy} onClick={cancel}>
              취소
            </button>
            <button
              className="primary"
              disabled={busy || !valid || (!!original && !dirty)}
              onClick={() => submit()}
            >
              <Check size={16} />
              노트 저장
            </button>
          </>
        )
      }
    >
      <fieldset className="ks-form" disabled={busy || discard}>
        <div className="row">
          <input
            data-focus
            value={draft.title}
            className="ks-title grow"
            aria-label="노트 제목"
            placeholder="제목을 적어 주세요"
            maxLength={KNOWLEDGE_TITLE}
            onChange={(e) => patch({ title: e.target.value })}
          />
          <button
            type="button"
            className="icon-button ks-star"
            aria-pressed={draft.pinned}
            aria-label="즐겨찾기"
            onClick={() => patch({ pinned: !draft.pinned })}
          >
            <Star size={18} fill={draft.pinned ? 'currentColor' : 'none'} />
          </button>
        </div>
        <div className="ks-editor-line">
          <label className="field">
            프로젝트
            <input
              value={draft.project}
              maxLength={70}
              list="ks-projects"
              placeholder="비우면 개인 노트"
              onChange={(e) => patch({ project: e.target.value })}
            />
          </label>
          <datalist id="ks-projects">
            {projects.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <label className="field">
            분류
            <select
              value={draft.kind}
              onChange={(e) => {
                const kind = e.target.value as NoteKind
                patch({ kind, state: kind === 'memory' ? 'inferred' : 'unsure' })
              }}
            >
              {Object.entries(noteKinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            확인 상태
            <select
              value={draft.state}
              onChange={(e) => patch({ state: e.target.value as NoteState })}
            >
              {Object.entries(noteStates).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {draft.kind === 'memory' && (
          <p className="hint">
            기억은 당시 상황에 따라 달라질 수 있어요. 여기에 적은 내용으로 캐릭터의 기억이나
            Honcho를 바꾸지 않아요.
          </p>
        )}
        <div>
          <div className="between">
            <strong>본문</strong>
            <button type="button" className="link-button" onClick={() => show(!preview)}>
              {preview ? '계속 편집' : '미리보기'}
            </button>
          </div>
          {preview ? (
            <div className="ks-preview">
              <Reading body={draft.body} />
            </div>
          ) : (
            <textarea
              className="ks-body-input"
              aria-label="노트 본문"
              value={draft.body}
              rows={7}
              maxLength={KNOWLEDGE_BODY}
              placeholder="나중에 다시 찾고 싶은 내용을 적으세요. Markdown 형식도 사용할 수 있어요."
              onChange={(e) => patch({ body: e.target.value })}
            />
          )}
          <div className="between fine">
            <span>Ctrl 또는 ⌘ + S 저장</span>
            <span className={draft.body.length > KNOWLEDGE_BODY ? 'danger' : ''}>
              {draft.body.length.toLocaleString('ko-KR')} / 36,000
            </span>
          </div>
        </div>
        <div className="fields">
          <label className="field">
            {reason ? '결정 이유 · 필수' : '이유와 맥락'}
            <textarea
              rows={2}
              maxLength={3000}
              value={draft.reason}
              placeholder="다른 안과 비교해 선택한 이유"
              onChange={(e) => patch({ reason: e.target.value })}
            />
          </label>
          <label className="field">
            {source ? '출처 · 필수' : '출처'}
            <textarea
              rows={2}
              maxLength={3000}
              value={draft.source}
              placeholder="문서명, 주소, 대화 날짜 등"
              onChange={(e) => patch({ source: e.target.value })}
            />
          </label>
        </div>
        <div>
          <label className="ks-check">
            <input
              type="checkbox"
              checked={draft.private}
              onChange={(e) => patch({ private: e.target.checked })}
            />
            <LockKeyhole size={14} />
            서재에서만 보기
          </label>
          <p className="hint">
            {draft.private
              ? '통합 검색과 비서 요약에서 제외해요.'
              : '이 기기의 통합 검색과 비서 요약에서 찾을 수 있어요.'}{' '}
            Makara에는 자동으로 올리지 않아요.
          </p>
        </div>
      </fieldset>
      <Failure text={issue} />
    </Modal>
  )
}

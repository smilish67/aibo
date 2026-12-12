import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { ROOM_TEXT_LIMIT, type RoomFile } from '../../../shared/workroom'
import { errorText, fileRef, fileSize, type FileDialogState, type ActionResult } from './view-model'

interface Props {
  characterId: string
  modal: FileDialogState
  groups: string[]
  close: () => void
  done: (result: ActionResult) => void
}

const titles = {
  create: '새 메모',
  edit: '파일 편집',
  organize: '프로젝트 정리',
  restore: '이전 버전 복원',
  trash: '휴지통으로 이동',
  purge: '영구 삭제',
  exportGroup: '프로젝트 내보내기'
}
const labels = {
  create: '메모 저장',
  edit: '새 버전 저장',
  organize: '적용',
  restore: '복원',
  trash: '이동',
  purge: '영구 삭제',
  exportGroup: '저장 위치 선택'
}

export function FileDialog({ characterId, modal, groups, close, done }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const groupOptions = useId()
  const writing = modal.kind === 'create' || modal.kind === 'edit'
  const editingMetadata = modal.kind === 'create' || modal.kind === 'organize'
  const firstFile =
    modal.kind === 'create' || modal.kind === 'exportGroup'
      ? null
      : modal.kind === 'organize'
        ? modal.files[0]
        : modal.file
  const multiple = modal.kind === 'organize' && modal.files.length > 1
  const startName = firstFile?.name ?? ''
  const startGroup =
    modal.kind === 'create' || modal.kind === 'exportGroup'
      ? modal.group
      : modal.kind === 'organize' && modal.files.some((f) => f.group !== firstFile?.group)
        ? ''
        : (firstFile?.group ?? '')
  const startText = modal.kind === 'edit' ? modal.text.replace(/\r\n?/g, '\n') : ''
  const [name, setName] = useState(startName)
  const [group, setGroup] = useState(startGroup)
  const [text, setText] = useState(startText)
  const [failure, setFailure] = useState('')
  const [discard, setDiscard] = useState(false)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const changed =
    modal.kind !== 'exportGroup' &&
    (text !== startText || name !== startName || group !== startGroup)
  const exporting = modal.kind === 'exportGroup' ? modal.files.filter((f) => f.group === group) : []
  const destroying = modal.kind === 'purge' || modal.kind === 'trash'
  const canConfirm =
    (modal.kind !== 'exportGroup' || exporting.length > 0) &&
    (!editingMetadata || (!!group.trim() && (multiple || !!name.trim()))) &&
    (!writing || text.length <= ROOM_TEXT_LIMIT) &&
    (modal.kind !== 'edit' || changed)

  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-initial]')?.focus()
    return () => dialog.close()
  }, [])

  function cancel() {
    if (lock.current) return
    if (discard) setDiscard(false)
    else if (changed) setDiscard(true)
    else close()
  }

  async function submit(copy = false) {
    if (lock.current || discard || (!canConfirm && !copy)) return
    setFailure('')
    setPending(true)
    lock.current = true
    try {
      let op: string = modal.kind
      let args: Record<string, unknown>
      switch (modal.kind) {
        case 'create':
          args = { name, group, text }
          break
        case 'edit':
          if (copy) {
            op = 'create'
            args = { name: modal.file.name, group: modal.file.group, text }
          } else args = { ...fileRef(modal.file), text }
          break
        case 'organize':
          if (multiple) {
            op = 'organizeBatch'
            args = { files: modal.files.map(fileRef), group }
          } else args = { ...fileRef(modal.files[0]), name, group }
          break
        case 'restore':
          args = { ...fileRef(modal.file), version: modal.version.revision }
          break
        case 'exportGroup': {
          const result = await window.aibo.invoke<{
            canceled: boolean
            count: number
            folder: string
          }>('files:exportGroup', {
            characterId,
            group,
            files: exporting.map(fileRef),
            confirmed: true
          })
          if (!result.canceled)
            done({
              op,
              files: [],
              notice: result.folder + ' 폴더에 사본 ' + result.count + '개를 저장했어요.'
            })
          return
        }
        case 'trash':
        case 'purge':
          args = { ...fileRef(modal.file), confirmed: true }
          break
      }
      const result = await window.aibo.invoke<RoomFile | RoomFile[] | { removed: true }>(
        'files:' + op,
        { characterId, ...args }
      )
      done({ op, files: Array.isArray(result) ? result : 'removed' in result ? [] : [result] })
    } catch (error) {
      setFailure(errorText(error))
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  function confirm(event: FormEvent) {
    event.preventDefault()
    void submit()
  }

  return (
    <dialog
      ref={ref}
      className={'wr-dialog' + (writing ? ' wr-writing' : '')}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault()
        cancel()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (writing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          void submit()
        }
      }}
    >
      <form onSubmit={confirm}>
        <header>
          <h3 id={heading}>{titles[modal.kind]}</h3>
          <button type="button" aria-label="닫기" disabled={pending} onClick={cancel}>
            <X size={17} />
          </button>
        </header>
        {modal.kind === 'edit' && (
          <p className="wr-filename">
            {modal.file.name} · 버전 {modal.file.revision}
          </p>
        )}
        {modal.kind === 'exportGroup' && (
          <>
            <label>
              프로젝트
              <select
                data-initial
                value={group}
                disabled={pending}
                onChange={(e) => setGroup(e.target.value)}
              >
                {Array.from(new Set(modal.files.map((file) => file.group)))
                  .sort()
                  .map((item) => (
                    <option key={item}>{item}</option>
                  ))}
              </select>
            </label>
            <p>
              이 프로젝트의 파일 전체를 새 폴더에 복사해요. 기존 폴더와 이름이 겹치면 번호를 붙여요.
            </p>
            <details>
              <summary>
                파일 {exporting.length}개 ·{' '}
                {fileSize(exporting.reduce((total, file) => total + file.size, 0))}
              </summary>
              <ul>
                {exporting.map((file) => (
                  <li key={file.id}>
                    {file.name} · 버전 {file.revision}
                  </li>
                ))}
              </ul>
            </details>
            {exporting.some((file) => file.kind === 'other') && (
              <p>지원하지 않는 형식은 이름 끝에 .보관을 붙여요.</p>
            )}
          </>
        )}
        {multiple && (
          <details>
            <summary>파일 {modal.files.length}개 이동</summary>
            <ul>
              {modal.files.map((file) => (
                <li key={file.id}>
                  {file.group} / {file.name}
                </li>
              ))}
            </ul>
          </details>
        )}
        {editingMetadata && (
          <div className="wr-fields">
            {!multiple && (
              <label>
                파일 이름
                <input
                  data-initial
                  required
                  maxLength={200}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="메모 이름"
                  disabled={pending}
                />
              </label>
            )}
            <label>
              프로젝트
              <input
                data-initial={multiple ? true : undefined}
                required
                maxLength={70}
                list={groupOptions}
                value={group}
                placeholder="고르거나 새 이름 입력"
                onChange={(e) => setGroup(e.target.value)}
                disabled={pending}
              />
            </label>
            <datalist id={groupOptions}>
              {groups.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </div>
        )}
        {modal.kind === 'create' && <p>확장자를 생략하면 마크다운(.md)으로 저장해요.</p>}
        {modal.kind === 'organize' && (
          <p>같은 이름이 있으면 파일명에 번호를 붙여 둘 다 보관해요.</p>
        )}
        {writing && (
          <>
            <textarea
              aria-label="본문"
              data-initial={modal.kind === 'edit' ? true : undefined}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="메모를 작성하거나 필요한 글을 붙여 넣으세요."
              disabled={pending}
              spellCheck={false}
            />
            <p className={text.length > ROOM_TEXT_LIMIT ? 'wr-error' : ''}>
              {text.length.toLocaleString('ko-KR')} / 36,000자
            </p>
          </>
        )}
        {modal.kind === 'trash' && (
          <p>
            <strong>{modal.file.name}</strong> 사본을 휴지통으로 옮길까요? 가져온 원본은 그대로
            두고, 이 사본과 이전 버전은 언제든 복구할 수 있어요.
          </p>
        )}
        {modal.kind === 'purge' && (
          <p>
            <strong>{modal.file.name}</strong> 사본과 이 파일의 모든 버전을 삭제할까요? 삭제한
            내용은 복구할 수 없어요.
          </p>
        )}
        {modal.kind === 'restore' && (
          <p>
            버전 {modal.version.revision}의 내용과 이름, 프로젝트를 복원해요.
            <strong>
              {' '}
              {modal.version.group} / {modal.version.name}
            </strong>
            을 새 버전으로 추가하고 현재 버전 {modal.file.revision}도 보관해요.
          </p>
        )}
        {failure && (
          <p className="wr-error" role="alert">
            {failure}
          </p>
        )}
        {discard ? (
          <footer>
            <strong>변경한 내용을 버릴까요?</strong>
            <button type="button" onClick={cancel}>
              계속 편집
            </button>
            <button type="button" className="wr-danger" onClick={close}>
              버리고 닫기
            </button>
          </footer>
        ) : (
          <footer>
            {modal.kind === 'edit' && failure && (
              <button
                type="button"
                disabled={pending || text.length > ROOM_TEXT_LIMIT}
                onClick={() => void submit(true)}
              >
                새 사본으로 저장
              </button>
            )}
            <button
              type="button"
              data-initial={destroying || modal.kind === 'restore' ? true : undefined}
              disabled={pending}
              onClick={cancel}
            >
              취소
            </button>
            <button
              type="submit"
              className={destroying ? 'wr-danger' : 'wr-primary'}
              disabled={!canConfirm || pending}
            >
              {pending ? '처리 중…' : labels[modal.kind]}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  )
}

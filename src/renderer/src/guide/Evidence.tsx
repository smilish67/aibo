import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpenCheck,
  Check,
  FilePlus2,
  FolderPlus,
  Layers3,
  MessagesSquare,
  UsersRound,
  X
} from 'lucide-react'
import {
  canCite,
  evidenceLimit,
  type EvidenceItem,
  type EvidencePreview,
  type EvidenceResult
} from '../../../shared/evidence'
import { sources, type Hit } from '../../../shared/guide'
import { Modal, errorText, ipc, useAction, useDesk } from '../app'
import './evidence.css'

type Selected = { key: string; hit: Hit; item: EvidenceItem }
const keyOf = (h: Hit) => JSON.stringify([h.source, h.id, h.message])
export function useEvidence() {
  const { who, state, notify, close, open, insert, go } = useDesk()
  const { busy, act } = useAction()
  const [entries, choose] = useState<Selected[]>([])
  const [review, show] = useState<EvidencePreview>()
  const [error, fail] = useState('')
  const canCollect = who.tools.includes('files')
  const owner = who.id
  const key = JSON.stringify([owner, who.rev, state.activeChat])
  const active = useRef<string | undefined>(key)
  useEffect(() => {
    active.current = key
    choose([])
    show(undefined)
    fail('')
    return () => {
      active.current = undefined
    }
  }, [key])
  function toggle(hit: Hit, query: string) {
    if (busy || !canCollect || !canCite(hit)) return
    fail('')
    const row = keyOf(hit)
    if (entries.some((e) => e.key === row)) {
      choose(entries.filter((e) => e.key !== row))
      return
    }
    if (entries.length >= evidenceLimit) {
      fail('한 번에 ' + evidenceLimit + '개까지 묶을 수 있어요.')
      return
    }
    const { id, source, message } = hit
    choose([...entries, { key: row, hit, item: { source, id, message, query: query.trim() } }])
  }
  const prepare = () =>
    act(async () => {
      fail('')
      try {
        const data = await ipc<EvidencePreview>('evidence:prepare', {
          owner,
          items: entries.map((e) => e.item)
        })
        if (active.current === key) show(data)
      } catch (e) {
        if (active.current === key) fail(errorText(e))
      }
    })
  const save = (target: 'files' | 'chat' | 'team') =>
    act(async () => {
      if (!review) return
      fail('')
      try {
        const { file } = await ipc<EvidenceResult>('evidence:save', {
          owner,
          token: review.token,
          approved: true
        })
        if (active.current !== key) return
        close()
        if (target === 'chat') {
          insert({ files: [file] })
          notify('보관함에 저장했어요. 첨부한 자료를 확인하고 궁금한 점을 적어 주세요.')
        } else if (target === 'team') {
          open({ type: 'job', draft: { owner, chatId: state.activeChat, files: [file] } })
        } else {
          notify('보관함의 참고 자료에 모아 뒀어요.', {
            label: '보관함 열기',
            do: () => go('files')
          })
        }
      } catch (e) {
        if (active.current === key) fail(errorText(e))
      }
    })
  const back = () => {
    if (!busy) {
      fail('')
      show(undefined)
    }
  }
  const changes =
    review?.hits.flatMap((hit, index) => {
      const original = entries[index]?.hit
      if (
        !original ||
        original.title !== hit.title ||
        original.file?.revision !== hit.file?.revision ||
        (hit.source !== 'files' && original.excerpt !== hit.excerpt)
      )
        return [index + 1]
      return []
    }) ?? []
  const toolbar = entries.length ? (
    <div className="collect-tray">
      <div className="between">
        <strong>
          <Layers3 size={16} />
          고른 자료 {entries.length}개
        </strong>
        <button
          disabled={busy}
          className="link-button"
          onClick={() => {
            choose([])
            fail('')
          }}
        >
          선택 해제
        </button>
      </div>
      <div className="collect-list">
        {entries.map(({ key, hit }) => (
          <button
            disabled={busy}
            type="button"
            key={key}
            onClick={() => toggle(hit, '')}
            title={hit.title + ' 빼기'}
            aria-label={hit.title + ' 선택 해제'}
          >
            <span>{sources[hit.source]}</span>
            <b className="clip">{hit.title}</b>
            <X size={13} />
          </button>
        ))}
      </div>
      <div className="between">
        <span className="fine">검색어를 바꿔도 선택한 자료는 남아요.</span>
        <button className="primary" disabled={busy} onClick={prepare}>
          <BookOpenCheck size={16} />
          {busy ? '확인하는 중…' : '자료 미리보기'}
        </button>
      </div>
      {error && (
        <p className="error-note" role="alert">
          {error}
        </p>
      )}
    </div>
  ) : null
  const preview = review ? (
    <Modal
      key="review"
      wide
      title="참고 자료 미리보기"
      className="collect-review"
      onClose={back}
      actions={
        <>
          <button className="light" disabled={busy} onClick={back}>
            <ArrowLeft size={15} />
            다시 고르기
          </button>
          <div className="grow" />
          <button className="subtle" disabled={busy || !!error} onClick={() => save('files')}>
            <FolderPlus size={15} />
            보관만
          </button>
          {who.tools.includes('team') && (
            <button className="subtle" disabled={busy || !!error} onClick={() => save('team')}>
              <UsersRound size={15} />
              협업 초안
            </button>
          )}
          <button className="primary" disabled={busy || !!error} onClick={() => save('chat')}>
            <MessagesSquare size={15} />
            대화에 첨부
          </button>
        </>
      }
    >
      <p className="explain">
        아래 내용을 {who.name}의 보관함에 Markdown 파일 하나로 저장해요. 대화나 협업을 고르면 저장한
        파일을 초안에 첨부해요. 보내기 전까지 외부에 공유하지 않아요.
      </p>
      {!!changes.length && (
        <p className="error-note" role="status">
          {changes.join(', ')}번 자료가 선택한 뒤에 달라졌어요. 아래에 표시한 최신 내용을 확인해
          주세요.
        </p>
      )}
      <pre className="collect-body" tabIndex={0} data-focus aria-label="저장할 내용">
        {review.body}
      </pre>
      {error ? (
        <p role="alert" className="error-note">
          {error}
        </p>
      ) : (
        <span className="fine">
          지금 보이는 발췌문은 사본이에요. 원본을 나중에 수정하거나 지워도 보관함에는 남아요.
        </span>
      )}
    </Modal>
  ) : null
  const addButton = (hit: Hit, query: string) => {
    if (!canCollect || !canCite(hit)) return null
    const selected = entries.some((entry) => entry.key === keyOf(hit))
    const title = selected ? '모은 자료에서 빼기' : '참고 자료로 모으기'
    return (
      <button
        type="button"
        disabled={busy}
        aria-label={hit.title + ' ' + title}
        className="icon-button collect-button"
        aria-pressed={selected}
        title={title}
        onClick={() => toggle(hit, query)}
      >
        {selected ? <Check size={16} /> : <FilePlus2 size={16} />}
      </button>
    )
  }
  return { toolbar, preview, addButton, toggle, canCollect }
}

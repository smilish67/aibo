import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  FilePenLine,
  History,
  LockKeyhole,
  Paperclip,
  Quote,
  RotateCcw,
  Star,
  Trash2,
  UsersRound,
  X
} from 'lucide-react'
import {
  newDraft,
  noteKinds,
  noteStates,
  type LocalNote,
  type NoteRevision
} from '../../../shared/knowledge'
import { ROOM_TEXT_LIMIT, type RoomFile } from '../../../shared/workroom'
import { sliceAtCodeUnitLimit as clip } from '../../../shared/text/surrogate-safe-text-slice'
import { errorText, fileRef, ipc, Modal, useDesk } from '../app'
import {
  Aside,
  call,
  contents,
  Failure,
  Kind,
  noteRef,
  Reading,
  stamp,
  State,
  useRequest
} from './common'
import type { EditIntent } from './Editor'

function Body({ note }: { note: LocalNote }) {
  return (
    <>
      <Reading body={note.body} title={note.title} />
      {note.reason && (
        <Aside title={note.kind === 'decision' ? '결정한 이유' : '이유와 맥락'}>
          {note.reason}
        </Aside>
      )}
      {note.source && <Aside title="출처">{note.source}</Aside>}
    </>
  )
}
function HistoryDialog({
  note,
  close,
  saved
}: {
  note: LocalNote
  close: () => void
  saved: (value: LocalNote) => void
}) {
  const [versions, update] = useState<NoteRevision[]>([])
  const [version, choose] = useState(note.revision)
  const [selected, finish] = useState<LocalNote | null>(note)
  const [failure, error] = useState('')
  const { busy, issue, run, mounted } = useRequest()
  useEffect(() => {
    let alive = true
    call<NoteRevision[]>('history', noteRef(note))
      .then((data) => {
        if (alive) update(data)
      })
      .catch((e) => {
        if (alive) error(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [note])
  useEffect(() => {
    let alive = true
    if (version === note.revision) {
      finish(note)
      return
    }
    call<LocalNote>('read', { ...noteRef(note), version })
      .then((data) => {
        if (alive) finish(data)
      })
      .catch((e) => {
        if (alive) error(errorText(e))
      })
    return () => {
      alive = false
    }
  }, [note, version])
  return (
    <Modal
      title="노트 버전"
      wide
      className="ks-modal"
      onClose={() => {
        if (!busy) close()
      }}
      actions={
        <>
          <button className="subtle" disabled={busy} onClick={close}>
            닫기
          </button>
          <button
            className="primary"
            disabled={busy || note.revision === version || !selected || !!failure}
            onClick={() =>
              void run(async () => {
                const result = await call<LocalNote>('restore', {
                  ...noteRef(note),
                  version,
                  approved: true
                })
                if (mounted.current) saved(result)
              })
            }
          >
            <RotateCcw size={15} />이 버전 복원
          </button>
        </>
      }
    >
      <label className="field">
        확인할 버전
        <select
          disabled={busy}
          value={version}
          onChange={(e) => {
            error('')
            finish(null)
            choose(Number(e.target.value))
          }}
        >
          {versions.map((item) => (
            <option key={item.revision} value={item.revision}>
              {'v' +
                item.revision +
                (item.revision === note.revision ? ' · 현재' : '') +
                ' · ' +
                stamp(item.updated) +
                ' · ' +
                item.title}
            </option>
          ))}
        </select>
      </label>
      <Failure text={issue || failure} />
      {selected && (
        <>
          <div className="row wrap">
            <Kind value={selected.kind} />
            <State state={selected.state} />
            <span className="fine">{selected.project || '개인'}</span>
          </div>
          <h3>{selected.title}</h3>
          <Body note={selected} />
          {version !== note.revision && (
            <p className="hint">
              이 내용을 새 버전으로 추가합니다. 현재 내용은 기록에 남고, 두 버전 중 한쪽이라도 서재
              전용이면 그 설정을 유지합니다.
            </p>
          )}
        </>
      )}
    </Modal>
  )
}

type Handoff = 'chat' | 'team'
function HandOffDialog({
  note,
  selection,
  mode,
  close
}: {
  note: LocalNote
  selection: string
  mode: Handoff
  close: () => void
}) {
  const { state, who, insert, open, notify } = useDesk()
  const [target] = useState(() => ({ owner: who.id, chat: state.activeChat, name: who.name }))
  const active = useRef(state)
  active.current = state
  const { busy, issue, run, mounted } = useRequest()
  const [ack, accept] = useState(false)
  const same = () =>
    active.current.active === target.owner && active.current.activeChat === target.chat
  const heading = '# ' + note.title
  const metadata = [
    '지식 서재',
    note.project || '개인',
    noteKinds[note.kind],
    noteStates[note.state],
    'v' + note.revision,
    selection ? '발췌' : ''
  ]
    .filter(Boolean)
    .join(' · ')
  const text = [
    heading,
    metadata,
    selection || note.body,
    ...(selection
      ? []
      : [note.reason && '## 이유와 맥락\n' + note.reason, note.source && '## 출처\n' + note.source])
  ]
    .filter(Boolean)
    .join('\n\n')
  const title = clip(note.title.replace(/[<>:|?*"/\\]/g, ' ').trim(), 70) || '지식 노트'
  const attach = () =>
    void run(async () => {
      if (!same()) throw Error('대화가 바뀌었어요. 원래 대화로 돌아가 주세요.')
      const latest = await call<LocalNote>('read', noteRef(note))
      if (latest.trashed || latest.revision !== note.revision)
        throw Error('버전이 바뀌었어요. 서재에서 다시 확인해 주세요.')
      if (!mounted.current || !same()) return
      const file = await ipc<RoomFile>('files:create', {
        characterId: target.owner,
        name: title + (selection ? ' 발췌' : '') + '.md',
        group: '지식 서재',
        text
      })
      if (!mounted.current || !same() || file.characterId !== target.owner) {
        notify('대화가 바뀌어 원래 캐릭터의 보관함에만 사본을 남겼어요.')
        return
      }
      close()
      if (mode === 'chat') insert({ files: [fileRef(file)] })
      else
        open({
          type: 'job',
          draft: { owner: target.owner, chatId: target.chat, files: [fileRef(file)] }
        })
    })
  return (
    <Modal
      title={mode === 'chat' ? '대화에 첨부' : '협업 자료 준비'}
      wide
      className="ks-modal"
      onClose={() => {
        if (!busy) close()
      }}
      actions={
        <>
          <button className="subtle" onClick={close} disabled={busy}>
            취소
          </button>
          <button
            className="primary"
            disabled={busy || !same() || (note.private && !ack) || text.length > ROOM_TEXT_LIMIT}
            onClick={attach}
          >
            <Check size={15} />
            {mode === 'chat' ? '사본 만들고 첨부' : '사본 만들고 협업 작성'}
          </button>
        </>
      }
    >
      <p className="explain">
        아래 내용을 {target.name}의 보관함에 Markdown으로 복사한 뒤{' '}
        {mode === 'chat' ? '현재 대화 작성창' : '새 협업 요청'}에 첨부합니다. 자동으로 전송하지
        않아요.
      </p>
      {selection && (
        <p className="hint">
          선택한 구절에 제목과 분류를 붙였어요. 전체 본문이나 별도 출처는 복사하지 않아요.
        </p>
      )}
      <pre className="ks-share-preview">{text}</pre>
      {note.private && (
        <label className="ks-check">
          <input type="checkbox" checked={ack} onChange={(e) => accept(e.target.checked)} />
          서재 전용 내용의 사본을 이 보관함에도 저장합니다.
        </label>
      )}
      <Failure
        text={
          !same()
            ? '대화가 바뀌었어요. 원래 대화에서 다시 열어 주세요.'
            : text.length > ROOM_TEXT_LIMIT
              ? '이 자료는 36,000자를 넘어요. 본문에서 필요한 부분만 선택해 주세요.'
              : issue
        }
      />
    </Modal>
  )
}

interface Props {
  note: LocalNote
  back: () => void
  edit: (change: EditIntent) => void
  saved: (note: LocalNote) => void
  removed: (op: 'trash' | 'purge' | 'recover') => void
}
export function Details({ note, back, edit, saved, removed }: Props) {
  const { who, open, go } = useDesk()
  const { busy, issue, run, mounted } = useRequest()
  const [history, viewHistory] = useState(false)
  const [selection, select] = useState('')
  const [handoff, setHandoff] = useState<{ mode: Handoff; text: string }>()
  const body = useRef<HTMLDivElement>(null)
  const canAttach = who.tools.includes('files')
  useEffect(() => {
    const readSelection = () => {
      const range = window.getSelection()
      if (!range || !body.current || !range.anchorNode || !range.focusNode) return
      if (body.current.contains(range.anchorNode) && body.current.contains(range.focusNode)) {
        select(range.isCollapsed ? '' : range.toString().trim())
      } else if (!range.isCollapsed) select('')
    }
    document.addEventListener('selectionchange', readSelection)
    return () => document.removeEventListener('selectionchange', readSelection)
  }, [])
  const confirm = (op: 'trash' | 'recover' | 'purge') => {
    const erase = op === 'purge'
    const title = erase
      ? '모든 버전을 삭제할까요?'
      : op === 'recover'
        ? '서재로 복구할까요?'
        : '휴지통으로 옮길까요?'
    open({
      type: 'confirm',
      title,
      body:
        note.title +
        ' · v' +
        note.revision +
        (erase ? '\n이 노트와 모든 버전이 삭제돼요. 복사한 첨부 파일은 남아요.' : ''),
      accept: erase ? '영구 삭제' : op === 'recover' ? '복구' : '휴지통으로 이동',
      danger: op !== 'recover',
      onConfirm: async () => {
        await call(op, { ...noteRef(note), approved: true })
        if (mounted.current) removed(op)
      }
    })
  }
  function excerpt() {
    if (!selection) return
    edit({
      draft: {
        ...newDraft(),
        kind: 'evidence',
        state: note.state,
        title: clip(note.title, 110) + ' 발췌',
        body: selection,
        project: note.project,
        private: note.private,
        source:
          '지식 서재 · ' + (note.project || '개인') + ' / ' + note.title + ' · v' + note.revision
      }
    })
  }
  return (
    <div className="ks-page">
      <div className="ks-toolbar">
        <button className="icon-button ks-return" aria-label="노트 목록으로" onClick={back}>
          <ArrowLeft size={17} />
        </button>
        <div className="grow fine clip">
          {note.trashed ? '휴지통' : note.project || '개인'} · v{note.revision}
        </div>
        {!note.trashed ? (
          <>
            <button
              className="icon-button ks-star"
              aria-label="즐겨찾기"
              title="즐겨찾기"
              aria-pressed={note.pinned}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const value = await call<LocalNote>('save', {
                    ...noteRef(note),
                    draft: { ...contents(note), pinned: !note.pinned }
                  })
                  if (mounted.current) saved(value)
                })
              }
            >
              <Star size={17} fill={note.pinned ? 'currentColor' : 'none'} />
            </button>
            <button
              className="icon-button"
              title="버전 기록"
              aria-label="버전 기록"
              onClick={() => viewHistory(true)}
            >
              <History size={17} />
            </button>
            <button
              className="icon-button"
              title="휴지통으로 이동"
              aria-label="휴지통으로 이동"
              onClick={() => confirm('trash')}
            >
              <Trash2 size={17} />
            </button>
            <button
              className="subtle"
              onClick={() => edit({ draft: contents(note), original: note })}
            >
              <FilePenLine size={15} />
              편집
            </button>
          </>
        ) : (
          <>
            <button className="subtle" onClick={() => confirm('recover')}>
              복구
            </button>
            <button className="light danger" onClick={() => confirm('purge')}>
              영구 삭제
            </button>
          </>
        )}
      </div>
      <article className="ks-page-content">
        <Failure text={issue} />
        <div className="row wrap">
          <Kind value={note.kind} />
          <State state={note.state} />
          {note.private && (
            <span className="fine">
              <LockKeyhole size={13} /> 서재 전용
            </span>
          )}
        </div>
        <h2>{note.title}</h2>
        <p className="fine">{stamp(note.updated)} 수정</p>
        <div ref={body}>
          <Body note={note} />
        </div>
      </article>
      {!note.trashed && (
        <footer className="ks-toolbar ks-foot">
          {selection ? (
            <>
              <button className="link-button" onClick={excerpt}>
                <Quote size={14} />
                {selection.length.toLocaleString('ko-KR')}자 발췌 저장
              </button>
              <button
                className="icon-button"
                aria-label="발췌 해제"
                onClick={() => {
                  window.getSelection()?.removeAllRanges()
                  select('')
                }}
              >
                <X size={15} />
              </button>
            </>
          ) : (
            <span className="fine ks-tip">구절을 선택해 발췌할 수 있어요.</span>
          )}
          <div className="grow" />
          {canAttach ? (
            <>
              <button
                className="subtle"
                onClick={() => setHandoff({ mode: 'chat', text: selection })}
              >
                <Paperclip size={14} />
                {selection ? '발췌 첨부' : '대화에 첨부'}
              </button>
              {who.tools.includes('team') && (
                <button
                  className="subtle"
                  onClick={() => setHandoff({ mode: 'team', text: selection })}
                >
                  <UsersRound size={15} />
                  협업 초안
                </button>
              )}
            </>
          ) : (
            <button
              className="link-button"
              onClick={() => go('studio', { studioId: who.id, tab: 'profile' })}
            >
              보관함 도구 설정
            </button>
          )}
        </footer>
      )}
      {history && <HistoryDialog note={note} close={() => viewHistory(false)} saved={saved} />}
      {handoff && (
        <HandOffDialog
          note={note}
          selection={handoff.text}
          mode={handoff.mode}
          close={() => setHandoff(undefined)}
        />
      )}
    </div>
  )
}

import { useRef, useState, type ReactNode } from 'react'
import { post, RequestError } from '@aibo/client'
import { Id, type BoardCard } from '@aibo/protocol'
import { documentLink } from './documents/files'
import { Report } from './report'
import { failure, string, updated, useHost } from './shared'
import type { TabDraft } from './surfaces'
import './draft.css'

type Edit = TabDraft & { title?: string }
type Scope = { workspace: string; project: string; revision: number; expires: number; token: string }
type Props = {
  card: BoardCard
  path: string
  refresh: () => void
  edit?: Edit
  write: (edit?: Edit) => void
  rename: (title: string) => void
  children: ReactNode
}

export function DraftReport({ card, path, refresh, edit, write, rename, children }: Props) {
  const { client, workspace, notify } = useHost()
  const [scope, setScope] = useState<Scope>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const start = useRef<HTMLButtonElement>(null)
  const title = string(card.payload.title)
  const text = string(card.payload.text)
  const url = path + '/drafts/' + encodeURIComponent(card.id)
  const conflict = edit && edit.revision !== card.revision
  const shared = Id.safeParse((card.payload.shared as { id?: unknown } | undefined)?.id)
  function close() {
    setScope(undefined)
    setError('')
    write(undefined)
    requestAnimationFrame(() => start.current?.focus())
  }
  async function submit(job: () => Promise<void>) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await job()
    } catch (e) {
      setScope(undefined)
      const code = e instanceof RequestError ? e.code : ''
      setError(
        code === 'stale_draft'
          ? '초안이 바뀌었어요. 최신 내용을 확인하세요.'
          : code === 'scope_changed'
            ? '공유 범위가 바뀌었거나 확인 시간이 지났어요. 다시 확인하세요.'
            : code === 'document_unavailable'
              ? '공유한 문서를 찾을 수 없어요. 문서함의 휴지통을 확인하세요.'
              : code === 'source_unavailable'
                ? '원본에 접근할 수 없어요. 자료의 위치와 권한을 확인하세요.'
                : e instanceof RequestError && e.status === 400
                  ? '제목과 본문을 확인하고 인증 정보는 빼 주세요.'
                  : failure(e)
      )
      refresh()
    } finally {
      setBusy(false)
      sending.current = false
    }
  }
  if (edit) {
    const name = edit.title ?? title
    const save = () =>
      submit(async () => {
        await client.request(
          url,
          updated('PUT', { revision: edit.revision, title: name.trim(), text: edit.text })
        )
        if (name.trim() !== title) rename(name.trim())
        refresh()
        close()
        notify('개인 초안을 저장했어요.')
      })
    const valid = name.trim() && edit.text.trim() && !conflict && !busy
    return (
      <section
        className="d-view d-draft"
        aria-label="개인 초안 편집"
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault()
            if (valid) void save()
          }
        }}
      >
        <div className="d-row d-toolbar">
          <span className="d-grow">나만 보기</span>
          <button disabled={busy} onClick={close}>
            편집 취소
          </button>
          <button disabled={!valid} onClick={save}>
            {busy ? '저장 중…' : '초안 저장'}
          </button>
        </div>
        {conflict ? (
          <div className="d-draft-note">
            <p role="alert">다른 곳에서 초안이 바뀌었어요. 내 편집은 그대로 남아 있어요.</p>
            <details>
              <summary>최신본과 비교</summary>
              <b>{title}</b>
              <pre>{text}</pre>
              <button
                disabled={busy}
                onClick={() => {
                  write({ ...edit, revision: card.revision, base: text })
                  setError('')
                }}
              >
                최신본을 기준으로 내 편집 계속
              </button>
            </details>
          </div>
        ) : (
          error && (
            <p className="d-draft-note" role="alert">
              {error}
            </p>
          )
        )}
        <input
          aria-label="초안 제목"
          placeholder="제목"
          maxLength={200}
          value={name}
          readOnly={busy}
          onChange={(e) => write({ ...edit, title: e.target.value })}
        />
        <textarea
          autoFocus
          aria-label="초안 본문"
          placeholder="마크다운으로 작성하세요."
          maxLength={64000}
          value={edit.text}
          readOnly={busy}
          onChange={(e) => write({ ...edit, text: e.target.value })}
        />
      </section>
    )
  }
  if (scope && !shared.success) {
    return (
      <section
        className="d-view d-draft"
        aria-label="공유 범위 확인"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
            e.stopPropagation()
            close()
          }
        }}
      >
        <div className="d-row d-toolbar">
          <b className="d-grow">공유 범위 확인</b>
          <button autoFocus disabled={busy} onClick={close}>
            취소
          </button>
          <button
            disabled={busy || scope.revision !== card.revision}
            onClick={() =>
              submit(async () => {
                const { revision, expires, token } = scope
                await client.request(
                  url + '/share',
                  post({ revision, expires, token, confirm: 'workspace' })
                )
                refresh()
                close()
                notify('프로젝트에 새 공유 문서를 만들었어요.')
              })
            }
          >
            {busy ? '공유 중…' : '새 문서로 공유'}
          </button>
        </div>
        <div className="d-draft-review" tabIndex={0}>
          {scope.revision !== card.revision && (
            <p role="alert">초안이 바뀌었어요. 취소한 뒤 다시 확인하세요.</p>
          )}
          <p>
            <strong>{scope.project}</strong> 프로젝트에 아래 제목과 본문을 복사해요.{' '}
            <strong>{scope.workspace}</strong> 워크스페이스의 게스트를 포함한 모든 구성원이 볼 수 있어요.
          </p>
          <p>개인 초안과 작성 근거 목록은 나만 볼 수 있어요.</p>
          <h2>{title}</h2>
          <pre>{text}</pre>
        </div>
      </section>
    )
  }
  return (
    <Report result={card} id={card.id} title={title} source={text}>
      <button
        ref={start}
        disabled={busy}
        onClick={() => {
          setError('')
          setScope(undefined)
          write({ revision: card.revision, base: text, text, title })
        }}
      >
        초안 편집
      </button>
      {shared.success ? (
        <a href={documentLink(workspace.id, card.projectId, shared.data, 'page')}>공유 문서 열기</a>
      ) : (
        <button
          disabled={busy}
          onClick={() =>
            submit(async () => {
              setScope(await client.request<Scope>(url + '/scope', post({ revision: card.revision })))
            })
          }
        >
          {busy ? '확인 중…' : '초안 공유'}
        </button>
      )}
      {children}
      {error && <span role="alert">{error}</span>}
    </Report>
  )
}

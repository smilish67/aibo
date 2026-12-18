import { useState, useLayoutEffect, useRef } from 'react'
import { Overlay } from '../shared.tsx'
import { newMessageId, viewerHeaders, type Chat, type Room } from '../feed.ts'
import { useBuzz } from './context.ts'
import { accessKey } from './preferences.ts'
import { forwardKey, type ForwardNote } from './transfers.ts'

const kind = { public: '공개', private: '비공개', dm: '비공개 DM', group_dm: '비공개 그룹 DM' }
export function ForwardDialog({
  chat,
  source,
  link,
  close
}: {
  chat: Chat
  source: string
  link: string
  close: () => void
}) {
  const { p, w, room, outbox } = chat
  const { rooms, notify } = useBuzz()
  // Selection belongs to this opening only. Notes and unresolved receipts
  // belong to one source message and one exact destination grant.
  const [selected, select] = useState<string>()
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const options = rooms.filter((r) => r.canWrite && !r.isSolo)
  const target = options.find((r) => accessKey(r) === selected)
  const key = target ? forwardKey(source, accessKey(target)) : ''
  const draft = outbox.forwards.get(key)
  const busy = draft?.status === 'sending' || outbox.restoring
  function label(r: Room) {
    const project = w.projects.find((item) => item.id === r.projectId)
    const name = project
      ? project.name + ' (' + project.keyPrefix + ')'
      : r.projectId
        ? '프로젝트 ' + r.projectId.slice(0, 8)
        : '워크스페이스'
    const ambiguous = options.some(
      (o) => o.id !== r.id && o.projectId === r.projectId && o.kind === r.kind && o.name === r.name
    )
    return [name, kind[r.kind], r.name + (ambiguous ? ' · ' + r.id.slice(0, 8) : '')].join(' · ')
  }
  async function send(destination: Room) {
    if (outbox.revoked || outbox.restoring || outbox.forwards.get(key)?.status === 'sending') return
    const comment = draft?.comment ?? ''
    const attempt =
      draft?.attempt?.comment.trim() === comment.trim()
        ? draft.attempt
        : {
            id: newMessageId(),
            source,
            destination: accessKey(destination),
            comment,
            createdAt: new Date().toISOString()
          }
    if (draft?.attempt && draft.attempt !== attempt) outbox.recovery.forget(draft.attempt.id)
    const note: ForwardNote = { destination: attempt.destination, comment, attempt, status: 'sending' }
    outbox.forwards.set(key, note)
    outbox.change()
    await outbox.recovery.store({ forward: attempt })
    if (outbox.revoked || outbox.forwards.get(key) !== note) return
    try {
      await p.client.request(w.path + '/channels/' + destination.id + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...viewerHeaders(p, destination) },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contentMd: (comment.trim() ? comment.trim() + '\n' : '') + link,
          client_msg_id: attempt.id,
          forwardFrom: { channelId: room.id, messageId: source, joinedAt: room.joinedAt }
        })
      })
      if (outbox.forwards.get(key) !== note) return
      outbox.recovery.forget(attempt.id)
      outbox.forwards.delete(key)
      notify('메시지 링크를 전달했습니다.')
      if (mounted.current) close()
    } catch (error) {
      if (outbox.forwards.get(key) !== note) return
      const status = (error as { status?: number }).status
      note.status = status && status < 500 ? 'failed' : 'unknown'
      if (status === 401 || status === 403 || status === 404 || status === 409) w.reload()
    } finally {
      outbox.change()
    }
  }
  return (
    <Overlay title="메시지 전달" close={close}>
      <div className="aw-pad">
        <select
          data-autofocus=""
          aria-label="전달할 대화"
          disabled={busy}
          value={target?.id ?? ''}
          onChange={(e) => {
            const next = options.find((r) => r.id === e.target.value)
            select(next && accessKey(next))
          }}
        >
          <option value="">대화 선택</option>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {label(r)}
            </option>
          ))}
        </select>
        {target && <strong>{label(target)}</strong>}
        <p>
          원본 링크와 덧붙인 말은 받는 대화에 공개됩니다. 원문은 원래 대화에 접근할 수 있는 사람만 볼 수
          있습니다.
        </p>
        <textarea
          value={draft?.comment ?? ''}
          disabled={!target || busy}
          maxLength={1000}
          onChange={(e) => {
            if (!target || busy) return
            outbox.forwards.set(key, {
              ...draft,
              destination: accessKey(target),
              comment: e.target.value
            })
            outbox.change()
          }}
          aria-label="덧붙일 말"
          placeholder="덧붙일 말"
        />
        {selected && !target && <p role="alert">이 대화에는 더 이상 전달할 수 없습니다.</p>}
        {draft?.status === 'failed' && (
          <p role="alert">전달하지 못했습니다. 대화 접근 권한을 확인하세요.</p>
        )}
        {draft?.status === 'unknown' && (
          <p role="alert">
            {draft.attempt?.comment.trim() === draft.comment.trim()
              ? '전달 여부를 확인하지 못했습니다. 같은 내용으로 다시 전달해도 한 번만 저장됩니다.'
              : '이전 전달 여부를 확인하지 못했습니다. 내용을 바꾸면 새 메시지로 전달됩니다.'}
          </p>
        )}
        {draft?.attempt && outbox.recovery.temporary.has(draft.attempt.id) && (
          <small>이 전달 기록은 이 창에서만 보관됩니다.</small>
        )}
        <button
          disabled={busy || !target}
          className="aw-primary"
          onClick={() => target && void send(target)}
        >
          {busy ? '전달 중…' : '전달'}
        </button>
      </div>
    </Overlay>
  )
}

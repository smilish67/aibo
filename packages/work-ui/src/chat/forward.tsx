import { useState, useLayoutEffect, useRef } from 'react'
import { tr } from '@aibo/words'
import { Overlay } from '../shared.tsx'
import { newMessageId, viewerHeaders, type Chat, type Room } from '../feed.ts'
import { useBuzz } from './context.ts'
import { accessKey } from './preferences.ts'
import { forwardKey, type ForwardNote } from './transfers.ts'

const kind = {
  public: tr('Public'),
  private: tr('Private'),
  dm: tr('Private DM'),
  group_dm: tr('Private group DM')
}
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
        ? tr('Project {projectId}', { projectId: r.projectId.slice(0, 8) })
        : tr('Workspace')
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
      notify(tr('Forwarded a link to the message.'))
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
    <Overlay title={tr('Forward message')} close={close}>
      <div className="aw-pad">
        <select
          data-autofocus=""
          aria-label={tr('Forward to')}
          disabled={busy}
          value={target?.id ?? ''}
          onChange={(e) => {
            const next = options.find((r) => r.id === e.target.value)
            select(next && accessKey(next))
          }}
        >
          <option value="">{tr('Choose a conversation')}</option>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {label(r)}
            </option>
          ))}
        </select>
        {target && <strong>{label(target)}</strong>}
        <p>
          {tr(
            'The link and your words are visible in the conversation that gets them. Only people who can open the original conversation see the original.'
          )}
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
          aria-label={tr('Add a few words')}
          placeholder={tr('Add a few words')}
        />
        {selected && !target && (
          <p role="alert">{tr("It can't be forwarded to this conversation any more.")}</p>
        )}
        {draft?.status === 'failed' && (
          <p role="alert">{tr("Couldn't forward it. Check your access to the conversation.")}</p>
        )}
        {draft?.status === 'unknown' && (
          <p role="alert">
            {draft.attempt?.comment.trim() === draft.comment.trim()
              ? tr("Can't tell whether it was forwarded. Forwarding the same again saves it only once.")
              : tr(
                  "Can't tell whether the earlier one was forwarded. If you change the text, it goes out as a new message."
                )}
          </p>
        )}
        {draft?.attempt && outbox.recovery.temporary.has(draft.attempt.id) && (
          <small>{tr('This is only kept in this window.')}</small>
        )}
        <button
          disabled={busy || !target}
          className="aw-primary"
          onClick={() => target && void send(target)}
        >
          {busy ? tr('Forwarding…') : tr('Forward§message')}
        </button>
      </div>
    </Overlay>
  )
}

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { tr } from '@aibo/words'
import { viewerHeaders, type Chat, type Room, type Row } from '../feed.ts'
import { grantKey, type EditDraft, type Recovery } from './recovery.ts'

// Editors in a thread and its channel can show the same message. Keep the
// draft and the in-flight PATCH on the grant, independent of either view.
export class Edits {
  readonly drafts = new Map<string, EditDraft>()
  readonly saving = new Set<string>()
  private grant = new AbortController()
  get signal() {
    return this.grant.signal
  }
  private listeners = new Set<() => void>()
  private revision = 0

  constructor(private recovery: Recovery) {}
  snapshot = () => this.revision
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  change = () => {
    this.revision++
    for (const listener of this.listeners) listener()
  }
  restore(edit: EditDraft) {
    if (this.drafts.has(edit.id)) return
    this.drafts.set(edit.id, edit)
    this.change()
  }
  write(id: string, contentMd: string) {
    const edit = { id, contentMd, createdAt: new Date().toISOString() }
    const temporary = this.recovery.temporary.has(id)
    this.drafts.set(id, edit)
    this.change()
    void this.recovery.store({ edit }).then(() => {
      if (this.drafts.get(id) === edit && this.recovery.temporary.has(id) !== temporary) this.change()
    })
    return edit
  }
  discard(id: string) {
    this.recovery.forgetEdit(id)
    this.drafts.delete(id)
    this.change()
  }
  revoke() {
    this.grant.abort()
    this.drafts.clear()
    this.saving.clear()
    this.change()
  }
}

export function MessageEdit({
  chat,
  message,
  close,
  saved
}: {
  chat: Chat
  message: Row
  close: () => void
  saved: (row: Row) => void
}) {
  const { p, room, outbox } = chat
  const { id } = message
  const { edits } = outbox
  useSyncExternalStore(edits.subscribe, edits.snapshot)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const text = edits.drafts.get(id)?.contentMd ?? message.contentMd
  const saving = edits.saving.has(id)
  const cancelled = useRef(false)
  function cancel() {
    cancelled.current = true
    edits.discard(id)
    close()
  }
  function submit() {
    if (!text.trim() || edits.saving.has(id) || outbox.revoked || !room.canWrite) return
    const submitted = edits.drafts.get(id) ?? edits.write(id, text)
    edits.saving.add(id)
    edits.change()
    void chat.w.run(async () => {
      try {
        // Another tab may have replaced the cookie, or the same author
        // may have been removed and invited back while the socket was down.
        const current = await p.client.request<Room>(chat.path, {
          headers: viewerHeaders(p, room),
          signal: edits.signal
        })
        if (outbox.revoked || cancelled.current) return
        if (current.viewerId !== p.userId || grantKey(current) !== grantKey(room)) {
          edits.discard(id)
          chat.w.reload()
          if (mounted.current) close()
          return
        }
        const row = await p.client.request<Row>(chat.path + '/messages/' + id, {
          method: 'PATCH',
          signal: edits.signal,
          headers: { 'Content-Type': 'application/json', ...viewerHeaders(p, room) },
          body: JSON.stringify({ contentMd: submitted.contentMd })
        })
        if (outbox.revoked || row.id !== id || row.channelId !== room.id || row.authorId !== p.userId)
          return
        if (mounted.current) saved(row)
        // A later keystroke (even back to the same text), cancellation or
        // another editor can supersede this exact submission.
        if (edits.drafts.get(id) !== submitted) return
        edits.discard(id)
        if (mounted.current) close()
      } catch (error) {
        if (outbox.revoked) return
        if ([401, 403, 404].includes((error as { status?: number }).status ?? 0)) {
          edits.discard(id)
          chat.w.reload()
          if (mounted.current) close()
        }
        throw error
      } finally {
        edits.saving.delete(id)
        edits.change()
      }
    })
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        e.preventDefault()
        cancel()
      }}
    >
      <textarea
        autoFocus
        aria-label={tr('Edit message')}
        name="contentMd"
        maxLength={32768}
        value={text}
        onChange={(e) => {
          if (!outbox.revoked) edits.write(id, e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            if (!e.repeat) e.currentTarget.form?.requestSubmit()
          }
        }}
      />
      {outbox.recovery.temporary.has(id) && (
        <small role="status">{tr('This edit is only kept in this window. Reloading loses it.')}</small>
      )}
      <button type="button" onClick={cancel}>
        {tr('Cancel')}
      </button>
      <button className="aw-primary" disabled={saving || !text.trim()}>
        {saving ? tr('Saving…') : tr('Save')}
      </button>
    </form>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Message, Channel } from '@aibo/protocol'
import { write, type Props, type Work } from './shared.tsx'

export type FileInfo = { id: string; filename: string; mimeType: string; sizeBytes: number }
export type Row = Message & {
  replyCount: number
  reactions: { emoji: string; userId: string }[]
  attachments: FileInfo[]
  pending?: 'sending' | 'failed'
}
export type Room = Channel & { unreadCount: number; lastReadMessageId: string | null }
export type Mode = 'main' | 'pinned' | 'mentions'
export type Chat = {
  p: Props
  w: Work
  room: Room
  project?: string
  path: string
  thread?: (id: string) => void
  mode: Mode
  parent?: string
  focus?: Row
}
export const identity = (m: Row) =>
  m.clientMsgId ? JSON.stringify([m.channelId, m.authorId, m.clientMsgId]) : m.id

// The HTTP response, history page and socket echo can arrive in any order.
export function merge(rows: Row[], incoming: Row[], replace = true) {
  const index = new Map(rows.map((r) => [identity(r), r]))
  for (const message of incoming) {
    const key = identity(message),
      old = index.get(key)
    if (!old || old.pending || replace) index.set(key, message)
  }
  return [...index.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  )
}
export function useFeed({ p, w, room, path, mode, parent, project, focus }: Chat) {
  const url = path + '/messages'
  const query =
    url +
    '?limit=40' +
    (parent ? '&parentMessageId=' + parent : mode === 'main' ? '' : '&' + mode + '=true')
  const [rows, set] = useState<Row[]>([])
  // A deep-linked reply can predate the whole loaded window. Only a history
  // response moves its lower bound, even if a socket event arrives mid-page.
  const oldest = useRef<string>(undefined)
  const [more, hasMore] = useState(false)
  const [loading, load] = useState(true)
  const [error, fail] = useState(false)
  const [pageError, setPageError] = useState(false)
  const paging = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const upsert = useCallback((m: Row) => set((old) => merge(old, [m])), [])
  const remove = useCallback((id: string) => set((old) => old.filter((r) => r.id !== id)), [])
  const history = useCallback(async () => {
    const items = await p.client.request<Row[]>(query)
    return items
  }, [p.client, query])
  useEffect(() => {
    let active = true,
      revision = 0
    const latest = new Map<string, number>()
    async function reload(reset = false) {
      const ticket = ++revision
      try {
        const items = await history()
        if (!active || revision !== ticket) return
        oldest.current = items[0]?.createdAt
        set((old) => merge(reset ? old.filter((r) => r.pending) : old, items, false))
        hasMore(items.length === 40)
        fail(false)
      } catch {
        if (active) fail(true)
      } finally {
        if (active) load(false)
      }
    }
    function sync(id: string) {
      const ticket = (latest.get(id) ?? 0) + 1
      latest.set(id, ticket)
      p.client.request<Row>(w.path + '/messages/' + id).then(
        (m) => {
          if (active && latest.get(id) === ticket && (m.parentMessageId ?? undefined) === parent)
            set((old) => old.map((row) => (row.id === id ? m : row)))
        },
        () => {
          if (active && latest.get(id) === ticket) remove(id)
        }
      )
    }
    const unsubscribe = p.client.subscribe((e) => {
      if (e.type === 'ws:ready') {
        void reload(true)
        return
      }
      if ((e.type !== 'channel:message' && e.type !== 'channel:changed') || e.channelId !== room.id)
        return
      if (mode !== 'main') {
        void reload(true)
        return
      }
      if (e.type === 'channel:changed') {
        if (e.messageId) sync(e.messageId)
        return
      }
      const row = e.message as Row
      if ((row.parentMessageId ?? undefined) === parent) upsert(row)
      else if (row.parentMessageId && !parent) sync(row.parentMessageId)
    })
    void reload()
    return () => {
      active = false
      unsubscribe()
    }
  }, [history, p.client, room.id, parent, w.path, mode, upsert, remove])
  useEffect(() => {
    if (focus && focus.parentMessageId === parent) upsert(focus)
  }, [focus, parent, upsert])
  const last = rows.at(-1)
  const mark = useCallback(() => {
    const el = list.current
    if (
      !last ||
      last.pending ||
      mode !== 'main' ||
      !el?.getClientRects().length ||
      getComputedStyle(el).visibility !== 'visible' ||
      !follow.current ||
      document.visibilityState !== 'visible' ||
      room.lastReadMessageId === last.id
    )
      return
    void write(p.client, path + '/read', { messageId: last.id }).then(w.reload, () => {})
  }, [last?.id, last?.pending, mode, room.lastReadMessageId, p.client, path, w.reload])
  const previous = useRef<string>(undefined)
  useEffect(() => {
    const el = list.current
    if (!el || loading) return
    if (follow.current && last?.id !== previous.current) el.scrollTop = el.scrollHeight
    if (!previous.current && focus)
      el.querySelector<HTMLElement>('.aw-focus')?.scrollIntoView({ block: 'center' })
    previous.current = last?.id
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [loading, last?.id, mark, focus])
  async function older() {
    const el = list.current,
      first = rows.find((r) => !r.pending && (!oldest.current || r.createdAt >= oldest.current))
    if (!el || !first || paging.current || !more) return
    paging.current = true
    setPageError(false)
    try {
      const items = await p.client.request<Row[]>(query + '&before_message_id=' + first.id)
      const height = el.scrollHeight
      oldest.current = items[0]?.createdAt
      flushSync(() => {
        set((old) => merge(old, items, false))
        hasMore(items.length === 40)
      })
      el.scrollTop += el.scrollHeight - height
    } catch {
      setPageError(true)
    } finally {
      paging.current = false
    }
  }
  function scroll() {
    const el = list.current!
    const was = follow.current
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    if (follow.current && !was) mark()
    if (el.scrollTop < 12) void older()
  }
  async function transmit(row: Row) {
    follow.current = true
    // Commit synchronously in the submit event before initiating network I/O.
    flushSync(() => upsert({ ...row, pending: 'sending' }))
    try {
      const ack = await write<Row>(p.client, url, {
        contentMd: row.contentMd,
        parentMessageId: row.parentMessageId,
        client_msg_id: row.clientMsgId,
        projectId: project,
        attachmentIds: row.attachments.map((f) => f.id)
      })
      set((old) => merge(old, [ack], false))
    } catch {
      set((old) =>
        old.map((m) => (identity(m) === identity(row) && m.pending ? { ...m, pending: 'failed' } : m))
      )
    }
  }
  function send(contentMd: string, attachments: FileInfo[]) {
    const clientMsgId =
      crypto.randomUUID?.() ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('')
    void transmit({
      id: clientMsgId,
      channelId: room.id,
      parentMessageId: parent ?? null,
      authorId: p.userId,
      authorType: 'user',
      contentMd,
      clientMsgId,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedAt: null,
      isPinned: false,
      linkedIssueId: null,
      replyCount: 0,
      reactions: [],
      attachments
    })
  }
  return {
    rows,
    more,
    older,
    scroll,
    list,
    loading,
    error,
    pageError,
    send,
    retry: transmit,
    upsert,
    remove
  }
}

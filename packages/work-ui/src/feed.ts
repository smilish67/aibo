/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Mapped entry boundaries, arrival counts and jump-to-latest behavior to cursor pages and DOM scrolling.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ChannelTimeline.tsx
 * 2026-12-24: Carry what Aibo is at, what it can take back and the things it names. Send at once.
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Message, Channel } from '@aibo/protocol'
import type { IssueLink, IssueLinks } from './chat/issue-link.tsx'
import type { Transfers } from './chat/transfers.ts'
import { type Props, type Work } from './shared.tsx'

export type FileInfo = { id: string; filename: string; mimeType: string; sizeBytes: number }
/** What Aibo asks of the one who called it, before it goes on. */
export type Question =
  | {
      type: 'ask'
      id: string
      kind: 'permission' | 'question'
      title: string
      detail?: string
      code?: true
      quote?: true
      options: { id: string; label: string }[]
    }
  | {
      type: 'read-access'
      id: string
      category: 'channel' | 'file' | 'calendar'
      provider: string
      subject: string
    }
/** Words in a message that stand for a thing of the app. */
export type Named = { text: string; kind: 'issue' | 'document'; id: string; projectId: string }
export type Row = Message & {
  answering?: { mine?: true; step?: string; question?: Question }
  undo?: { id: string; text: string }
  names?: Named[]
  linkedIssue?: IssueLink
  replyCount: number
  reactions: { emoji: string; userId: string }[]
  attachments: FileInfo[]
  firstUnread?: boolean
  pending?: 'sending' | 'failed' | 'unknown'
  refused?: boolean
  replyToId?: string | null
  sharedToChannel?: boolean
  inviteIds?: string[]
  targetProject?: string
  participants?: { author: string; at: string }[]
  quote?: { authorId: string; excerpt: string }
}
export type Room = Channel & {
  viewerId: string
  viewerSession: string
  recoveryKey: string
  viewerGuest: boolean
  joinedAt: string | null
  unreadCount: number
  lastReadMessageId: string | null
  lastReadAt: string | null
  latestAt: string | null
  latestId: string | null
  notifyLevel: 'all' | 'mentions' | 'none' | null
  memberCount: number
  archivedAt: string | null
  canWrite: boolean
}
export type Mode = 'main' | 'pinned' | 'mentions'
export type Chat = {
  p: Props
  w: Work
  room: Room
  project?: string
  path: string
  thread: (id: string, focus?: Row) => void
  trackLocation: () => () => boolean
  search?: string
  visible?: boolean
  manual?: string
  outbox: Transfers
  issueLinks: IssueLinks
  members: { userId: string; name: string }[]
  onCommand: (command: string) => void
  mode: Mode
  parent?: string
  focus?: Row
}
// Matching an account name by prefix could notify or offer to invite a different member.
export function mentionsName(text: string, name: string) {
  const token = '@' + name
  for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + token.length)) {
    const end = i + token.length
    if ((i === 0 || /\s/u.test(text[i - 1])) && (end === text.length || /[\s,.!?，。]/u.test(text[end])))
      return true
  }
  return false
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
export const newMessageId = () =>
  crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
export function viewerHeaders(p: Props, room: Room) {
  const headers: Record<string, string> = { 'X-Aibo-Viewer': p.userId }
  if (room.viewerSession) headers['X-Aibo-Login'] = room.viewerSession
  if (room.kind !== 'public' && room.joinedAt) headers['X-Aibo-Joined'] = room.joinedAt
  return headers
}
// Capture the login and original membership of the invoking view, including
// when an Undo callback runs after another conversation has been mounted.
export function roomMutation<T = unknown>(
  p: Props,
  room: Room,
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  data?: unknown
) {
  const headers = viewerHeaders(p, room)
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  return p.client.request<T>(path, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data)
  })
}
export function markRead(p: Props, room: Room, path: string, messageId: string) {
  return roomMutation(p, room, path + '/read', 'POST', { messageId })
}
export function useFeed({
  p,
  w,
  room,
  path,
  mode,
  parent,
  project,
  focus,
  search,
  visible = true,
  manual,
  outbox
}: Chat) {
  const url = path + '/messages'
  const query =
    url +
    '?limit=40' +
    (parent ? '&parentMessageId=' + parent : mode === 'main' ? '' : '&' + mode + '=true') +
    (search ? '&q=' + encodeURIComponent(search) : '')
  const [received, set] = useState<Row[]>([])
  const pendingRows =
    mode === 'main'
      ? [...outbox.rows.values()].filter((row) => (row.parentMessageId ?? undefined) === parent)
      : []
  const rows = pendingRows.length ? merge(received, pendingRows, false) : received
  const [entry] = useState(() => ({ at: room.lastReadAt, count: room.unreadCount }))
  const [jump, showJump] = useState(false)
  const [newCount, count] = useState(0)
  const [attempt, again] = useState(0)
  // A deep-linked reply can predate the whole loaded window. Only a history
  // response moves its lower bound, even if a socket event arrives mid-page.
  const oldest = useRef<string>(undefined)
  const [more, hasMore] = useState(false)
  const [loading, load] = useState(true)
  const [error, fail] = useState<false | 'denied' | 'offline'>(false)
  const [pageError, setPageError] = useState(false)
  const paging = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const upsert = useCallback(
    (m: Row) => {
      // The thread source is loaded separately. Its actions share the
      // message component but can never turn that source into a reply.
      if (m.id !== parent) set((old) => merge(old, [m]))
    },
    [parent]
  )
  const removed = useRef(new Set<string>())
  const remove = useCallback(
    (id: string) => {
      removed.current.add(id)
      outbox.drop(id)
      set((old) =>
        old.filter((r) => r.id !== id).map((r) => (r.replyToId === id ? { ...r, quote: undefined } : r))
      )
    },
    [outbox]
  )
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
        for (const m of items) outbox.acknowledge(m)
        set((old) => merge(reset ? [] : old, items, false))
        hasMore(items.length === 40)
        fail(false)
      } catch (error) {
        if (!active || revision !== ticket) return
        const status = (error as { status?: number }).status
        const denied = status && [401, 403, 404].includes(status)
        fail(denied ? 'denied' : 'offline')
        if (denied) w.reload()
      } finally {
        if (active && revision === ticket) load(false)
      }
    }
    function sync(id: string) {
      const ticket = (latest.get(id) ?? 0) + 1
      latest.set(id, ticket)
      p.client.request<Row>(w.path + '/messages/' + id).then(
        (m) => {
          if (active && latest.get(id) === ticket && m.channelId === room.id) {
            if (
              removed.current.delete(m.id) &&
              ((m.parentMessageId ?? undefined) === parent || (!parent && m.sharedToChannel))
            )
              upsert(m)
            set((old) =>
              old.map((row) =>
                row.id === id
                  ? m
                  : row.replyToId === id
                    ? { ...row, quote: { authorId: m.authorId, excerpt: m.contentMd.slice(0, 160) } }
                    : row
              )
            )
          }
        },
        (error) => {
          if (active && latest.get(id) === ticket && [403, 404].includes(error?.status)) remove(id)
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
      outbox.acknowledge(row)
      if ((row.parentMessageId ?? undefined) === parent || (!parent && row.sharedToChannel)) {
        if (!follow.current && row.authorId !== p.userId) count((n) => n + 1)
        upsert(row)
      }
      if (row.parentMessageId && !parent) sync(row.parentMessageId)
    })
    void reload()
    return () => {
      active = false
      unsubscribe()
    }
  }, [history, p.client, room.id, parent, w.path, mode, upsert, remove, attempt, p.userId, outbox])
  useEffect(() => {
    if (focus && (focus.parentMessageId ?? undefined) === parent)
      set((old) => merge(old, [focus], false))
  }, [focus, parent, upsert])
  const last = received.at(-1)
  const mark = useCallback(() => {
    const el = list.current
    if (
      !visible ||
      el?.closest('[inert]') ||
      !!manual ||
      !last ||
      last.pending ||
      mode !== 'main' ||
      !el?.getClientRects().length ||
      getComputedStyle(el).visibility !== 'visible' ||
      !follow.current ||
      document.visibilityState !== 'visible' ||
      (room.lastReadAt && room.lastReadAt >= last.createdAt)
    )
      return
    void markRead(p, room, path, last.id).then(w.reload, () => {})
  }, [
    last?.id,
    last?.pending,
    mode,
    visible,
    room.canWrite,
    room.archivedAt,
    manual,
    room.lastReadAt,
    p.client,
    path,
    w.reload
  ])
  // Freeze the entry boundary before advancing the cursor. A truncated window
  // with no previously-read row cannot establish its first unread message.
  const first = entry.count
    ? rows.findIndex(
        (r) => !r.pending && r.authorId !== p.userId && (!entry.at || r.createdAt > entry.at)
      )
    : -1
  const boundary =
    manual ||
    (focus?.firstUnread && focus.id) ||
    (first >= 0 && (!more || (!!entry.at && rows[0]?.createdAt <= entry.at))
      ? rows[first].id
      : undefined)
  // A focused reply can lie outside the contiguous history window. Expose
  // that gap to the reader instead of grouping non-adjacent messages together.
  const gapBefore =
    more && oldest.current && rows[0]?.createdAt < oldest.current
      ? rows.find((r) => r.createdAt === oldest.current)?.id
      : undefined
  const positioned = useRef(false)
  function jumpToLatest() {
    follow.current = true
    const el = list.current
    if (el) el.scrollTop = el.scrollHeight
    showJump(false)
    count(0)
    mark()
  }
  useLayoutEffect(() => {
    const el = list.current
    if (!el || loading || !visible) return
    if (!positioned.current && rows.length) {
      positioned.current = true
      const target = focus
        ? el.querySelector('.aw-focus')
        : parent
          ? el.querySelector('[data-new-messages-boundary]')
          : null
      if (target) {
        target.scrollIntoView({ block: 'center' })
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
        showJump(!follow.current)
      }
    }
    if (follow.current) el.scrollTop = el.scrollHeight
  }, [loading, rows, visible, focus, parent])
  useEffect(() => {
    const el = list.current
    if (!el || loading || !visible) return
    const resize = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight
    })
    resize.observe(el)
    if (el.lastElementChild) resize.observe(el.lastElementChild)
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => {
      resize.disconnect()
      document.removeEventListener('visibilitychange', mark)
    }
  }, [loading, mark, visible])
  async function older() {
    const el = list.current,
      first = rows.find((r) => !r.pending && (!oldest.current || r.createdAt >= oldest.current))
    if (!el || !first || paging.current || !more) return
    paging.current = true
    setPageError(false)
    try {
      const items = await p.client.request<Row[]>(query + '&before_message_id=' + first.id)
      for (const m of items) outbox.acknowledge(m)
      const anchor = Array.from(el.querySelectorAll('article')).find(
        (node) => node.getBoundingClientRect().bottom >= el.getBoundingClientRect().top
      )
      const top = anchor?.getBoundingClientRect().top
      const height = el.scrollHeight
      oldest.current = items[0]?.createdAt
      flushSync(() => {
        set((old) => merge(old, items, false))
        hasMore(items.length === 40)
      })
      el.scrollTop +=
        anchor && top !== undefined ? anchor.getBoundingClientRect().top - top : el.scrollHeight - height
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
    showJump(!follow.current)
    if (follow.current) count(0)
    if (follow.current && !was) mark()
    if (el.scrollTop < 12) void older()
  }
  async function transmit(row: Row) {
    if (
      !room.canWrite ||
      outbox.revoked ||
      row.authorId !== p.userId ||
      row.channelId !== room.id ||
      row.refused ||
      (row.pending &&
        (outbox.rows.get(row.id) !== row ||
          row.pending === 'sending' ||
          Date.now() - Date.parse(row.createdAt) >= 86400000))
    )
      return
    follow.current = true
    // Commit synchronously in the submit event before initiating network I/O.
    const pending: Row = { ...row, pending: 'sending' }
    outbox.rows.set(row.id, pending)
    flushSync(() => {
      showJump(false)
      count(0)
      outbox.change()
    })
    try {
      await outbox.recovery.store({ row: pending })
      if (outbox.revoked || outbox.rows.get(row.id) !== pending) return
      const ack = await p.client.request<Row>(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...viewerHeaders(p, room) },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contentMd: row.contentMd,
          parentMessageId: row.parentMessageId,
          client_msg_id: row.clientMsgId,
          projectId: row.targetProject,
          replyToId: row.replyToId,
          sharedToChannel: row.sharedToChannel,
          inviteIds: row.inviteIds,
          attachmentIds: row.attachments.map((f) => f.id)
        })
      })
      outbox.acknowledge(ack)
    } catch (error) {
      const { status, code } = error as { status?: number; code?: string }
      const failed: Row = {
        ...row,
        pending: status && status < 500 ? 'failed' : 'unknown',
        refused:
          !!status && code !== 'channel_archived' && [400, 401, 403, 404, 409, 413].includes(status)
      }
      if (outbox.rows.get(row.id) === pending) {
        outbox.rows.set(row.id, failed)
        void outbox.recovery.store({ row: failed })
        outbox.change()
        if (status === 403 || status === 404 || code === 'channel_archived') w.reload()
      }
    }
  }
  // HTTP completion can be owned by an earlier mount. Hand it to the
  // currently visible recipient even when the socket echo was lost.
  useLayoutEffect(() => {
    if (mode !== 'main') return
    const accept = (row: Row) => {
      if ((row.parentMessageId ?? undefined) === parent || (!parent && row.sharedToChannel))
        set((old) => merge(old, [row], false))
    }
    outbox.delivered.add(accept)
    return () => {
      outbox.delivered.delete(accept)
    }
  }, [outbox, mode, parent])
  function send(
    contentMd: string,
    attachments: FileInfo[],
    replyToId?: string,
    sharedToChannel?: boolean,
    inviteIds?: string[]
  ) {
    const clientMsgId = newMessageId()
    void transmit({
      id: clientMsgId,
      replyToId,
      sharedToChannel,
      inviteIds,
      targetProject: project,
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
    boundary,
    jump,
    newCount,
    jumpToLatest,
    reload: () => {
      load(true)
      fail(false)
      again((n) => n + 1)
    },
    more,
    gapBefore,
    older,
    scroll,
    list,
    loading,
    error,
    pageError,
    send,
    retry: transmit,
    upsert,
    edited({ id, contentMd, editedAt }: Row) {
      // A delayed PATCH receipt must not roll back a newer socket update,
      // unrelated reactions or a removal that arrived in the meantime.
      set((old) =>
        old.map((m) =>
          m.id === id && editedAt && (!m.editedAt || m.editedAt < editedAt)
            ? { ...m, contentMd, editedAt }
            : m
        )
      )
    },
    link(id: string, linkedIssueId: string, linkedIssue: IssueLink) {
      // The socket may have already delivered a newer body or issue state.
      set((old) =>
        old.map((m) => (m.id === id && !m.linkedIssue ? { ...m, linkedIssueId, linkedIssue } : m))
      )
    },
    remove
  }
}

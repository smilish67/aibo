/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Mapped entry boundaries, arrival counts and jump-to-latest behavior to cursor pages and DOM scrolling.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ChannelTimeline.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Message, Channel } from '@aibo/protocol'
import { write, type Props, type Work } from './shared.tsx'

export type FileInfo = { id: string; filename: string; mimeType: string; sizeBytes: number }
export type Row = Message & {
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
  unreadCount: number
  lastReadMessageId: string | null
  lastReadAt: string | null
  latestAt: string | null
  latestId: string | null
  notifyLevel: 'all' | 'mentions' | 'none' | null
  memberCount: number
  archivedAt: string | null
  isSolo: boolean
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
  search?: string
  visible?: boolean
  manual?: string
  outbox: Map<string, Row>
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
  const [rows, set] = useState<Row[]>(() =>
    mode === 'main'
      ? [...outbox.values()].filter(
          (m) => m.channelId === room.id && (m.parentMessageId ?? undefined) === parent
        )
      : []
  )
  const [entry] = useState(() => ({ at: room.lastReadAt, count: room.unreadCount }))
  const [jump, showJump] = useState(false)
  const [newCount, count] = useState(0)
  const [waiting, setWaiting] = useState(new Set<string>())
  const [attempt, again] = useState(0)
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
  const removed = useRef(new Set<string>())
  const remove = useCallback(
    (id: string) => {
      removed.current.add(id)
      outbox.delete(id)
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
        for (const m of items) if (m.clientMsgId && m.authorId === p.userId) outbox.delete(m.clientMsgId)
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
      if ((row.parentMessageId ?? undefined) === parent || (!parent && row.sharedToChannel)) {
        if (row.authorId === p.userId && row.clientMsgId) outbox.delete(row.clientMsgId)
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
  const last = rows.at(-1)
  const mark = useCallback(() => {
    const el = list.current
    if (
      !visible ||
      (!room.canWrite && !room.archivedAt) ||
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
    void write(p.client, path + '/read', { messageId: last.id }).then(w.reload, () => {})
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
    follow.current = true
    // Commit synchronously in the submit event before initiating network I/O.
    const pending: Row = { ...row, pending: 'sending' }
    outbox.set(row.id, pending)
    const agent = /(?:^|\s)@(?:아마데우스|amadeus)(?=$|[\s,.!?，。])/iu.test(row.contentMd)
    if (agent) setWaiting((old) => new Set(old).add(row.id))
    flushSync(() => {
      showJump(false)
      count(0)
      upsert(pending)
    })
    try {
      const ack = await p.client.request<Row>(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      outbox.delete(row.id)
      set((old) => merge(old, [ack], false))
    } catch (error) {
      const status = (error as { status?: number }).status
      const failed: Row = {
        ...row,
        pending: status && status < 500 ? 'failed' : 'unknown',
        refused: !!status && [400, 401, 403, 404, 409, 413].includes(status)
      }
      if (outbox.get(row.id) === pending) outbox.set(row.id, failed)
      set((old) => old.map((m) => (m === pending ? failed : m)))
    } finally {
      if (agent)
        setWaiting((old) => {
          const next = new Set(old)
          next.delete(row.id)
          return next
        })
      window.dispatchEvent(new Event('aibo-buzz-delivery'))
    }
  }
  useEffect(() => {
    function sync() {
      set((old) => old.map((r) => (r.pending ? (outbox.get(r.id) ?? r) : r)))
    }
    window.addEventListener('aibo-buzz-delivery', sync)
    return () => window.removeEventListener('aibo-buzz-delivery', sync)
  }, [outbox])
  function send(
    contentMd: string,
    attachments: FileInfo[],
    replyToId?: string,
    sharedToChannel?: boolean,
    inviteIds?: string[]
  ) {
    const clientMsgId =
      crypto.randomUUID?.() ??
      Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('')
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
    waiting,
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
    remove
  }
}

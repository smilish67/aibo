/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted message actions, reactor order, focus handoff and summaries to Aibo channel permissions, native dialogs and REST.
 * 2026-12-20: Use the current companion for authors, quotes and pending replies.
 * 2026-12-24: Show what Aibo is at below the message that calls it, and the way back below its answer.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageActionBar.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageReactions.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageRow.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Bell,
  BellOff,
  CircleDot,
  Copy,
  Forward,
  Link,
  Mail,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  SmilePlus,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { Issue } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Overlay, stamp } from '../shared.tsx'
import { roomMutation, type Chat, type Row, type useFeed } from '../feed.ts'
import { Avatar, clock, DeliveryNotice, ReplySummary } from './timeline.tsx'
import { Attachment } from './attachments.tsx'
import { Markdown } from './markdown.tsx'
import { useBuzz } from './context.ts'
import { draftKey, useHasDraft } from './preferences.ts'
import { MessageEdit } from './edit.tsx'
import { Answering, Undo } from './answering.tsx'
import { IssueChip, type IssueLink } from './issue-link.tsx'
import { ForwardDialog } from './forward.tsx'
import { emoji } from './composer.tsx'

function Popup({
  x,
  y,
  close,
  children
}: {
  x: number
  y: number
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      data-x={x}
      data-y={y}
      aria-label={tr('Message actions')}
      className="bz-popup"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const buttons = Array.from(
            e.currentTarget.querySelectorAll('button:not(:disabled)')
          ) as HTMLButtonElement[]
          buttons[
            (buttons.indexOf(document.activeElement as HTMLButtonElement) +
              buttons.length +
              (e.key === 'ArrowDown' ? 1 : -1)) %
              buttons.length
          ]?.focus()
        }
      }}
    >
      {children}
    </dialog>
  )
}

type Action = 'menu' | 'emoji' | 'forward' | 'edit' | 'copy'
export function MessageItem({
  chat,
  m,
  feed,
  grouped,
  target,
  root = false
}: {
  chat: Chat
  m: Row
  feed: ReturnType<typeof useFeed>
  grouped?: boolean
  target: (row: Row) => void
  root?: boolean
}) {
  const { p, w, room, parent, path, project } = chat
  const { prefs, update, rooms, notify, nameOf, companionName } = useBuzz()
  const [action, show] = useState<Action>()
  const [point, at] = useState({ x: 0, y: 0 })
  const [busy, lock] = useState(false)
  const [manualCopy, setManualCopy] = useState('')
  const row = useRef<HTMLElement | null>(null)
  const returnFocus = useRef(false)
  function dismiss() {
    returnFocus.current = true
    show(undefined)
  }
  useLayoutEffect(() => {
    if (action || !returnFocus.current) return
    returnFocus.current = false
    if (
      !row.current?.isConnected ||
      row.current.closest('[inert]') ||
      document.querySelector('dialog[open]')
    )
      return
    if (document.activeElement === document.body || row.current.contains(document.activeElement))
      row.current.focus({ preventScroll: true })
  }, [action])
  const [filter, find] = useState('')
  const url = path + '/messages/' + m.id
  const author = nameOf(m.authorId)
  const thread = m.parentMessageId ?? m.id
  const hasDraft = useHasDraft(draftKey(p, room, thread)) || !!chat.outbox.pending(thread)
  const muted = prefs.mutedThreads[thread]
  const link =
    location.origin +
    '/?workspace=' +
    encodeURIComponent(p.workspaceId) +
    '&thread=' +
    encodeURIComponent(m.id)
  const owner = m.authorId === p.userId && m.authorType === 'user'
  const allowed = room.canWrite && !m.pending
  const safe = room.kind === 'public' ? m.contentMd.slice(0, 120) : tr('Private conversation')
  const reactions = new Map<string, string[]>()
  for (const r of m.reactions ?? [])
    reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.userId])
  function run(fn: () => Promise<void>) {
    if (busy) return
    show(undefined)
    lock(true)
    void w.run(fn).finally(() => lock(false))
  }
  function react(symbol: string) {
    if (!allowed) return
    run(async () =>
      feed.upsert(await roomMutation<Row>(p, room, url + '/reactions', 'POST', { emoji: symbol }))
    )
  }
  function promote(e: React.MouseEvent<HTMLButtonElement>) {
    // Restore the native dialog's previous focus before tracking new intent.
    e.currentTarget.closest('dialog')?.close()
    run(async () => {
      const current = chat.trackLocation()
      const source = row.current
      const issue = await roomMutation<Issue & { linkedIssue: IssueLink }>(
        p,
        room,
        url + '/promote',
        'POST',
        { projectId: project }
      )
      if (chat.outbox.revoked || !source?.isConnected || source !== row.current) return
      feed.link(m.id, issue.id, issue.linkedIssue)
      if (current()) p.onOpen?.('issue', issue.id, issue.projectId)
    })
  }
  function reply() {
    show(undefined)
    chat.thread(thread, m.parentMessageId ? m : undefined)
    if (parent && !root) target(m)
    if (root) row.current?.closest('.aw-thread')?.querySelector('textarea')?.focus()
  }
  function copy(content: string) {
    void (async () => {
      try {
        await navigator.clipboard.writeText(content)
        if (action) dismiss()
        notify(tr('Copied to the clipboard.'))
      } catch {
        setManualCopy(content)
        show('copy')
      }
    })()
  }
  function unread() {
    update({ manual: { ...prefs.manual, [room.id]: m.id } })
    show(undefined)
  }
  function popup(el: HTMLElement, kind: Action) {
    const rect = el.getBoundingClientRect()
    at({ x: rect.right - 245, y: rect.bottom })
    show(kind)
  }
  const hasSummary = !root && !parent && !m.parentMessageId && (m.replyCount > 0 || hasDraft)
  const summaryUnread =
    !!room.unreadCount &&
    !!m.participants?.some((r) => r.author !== p.userId && r.at > (room.lastReadAt ?? ''))
  const Tag = root ? 'div' : 'article'
  return (
    <Tag
      ref={(node) => {
        row.current = node
      }}
      className={'aw-message' + (root ? ' bz-root' : '') + (m.id === chat.focus?.id ? ' aw-focus' : '')}
      tabIndex={m.pending ? undefined : 0}
      data-grouped={!!grouped}
      data-message-id={m.id}
      data-delivery={m.pending ?? 'sent'}
      onContextMenu={(e) => {
        if (!m.pending && !action) {
          e.preventDefault()
          at({ x: e.clientX, y: e.clientY })
          show('menu')
        }
      }}
      onKeyDown={(e) => {
        if (
          e.target !== e.currentTarget ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.nativeEvent.isComposing
        )
          return
        const k = e.key.toLowerCase()
        if (k === 'arrowup' || k === 'arrowdown') {
          const nodes = Array.from(
            feed.list.current?.querySelectorAll<HTMLElement>('article[data-delivery=sent]') ?? []
          )
          const next = nodes[nodes.indexOf(e.currentTarget) + (k === 'arrowup' ? -1 : 1)]
          if (next) next.focus()
          else if (k === 'arrowdown')
            e.currentTarget.closest('.bz-pane')?.querySelector('textarea')?.focus()
        } else if (k === 'r' && allowed) popup(e.currentTarget, 'emoji')
        else if (k === 't' || k === 'arrowright') reply()
        else if (k === 'u') unread()
        else if (k === 'enter' || k === 'contextmenu' || (e.shiftKey && k === 'f10'))
          popup(e.currentTarget, 'menu')
        else if (k === 'e' && owner && allowed) {
          show('edit')
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {grouped ? (
        <time title={stamp(m.createdAt)}>{clock(m.createdAt)}</time>
      ) : (
        <Avatar id={m.authorId} name={author} />
      )}
      <div className="aw-content">
        {!grouped && (
          <div className="aw-meta">
            <strong>{author}</strong>
            {m.authorType === 'aibo' && <small>{tr('Aibo')}</small>}
            <time title={stamp(m.createdAt)} dateTime={m.createdAt}>
              {clock(m.createdAt)}
            </time>
            {m.isPinned && <Pin aria-label={tr('Pinned')} />}
            {m.sharedToChannel && <small>{tr('Shared from a thread')}</small>}
          </div>
        )}
        {m.replyToId && (
          <div className="bz-context">
            {m.quote
              ? nameOf(m.quote.authorId) + ' · ' + m.quote.excerpt
              : tr("You can't see the original reply.")}
          </div>
        )}
        {action === 'edit' && owner && allowed ? (
          <MessageEdit key={m.id} chat={chat} message={m} close={dismiss} saved={feed.edited} />
        ) : (
          <Markdown
            text={m.contentMd}
            names={m.names}
            open={
              p.onOpen &&
              ((name) => p.onOpen!(name.kind === 'issue' ? 'issue' : 'board', name.id, name.projectId))
            }
          />
        )}
        {m.editedAt && <small title={stamp(m.editedAt)}>{tr('Edited')}</small>}
        {m.pending ? (
          <>
            {m.attachments.map((f) => (
              <small key={f.id} className="bz-file-name">
                {tr('Attachment · {filename}', { filename: f.filename })}
              </small>
            ))}
            {chat.outbox.recovery.temporary.has(m.id) && (
              <small role="status">
                {tr('This text is only kept in this window. Reloading loses it.')}
              </small>
            )}
            <DeliveryNotice
              row={m}
              retry={room.canWrite ? feed.retry : undefined}
              remove={feed.remove}
            />
          </>
        ) : (
          <>
            {m.attachments?.map((f) => (
              <Attachment key={f.id} path={path} file={f} />
            ))}
            <Answering chat={chat} message={m} />
            <Undo chat={chat} message={m} />
            <div className="aw-actions">
              {[...reactions].map(([symbol, ids]) => {
                const mine = ids.includes(p.userId)
                const authors = mine ? [p.userId, ...ids.filter((id) => id !== p.userId)] : ids
                const names = authors.map((id) => (id === p.userId ? tr('Me') : nameOf(id))).join(', ')
                return (
                  <button
                    className="bz-reaction"
                    key={symbol}
                    aria-pressed={mine}
                    aria-disabled={!allowed || busy}
                    title={names}
                    data-people={names}
                    onClick={(e) => {
                      if (!allowed || busy) return
                      if (mine && ids.length === 1) e.currentTarget.closest('article')?.focus()
                      react(symbol)
                    }}
                  >
                    {symbol} {ids.length}
                  </button>
                )
              })}
              {hasSummary && (
                <button className="aw-reply" onClick={reply}>
                  <ReplySummary
                    count={m.replyCount}
                    participants={m.participants?.map((r) => r.author) ?? []}
                    unread={summaryUnread}
                    draft={hasDraft}
                  />
                </button>
              )}
              {(m.linkedIssue || m.linkedIssueId) && <IssueChip chat={chat} message={m} />}
            </div>
          </>
        )}
      </div>
      {!m.pending && action !== 'edit' && (
        <div className="bz-toolbar" role="group" aria-label={tr('Quick actions')}>
          {allowed && (
            <button
              title={tr('React (R)')}
              aria-label={tr('React')}
              onClick={(e) => popup(e.currentTarget, 'emoji')}
            >
              <SmilePlus />
            </button>
          )}
          {!root && (
            <button
              className="bz-reply"
              title={tr('Reply (T)')}
              aria-label={hasSummary ? tr('Open thread') : tr('Reply')}
              onClick={reply}
            >
              <MessageSquare />
            </button>
          )}
          <button title={tr('Copy link')} aria-label={tr('Copy link')} onClick={() => copy(link)}>
            <Link />
          </button>
          <button
            className="aw-menu"
            title={tr('Message actions')}
            aria-label={tr('Message actions')}
            aria-haspopup="dialog"
            onClick={(e) => popup(e.currentTarget, 'menu')}
          >
            <MoreHorizontal />
          </button>
        </div>
      )}
      {(action === 'menu' || action === 'emoji') && (
        <Popup key={action} {...point} close={dismiss}>
          <div className="aw-menuitems aw-pad">
            {action === 'emoji' && (
              <input
                aria-label={tr('Search emoji')}
                placeholder={tr('Search emoji')}
                value={filter}
                onChange={(e) => find(e.target.value)}
              />
            )}
            {allowed && (
              <div className="bz-emojis">
                {emoji
                  .filter(([, hint]) => action === 'menu' || hint.includes(filter.toLowerCase()))
                  .slice(0, action === 'menu' ? 5 : 24)
                  .map(([symbol, hint]) => (
                    <button
                      key={symbol}
                      title={hint}
                      aria-pressed={reactions.get(symbol)?.includes(p.userId) ?? false}
                      onClick={() => react(symbol)}
                    >
                      {symbol}
                    </button>
                  ))}
                {action === 'menu' && (
                  <button aria-label={tr('More reactions')} onClick={() => show('emoji')}>
                    <SmilePlus />
                  </button>
                )}
              </div>
            )}
            {action === 'menu' && (
              <>
                <button onClick={reply}>
                  <MessageSquare />
                  {tr('Reply')}
                </button>
                {rooms.some((r) => r.canWrite) && (
                  <button onClick={() => show('forward')}>
                    <Forward />
                    {tr('Forward message')}
                  </button>
                )}
                <button onClick={() => copy(link)}>
                  <Link />
                  {tr('Copy link')}
                </button>
                <button onClick={() => copy(m.contentMd)}>
                  <Copy />
                  {tr('Copy text§message')}
                </button>
                <button onClick={unread}>
                  <Mail />
                  {tr('Mark unread from here')}
                </button>
                <button
                  onClick={() => {
                    update({ mutedThreads: { ...prefs.mutedThreads, [thread]: !muted } })
                    show(undefined)
                  }}
                >
                  {muted ? <Bell /> : <BellOff />}
                  {muted ? tr('Follow thread') : tr('Stop following thread')}
                </button>
                {allowed && (
                  <button
                    onClick={() =>
                      run(async () =>
                        feed.upsert(
                          await roomMutation<Row>(p, room, url, 'PATCH', { isPinned: !m.isPinned })
                        )
                      )
                    }
                  >
                    <Pin />
                    {m.isPinned ? tr('Unpin') : tr('Pin message')}
                  </button>
                )}
                {allowed && !m.linkedIssueId && !m.linkedIssue && (
                  <button disabled={!project} onClick={promote}>
                    <CircleDot />
                    {tr('Make it an issue')}
                  </button>
                )}
                {!p.compact && project && p.onBoard && (
                  <button
                    className="aw-board"
                    onClick={() => {
                      show(undefined)
                      p.onBoard?.(project, { refType: 'thread', refId: m.id, title: safe })
                    }}
                  >
                    <Link />
                    {tr('Add to the board')}
                  </button>
                )}
                {(p.onReview || p.onDelegate) && (
                  <button
                    onClick={() => {
                      show(undefined)
                      if (p.onReview) p.onReview({ kind: 'thread', id: m.id }, project)
                      else p.onDelegate?.(tr('Take on what this thread asks for.'), project)
                    }}
                  >
                    <Sparkles />
                    {tr('Hand over to {companionName}', { companionName })}
                  </button>
                )}
                {owner && allowed && (
                  <>
                    <button onClick={() => show('edit')}>
                      <Pencil />
                      {tr('Edit message')}
                    </button>
                    {!m.replyCount && (
                      <button
                        onClick={() =>
                          run(async () => {
                            await roomMutation(p, room, url, 'DELETE')
                            feed.remove(m.id)
                            notify(tr('Message deleted.'), async () =>
                              feed.upsert(await roomMutation<Row>(p, room, url + '/restore', 'POST', {}))
                            )
                          })
                        }
                      >
                        <Trash2 />
                        {tr('Delete message')}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </Popup>
      )}
      {action === 'forward' && <ForwardDialog chat={chat} source={m.id} link={link} close={dismiss} />}
      {action === 'copy' && (
        <Overlay title={tr('Copy it yourself')} close={dismiss}>
          <div className="aw-pad bz-copy">
            <p>
              {tr(
                'The clipboard is blocked. Select the text below and press Ctrl+C or ⌘C. On a phone, press and hold to copy.'
              )}
            </p>
            <textarea
              data-autofocus=""
              readOnly
              aria-label={tr('Text to copy')}
              value={manualCopy}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        </Overlay>
      )}
    </Tag>
  )
}

/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted message actions, reactor order, focus handoff and summaries to Aibo channel permissions, native dialogs and REST.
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
import { Overlay, stamp, write } from '../shared.tsx'
import { viewerHeaders, type Chat, type Row, type useFeed } from '../feed.ts'
import { Avatar, clock, DeliveryNotice, nameOf, ReplySummary } from './timeline.tsx'
import { Attachment } from './attachments.tsx'
import { Markdown } from './markdown.tsx'
import { useBuzz } from './context.ts'
import { draftKey, useHasDraft } from './preferences.ts'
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
      aria-label="메시지 작업"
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
  const { prefs, update, rooms, notify } = useBuzz()
  const [action, show] = useState<Action>()
  const [point, at] = useState({ x: 0, y: 0 })
  const [value, edit] = useState(m.contentMd)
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
  const author = nameOf(w.people, m.authorId)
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
  const safe = room.kind === 'public' ? m.contentMd.slice(0, 120) : '비공개 대화'
  const reactions = new Map<string, string[]>()
  for (const r of m.reactions ?? [])
    reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.userId])
  function run(fn: () => Promise<void>, keep = false) {
    if (busy) return
    if (!keep) show(undefined)
    lock(true)
    void w
      .run(async () => {
        await fn()
        if (keep) dismiss()
      })
      .finally(() => lock(false))
  }
  function react(symbol: string) {
    if (!allowed) return
    run(async () => feed.upsert(await write<Row>(p.client, url + '/reactions', { emoji: symbol })))
  }
  function promote() {
    run(async () => {
      const issue = await p.client.request<Issue & { linkedIssue: IssueLink }>(url + '/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...viewerHeaders(p, room) },
        body: JSON.stringify({ projectId: project })
      })
      if (chat.outbox.revoked) return
      feed.upsert({ ...m, linkedIssueId: issue.id, linkedIssue: issue.linkedIssue })
      p.onOpen?.('issue', issue.id, issue.projectId)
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
        notify('클립보드에 복사했습니다.')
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
          edit(m.contentMd)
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
            {m.authorType === 'aibo' && <small>아이보</small>}
            <time title={stamp(m.createdAt)} dateTime={m.createdAt}>
              {clock(m.createdAt)}
            </time>
            {m.isPinned && <Pin aria-label="고정됨" />}
            {m.sharedToChannel && <small>스레드에서 공유</small>}
          </div>
        )}
        {m.replyToId && (
          <div className="bz-context">
            {m.quote
              ? nameOf(w.people, m.quote.authorId) + ' · ' + m.quote.excerpt
              : '원래 답글을 볼 수 없습니다.'}
          </div>
        )}
        {action === 'edit' ? (
          <form
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                if (!e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  dismiss()
                }
              }
            }}
            onSubmit={(e) => {
              e.preventDefault()
              if (value.trim())
                run(
                  async () =>
                    feed.upsert(await write<Row>(p.client, url, { contentMd: value }, 'PATCH')),
                  true
                )
            }}
          >
            <textarea
              autoFocus
              aria-label="메시지 수정"
              name="contentMd"
              maxLength={32768}
              value={value}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  e.preventDefault()
                  if (!e.repeat) e.currentTarget.form?.requestSubmit()
                }
              }}
            />
            <button type="button" onClick={dismiss}>
              취소
            </button>
            <button className="aw-primary" disabled={busy || !value.trim()}>
              저장
            </button>
          </form>
        ) : (
          <Markdown text={m.contentMd} />
        )}
        {m.editedAt && <small title={stamp(m.editedAt)}>수정됨</small>}
        {m.pending ? (
          <>
            {m.attachments.map((f) => (
              <small key={f.id} className="bz-file-name">
                첨부 · {f.filename}
              </small>
            ))}
            {chat.outbox.recovery.temporary.has(m.id) && (
              <small role="status">이 글은 이 창에서만 보관됩니다. 새로고침하면 사라집니다.</small>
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
            <div className="aw-actions">
              {[...reactions].map(([symbol, ids]) => {
                const mine = ids.includes(p.userId)
                const authors = mine ? [p.userId, ...ids.filter((id) => id !== p.userId)] : ids
                const names = authors
                  .map((id) => (id === p.userId ? '나' : nameOf(w.people, id)))
                  .join(', ')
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
              {m.authorId === p.userId && m.clientMsgId && feed.waiting.has(m.clientMsgId) && (
                <small role="status">아마데우스 응답 대기 중…</small>
              )}
              {hasSummary && (
                <button className="aw-reply" onClick={reply}>
                  <ReplySummary
                    count={m.replyCount}
                    participants={m.participants?.map((r) => r.author) ?? []}
                    people={w.people}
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
        <div className="bz-toolbar" role="group" aria-label="빠른 작업">
          {allowed && (
            <button
              title="반응 추가 (R)"
              aria-label="반응 추가"
              onClick={(e) => popup(e.currentTarget, 'emoji')}
            >
              <SmilePlus />
            </button>
          )}
          {!root && (
            <button title="답글 (T)" aria-label={hasSummary ? '스레드 열기' : '답글'} onClick={reply}>
              <MessageSquare />
            </button>
          )}
          <button title="링크 복사" aria-label="링크 복사" onClick={() => copy(link)}>
            <Link />
          </button>
          <button
            className="aw-menu"
            title="메시지 작업"
            aria-label="메시지 작업"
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
                aria-label="이모지 검색"
                placeholder="이모지 검색"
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
                  <button aria-label="다른 반응" onClick={() => show('emoji')}>
                    <SmilePlus />
                  </button>
                )}
              </div>
            )}
            {action === 'menu' && (
              <>
                <button onClick={reply}>
                  <MessageSquare />
                  답글
                </button>
                {rooms.some((r) => r.canWrite && !r.isSolo) && (
                  <button onClick={() => show('forward')}>
                    <Forward />
                    메시지 전달
                  </button>
                )}
                <button onClick={() => copy(link)}>
                  <Link />
                  링크 복사
                </button>
                <button onClick={() => copy(m.contentMd)}>
                  <Copy />
                  내용 복사
                </button>
                <button onClick={unread}>
                  <Mail />
                  여기부터 미확인
                </button>
                <button
                  onClick={() => {
                    update({ mutedThreads: { ...prefs.mutedThreads, [thread]: !muted } })
                    show(undefined)
                  }}
                >
                  {muted ? <Bell /> : <BellOff />}
                  {muted ? '스레드 구독' : '스레드 구독 해제'}
                </button>
                {allowed && !room.isSolo && (
                  <button
                    onClick={() =>
                      run(async () =>
                        feed.upsert(await write<Row>(p.client, url, { isPinned: !m.isPinned }, 'PATCH'))
                      )
                    }
                  >
                    <Pin />
                    {m.isPinned ? '고정 해제' : '메시지 고정'}
                  </button>
                )}
                {allowed && !m.linkedIssueId && !m.linkedIssue && (
                  <button disabled={!project} onClick={promote}>
                    <CircleDot />
                    이슈로 만들기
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
                    보드에 참조 추가
                  </button>
                )}
                {p.onDelegate && (
                  <button
                    onClick={() => {
                      show(undefined)
                      p.onDelegate?.('스레드 위임: ' + m.id, project)
                    }}
                  >
                    <Sparkles />
                    아이보에게 위임
                  </button>
                )}
                {owner && allowed && (
                  <>
                    <button
                      onClick={() => {
                        edit(m.contentMd)
                        show('edit')
                      }}
                    >
                      <Pencil />
                      메시지 수정
                    </button>
                    {!m.replyCount && (
                      <button
                        onClick={() =>
                          run(async () => {
                            await p.client.request(url, { method: 'DELETE' })
                            feed.remove(m.id)
                            notify('메시지를 삭제했습니다.', async () =>
                              feed.upsert(await write<Row>(p.client, url + '/restore', {}))
                            )
                          })
                        }
                      >
                        <Trash2 />
                        메시지 삭제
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
        <Overlay title="직접 복사" close={dismiss}>
          <div className="aw-pad bz-copy">
            <p>
              클립보드 접근이 차단됐습니다. 아래 내용을 선택해 Ctrl+C 또는 ⌘C를 누르세요. 휴대폰에서는
              길게 눌러 복사하세요.
            </p>
            <textarea
              data-autofocus=""
              readOnly
              aria-label="복사할 내용"
              value={manualCopy}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
        </Overlay>
      )}
    </Tag>
  )
}

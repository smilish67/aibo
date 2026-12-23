/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Mapped timeline boundaries, empty states, pin errors and thread composition to Aibo feeds and pane placement.
 * 2026-12-20: Gate invitations on available recipients and suppress writing on denied history.
 * 2026-12-20: Explain the stable mention in empty channels and identify the Solo companion.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ChannelTimeline.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ThreadPanel.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/pins-panel.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AtSign,
  ChevronDown,
  Hash,
  Lock,
  MessageSquare,
  MessagesSquare,
  PanelRight,
  Pin,
  Search,
  Sparkles,
  Star,
  Users,
  X,
  Maximize2,
  PanelBottom,
  Menu
} from 'lucide-react'
import { tr } from '@aibo/words'
import { useData, Empty, stamp } from '../shared.tsx'
import {
  useFeed,
  markRead,
  roomMutation,
  identity,
  type Chat,
  type Room,
  type Mode,
  type Row
} from '../feed.ts'
import { useBuzz } from './context.ts'
import { Composer } from './composer.tsx'
import { useIssueLinks } from './issue-link.tsx'
import { MessageItem } from './message.tsx'
import { calendarDay, dateLabel, continuesMessageGroup, JumpToLatestButton } from './timeline.tsx'

export const roomIcon = (room: Room) =>
  room.isSolo
    ? Sparkles
    : { public: Hash, private: Lock, dm: MessageSquare, group_dm: MessagesSquare }[room.kind]
const labels = {
  public: tr('Public channel'),
  private: tr('Private channel'),
  dm: tr('Direct message'),
  group_dm: tr('Group message')
}
export const kindOf = (room: Room) => (room.isSolo ? 'Solo' : labels[room.kind])
function Beginning({ chat, empty }: { chat: Chat; empty: boolean }) {
  const { room, w, members, p } = chat
  const { options, nameOf, companionName } = useBuzz()
  const Icon = roomIcon(room)
  const joined = !!room.joinedAt
  const canInvite =
    room.createdBy === p.userId &&
    room.canWrite &&
    members.length > 0 &&
    w.people.some((x) => !members.some((member) => member.userId === x.id))
  const dm = room.kind.endsWith('dm')
  return (
    <div className="bz-begin">
      <h3>
        <Icon />
        {room.name}
      </h3>
      <div>
        {kindOf(room)} ·{' '}
        {room.isSolo
          ? companionName === tr('Aibo')
            ? tr('Aibo and me')
            : tr('{companionName} and me', { companionName })
          : dm
            ? members.map((x) => x.name).join(', ')
            : tr('Opened by {nameOf}', { nameOf: nameOf(room.createdBy) })}{' '}
        · {stamp(room.createdAt)}
      </div>
      {room.topic && <p>{room.topic}</p>}
      {empty && (
        <p>
          {!room.canWrite
            ? tr('No messages yet')
            : dm || room.isSolo
              ? tr('Write the first one')
              : tr('Call @Aibo and it joins in')}
        </p>
      )}
      {!dm && !room.isSolo && (
        <div className="aw-actions">
          {room.kind === 'public' && !joined && room.canWrite && (
            <button
              onClick={() =>
                void w.run(async () => {
                  await roomMutation(p, room, chat.path + '/members/' + p.userId, 'PUT', {})
                  w.reload()
                })
              }
            >
              <Users />
              {tr('Join channel')}
            </button>
          )}
          {canInvite && (
            <button onClick={() => options(room)}>
              <Users />
              {tr('Invite members')}
            </button>
          )}
          <button onClick={() => options(room)}>{tr('About this conversation')}</button>
        </div>
      )}
    </div>
  )
}
function Feed({ chat, source }: { chat: Chat; source?: Row }) {
  const feed = useFeed(chat)
  const { room, mode, parent } = chat
  const older = feed.more && (
    <button className="bz-older" onClick={() => void feed.older()}>
      {feed.pageError
        ? tr('Try again')
        : feed.gapBefore
          ? tr('Load messages in between')
          : tr('Earlier messages')}
    </button>
  )
  const [target, setTarget] = useState<Row>()
  const { prefs, update } = useBuzz()
  return (
    <>
      <div className="bz-history">
        <div
          className="aw-scroll aw-feed"
          role="log"
          tabIndex={0}
          aria-label={parent ? tr('Replies') : tr('Messages')}
          ref={feed.list}
          onScroll={feed.scroll}
        >
          <div className="bz-timeline">
            {source && (
              <>
                <MessageItem root m={source} chat={chat} feed={feed} target={setTarget} />
                <div className="bz-divider">
                  {tr('{replyCount} {replyCount/reply/replies}{note}', {
                    replyCount: source.replyCount,
                    note: feed.rows[0] && !feed.more ? ' · ' + dateLabel(feed.rows[0].createdAt) : ''
                  })}
                </div>
              </>
            )}
            {!feed.gapBefore && older}
            {feed.error ? (
              <>
                <div className="bz-state" role="alert">
                  {feed.error === 'denied'
                    ? tr("You aren't allowed to see the messages.")
                    : tr("Couldn't load the messages.")}
                  <button onClick={feed.reload}>{tr('Try again')}</button>
                </div>
                {feed.error === 'offline' &&
                  feed.rows
                    .filter((row) => row.pending)
                    .map((row) => (
                      <MessageItem
                        key={identity(row)}
                        chat={chat}
                        m={row}
                        feed={feed}
                        target={setTarget}
                      />
                    ))}
              </>
            ) : feed.loading && !feed.rows.length ? (
              <Empty loading />
            ) : (
              <>
                {!feed.loading && !feed.more && !parent && mode === 'main' && (
                  <Beginning chat={chat} empty={!feed.rows.length} />
                )}
                {!feed.rows.length && mode !== 'main' && (
                  <p className="bz-state">
                    {chat.search
                      ? tr('No message matches.')
                      : mode === 'pinned'
                        ? tr('Nothing is pinned.')
                        : tr('Nobody mentioned you.')}
                  </p>
                )}
                {!feed.rows.length && parent && room.canWrite && (
                  <p className="bz-state">{tr('Write the first reply.')}</p>
                )}
                {feed.rows.map((m, i) => {
                  const gap = feed.gapBefore === m.id
                  const previous = gap ? undefined : feed.rows[i - 1]
                  const startsDay =
                    !previous || calendarDay(m.createdAt) !== calendarDay(previous.createdAt)
                  const boundary = feed.boundary === m.id && mode === 'main'
                  return (
                    <Fragment key={identity(m)}>
                      {gap && older}
                      {startsDay && (!source || i > 0 || feed.more) && (
                        <div className="bz-divider">
                          <time>{dateLabel(m.createdAt)}</time>
                        </div>
                      )}
                      {boundary && (
                        <div className="bz-divider bz-new" data-new-messages-boundary="">
                          <span>{tr('New messages')}</span>
                          {chat.manual && (
                            <button
                              onClick={() =>
                                void chat.w.run(async () => {
                                  if (room.unreadCount && room.latestId)
                                    await markRead(chat.p, room, chat.path, room.latestId)
                                  update({ manual: { ...prefs.manual, [room.id]: '' } })
                                  chat.w.reload()
                                })
                              }
                            >
                              {tr('Mark as read')}
                            </button>
                          )}
                        </div>
                      )}
                      <MessageItem
                        chat={chat}
                        m={m}
                        feed={feed}
                        grouped={!boundary && mode === 'main' && continuesMessageGroup(previous, m)}
                        target={setTarget}
                      />
                    </Fragment>
                  )
                })}
              </>
            )}
          </div>
        </div>
        <JumpToLatestButton
          visible={feed.jump}
          newMessageCount={feed.newCount}
          onClick={feed.jumpToLatest}
        />
      </div>
      {mode === 'main' &&
        feed.error !== 'denied' &&
        (room.canWrite ? (
          <Composer chat={chat} feed={feed} target={target} consume={() => setTarget(undefined)} />
        ) : (
          <div className="bz-state">
            {room.archivedAt
              ? tr('This conversation is archived.')
              : tr('This conversation is read only.')}
          </div>
        ))}
    </>
  )
}
export function Conversation({
  room,
  focus,
  covered,
  overlay,
  navigate,
  changeFocus,
  selection
}: {
  room: Room
  focus?: Row
  covered: boolean
  overlay: boolean
  navigate: () => void
  changeFocus: (id?: string) => void
  selection: number
}) {
  const { p, w, prefs, savedThread, update, session, options, explore, settings } = useBuzz()
  const outbox = session.forRoom(room)
  const [mode, setMode] = useState<Mode>('main')
  const [search, find] = useState('')
  const [parent, open] = useState<string>()
  const [spot, highlight] = useState<Row>()
  const [placement, place] = useState(prefs.thread)
  const [target, setTarget] = useState<string>()
  const main = useRef<HTMLElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const project =
    room.projectId ?? target ?? w.current ?? (w.projects.length === 1 ? w.projects[0].id : undefined)
  const path = w.path + '/channels/' + room.id
  const members = useData<Chat['members']>(p.client, path + '/members', w.version)
  const source = useData<Row>(p.client, parent ? w.path + '/messages/' + parent : undefined, w.version)
  const Icon = roomIcon(room)
  function thread(id: string, m?: Row) {
    changeFocus(m?.id ?? id)
    display(id, m)
  }
  function display(id: string, m?: Row, next = prefs.thread) {
    if (parent !== id) place(next)
    open(id)
    highlight(m)
  }
  const restoreComposer = useRef(false)
  function close() {
    restoreComposer.current = true
    changeFocus()
    open(undefined)
    highlight(undefined)
  }
  // Restore focus as soon as React removes the thread and releases inert.
  // A split-pane user may already be working elsewhere.
  useLayoutEffect(() => {
    if (parent || !restoreComposer.current) return
    restoreComposer.current = false
    if (covered || document.activeElement !== document.body) return
    const pane = main.current
    const target = pane?.querySelector('.aw-composer textarea') ?? pane?.querySelector('.bz-title')
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }, [parent, covered])
  function moveThread(next: typeof placement) {
    place(next)
    inspector.current
      ?.querySelector<HTMLTextAreaElement>('.aw-composer textarea')
      ?.focus({ preventScroll: true })
  }
  function switchMode(next: Mode) {
    setMode(mode === next ? 'main' : next)
    find('')
  }
  const previousSelection = useRef(selection)
  useEffect(() => {
    if (focus && focus.channelId === room.id) {
      // A wide host link (board, spotlight or restored URL) needs the
      // original timeline and its delivery controls alongside the reply.
      const split = p.focusId === focus.id && !overlay && !savedThread
      display(focus.parentMessageId ?? focus.id, focus, split ? 'right' : prefs.thread)
      setMode('main')
    } else if (selection !== previousSelection.current) {
      open(undefined)
      highlight(undefined)
    }
    previousSelection.current = selection
  }, [focus, selection])
  useEffect(() => {
    if (!parent || covered) return
    const key = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        close()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [parent, covered])
  const issueLinks = useIssueLinks(p, room, path)
  // A completed request may update the server even after its origin is
  // gone. Only navigate if the user never left this exact selection.
  const location = useRef(0)
  useLayoutEffect(() => {
    // Capture before menus, editors and the desktop can consume the event.
    // A later action wins even if it ends before the receipt arrives.
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true, passive: true }
    const supersede = () => {
      location.current++
    }
    for (const event of [
      'pointerdown',
      'click',
      'contextmenu',
      'keydown',
      'focusin',
      'beforeinput',
      'input',
      'change',
      'compositionstart',
      'cut',
      'paste',
      'dragstart',
      'drop',
      'wheel'
    ])
      window.addEventListener(event, supersede, options)
    window.addEventListener('blur', supersede, { signal: controller.signal })
    document.addEventListener('visibilitychange', supersede, options)
    return () => controller.abort()
  }, [])
  useLayoutEffect(
    () => () => {
      location.current++
    },
    [p.client, p.currentProjectId, project, selection, parent, spot?.id, mode, search, covered]
  )
  const chat: Chat = {
    p,
    w,
    room,
    path,
    project,
    thread,
    trackLocation() {
      const start = location.current
      return () => !outbox.revoked && !document.hidden && location.current === start
    },
    mode,
    members: members.data ?? [],
    manual: prefs.manual[room.id],
    outbox,
    issueLinks,
    onCommand: (cmd) => {
      if (cmd === 'search') explore('search', room.id)
      if (cmd === 'pins') switchMode('pinned')
      if (cmd === 'members') options(room)
      if (cmd === 'settings') settings()
    }
  }
  const unsent = [...outbox.rows.values()].find(
    (row) => row.parentMessageId && row.parentMessageId !== parent
  )
  const mainCovered = !!parent && (placement !== 'right' || overlay)
  const starred = prefs.placement[room.id] === 'starred'
  return (
    <div
      className="aw-body bz-conversation"
      inert={covered}
      data-placement={parent ? placement : undefined}
    >
      <section ref={main} className="aw-conversation bz-pane" inert={mainCovered}>
        <header className="bz-header">
          <button className="bz-mobile bz-open" aria-label={tr('Open conversations')} onClick={navigate}>
            <Menu />
          </button>
          <button
            className="bz-title"
            data-aibo-room={room.id}
            data-aibo-joined={room.kind === 'public' ? undefined : (room.joinedAt ?? undefined)}
            title={tr('About this conversation')}
            onClick={() => options(room)}
          >
            <Icon />
            <strong>{room.name}</strong>
            <ChevronDown />
          </button>
          <button
            className="bz-star"
            title={tr('Favourites')}
            aria-label={tr('Favourites')}
            aria-pressed={starred}
            onClick={() =>
              update({ placement: { ...prefs.placement, [room.id]: starred ? '' : 'starred' } })
            }
          >
            <Star fill={starred ? 'currentColor' : 'none'} />
          </button>
          <span className="bz-subject">
            {room.topic || w.projects.find((i) => i.id === room.projectId)?.name}
          </span>
          {!room.projectId && (
            <select
              className="bz-project"
              aria-label={tr('Project for issues and handed-over work')}
              value={project ?? ''}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option disabled value="">
                {tr('For project')}
              </option>
              {w.projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
          <button
            className="bz-members"
            title={tr('Members')}
            aria-label={tr('Members')}
            onClick={() => options(room)}
          >
            <Users />
            {room.memberCount}
          </button>
          {!room.isSolo && (
            <button
              title={tr('Pinned messages')}
              aria-label={tr('Pinned messages')}
              aria-pressed={mode === 'pinned'}
              onClick={() => switchMode('pinned')}
            >
              <Pin />
            </button>
          )}
          <button
            title={tr('Mentions of me')}
            aria-label={tr('Mentions of me')}
            aria-pressed={mode === 'mentions'}
            onClick={() => switchMode('mentions')}
          >
            <AtSign />
          </button>
          <button
            title={tr('Search this conversation')}
            aria-label={tr('Search this conversation')}
            onClick={() => explore('search', room.id)}
          >
            <Search />
          </button>
        </header>
        {unsent?.parentMessageId && (
          <button className="bz-unsent" onClick={() => thread(unsent.parentMessageId!)}>
            {unsent.pending === 'sending' ? tr('See replies being sent') : tr('See unsent replies')}
          </button>
        )}
        {mode !== 'main' && (
          <div className="bz-filter">
            <strong>{mode === 'pinned' ? tr('Pinned messages') : tr('Mentions of me')}</strong>
            <input
              maxLength={200}
              placeholder={tr('Search in the results')}
              aria-label={tr('Search in the results')}
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            <button aria-label={tr('Close list')} onClick={() => switchMode('main')}>
              <X />
            </button>
          </div>
        )}
        <Feed
          key={mode + search}
          chat={{
            ...chat,
            search,
            visible: !covered && !mainCovered,
            focus: focus && !focus.parentMessageId ? focus : undefined
          }}
        />
      </section>
      {parent && (
        <aside
          ref={inspector}
          className="aw-detail aw-thread bz-pane"
          data-aibo-thread={source.data?.id === parent ? parent : undefined}
          data-aibo-joined={room.kind === 'public' ? undefined : (room.joinedAt ?? undefined)}
          aria-label={tr('Threads')}
        >
          <header className="bz-header">
            <strong>{tr('Threads')}</strong>
            <span className="bz-subject">{room.name}</span>
            <button
              aria-label={tr('Open above the conversation')}
              title={tr('Open above the conversation')}
              aria-pressed={placement === 'sheet'}
              onClick={() => moveThread('sheet')}
            >
              <PanelBottom />
            </button>
            <button
              aria-label={tr('Open in place')}
              title={tr('Open in place')}
              aria-pressed={placement === 'main'}
              onClick={() => moveThread('main')}
            >
              <Maximize2 />
            </button>
            <button
              aria-label={tr('Open at the right')}
              title={tr('Open at the right')}
              aria-pressed={placement === 'right'}
              onClick={() => moveThread('right')}
            >
              <PanelRight />
            </button>
            <button aria-label={tr('Close thread')} title={tr('Close thread')} onClick={close}>
              <X />
            </button>
          </header>
          {source.data?.channelId === room.id ? (
            <Feed
              key={parent}
              chat={{ ...chat, mode: 'main', parent, focus: spot, visible: !covered }}
              source={source.data}
            />
          ) : source.error ? (
            <div className="bz-state" role="alert">
              {tr("You can't see the original message.")}
              <button onClick={w.reload}>{tr('Try again')}</button>
            </div>
          ) : (
            <Empty loading />
          )}
        </aside>
      )}
    </div>
  )
}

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
  public: '공개 채널',
  private: '비공개 채널',
  dm: '다이렉트 메시지',
  group_dm: '그룹 메시지'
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
          ? companionName === '아이보'
            ? '아이보와 나'
            : '나와 ' + companionName
          : dm
            ? members.map((x) => x.name).join(', ')
            : nameOf(room.createdBy) + ' 님이 개설'}{' '}
        · {stamp(room.createdAt)}
      </div>
      {room.topic && <p>{room.topic}</p>}
      {empty && (
        <p>
          {!room.canWrite
            ? '아직 메시지가 없어요'
            : dm || room.isSolo
              ? '첫 메시지를 남겨 보세요'
              : '@아이보로 부르면 함께 이야기해요'}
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
              채널 참여
            </button>
          )}
          {canInvite && (
            <button onClick={() => options(room)}>
              <Users />
              멤버 초대
            </button>
          )}
          <button onClick={() => options(room)}>대화 정보</button>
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
      {feed.pageError ? '다시 시도' : feed.gapBefore ? '사이의 메시지 불러오기' : '이전 메시지'}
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
          aria-label={parent ? '답글 목록' : '메시지 목록'}
          ref={feed.list}
          onScroll={feed.scroll}
        >
          <div className="bz-timeline">
            {source && (
              <>
                <MessageItem root m={source} chat={chat} feed={feed} target={setTarget} />
                <div className="bz-divider">
                  답글 {source.replyCount}개
                  {feed.rows[0] && !feed.more ? ' · ' + dateLabel(feed.rows[0].createdAt) : ''}
                </div>
              </>
            )}
            {!feed.gapBefore && older}
            {feed.error ? (
              <>
                <div className="bz-state" role="alert">
                  {feed.error === 'denied'
                    ? '메시지를 볼 권한이 없어요.'
                    : '메시지를 불러오지 못했어요.'}
                  <button onClick={feed.reload}>다시 시도</button>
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
                      ? '일치하는 메시지가 없어요.'
                      : mode === 'pinned'
                        ? '고정된 메시지가 없어요.'
                        : '나를 멘션한 메시지가 없어요.'}
                  </p>
                )}
                {!feed.rows.length && parent && room.canWrite && (
                  <p className="bz-state">첫 답글을 남겨 보세요.</p>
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
                          <span>새 메시지</span>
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
                              읽음 처리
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
          <div className="bz-state">{room.archivedAt ? '보관된 대화예요.' : '읽기 전용 대화예요.'}</div>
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
          <button className="bz-mobile" aria-label="대화 목록 열기" onClick={navigate}>
            <Menu />
          </button>
          <button
            className="bz-title"
            data-aibo-room={room.id}
            data-aibo-joined={room.kind === 'public' ? undefined : (room.joinedAt ?? undefined)}
            title="대화 정보"
            onClick={() => options(room)}
          >
            <Icon />
            <strong>{room.name}</strong>
            <ChevronDown />
          </button>
          <button
            className="bz-star"
            title="즐겨찾기"
            aria-label="즐겨찾기"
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
              aria-label="이슈와 위임 대상 프로젝트"
              value={project ?? ''}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option disabled value="">
                대상 프로젝트
              </option>
              {w.projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
          <button className="bz-members" title="멤버" aria-label="멤버" onClick={() => options(room)}>
            <Users />
            {room.memberCount}
          </button>
          {!room.isSolo && (
            <button
              title="고정 메시지"
              aria-label="고정 메시지"
              aria-pressed={mode === 'pinned'}
              onClick={() => switchMode('pinned')}
            >
              <Pin />
            </button>
          )}
          <button
            title="내 멘션"
            aria-label="내 멘션"
            aria-pressed={mode === 'mentions'}
            onClick={() => switchMode('mentions')}
          >
            <AtSign />
          </button>
          <button title="대화 검색" aria-label="대화 검색" onClick={() => explore('search', room.id)}>
            <Search />
          </button>
        </header>
        {unsent?.parentMessageId && (
          <button className="bz-unsent" onClick={() => thread(unsent.parentMessageId!)}>
            {unsent.pending === 'sending' ? '전송 중인 답글 보기' : '미전송 답글 보기'}
          </button>
        )}
        {mode !== 'main' && (
          <div className="bz-filter">
            <strong>{mode === 'pinned' ? '고정 메시지' : '내 멘션'}</strong>
            <input
              maxLength={200}
              placeholder="결과에서 검색"
              aria-label="결과에서 검색"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            <button aria-label="목록 닫기" onClick={() => switchMode('main')}>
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
          aria-label="스레드"
        >
          <header className="bz-header">
            <strong>스레드</strong>
            <span className="bz-subject">{room.name}</span>
            <button
              aria-label="대화 위에 열기"
              title="대화 위에 열기"
              aria-pressed={placement === 'sheet'}
              onClick={() => moveThread('sheet')}
            >
              <PanelBottom />
            </button>
            <button
              aria-label="본문에서 열기"
              title="본문에서 열기"
              aria-pressed={placement === 'main'}
              onClick={() => moveThread('main')}
            >
              <Maximize2 />
            </button>
            <button
              aria-label="오른쪽에 열기"
              title="오른쪽에 열기"
              aria-pressed={placement === 'right'}
              onClick={() => moveThread('right')}
            >
              <PanelRight />
            </button>
            <button aria-label="스레드 닫기" title="스레드 닫기" onClick={close}>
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
              원본 메시지를 볼 수 없어요.<button onClick={w.reload}>다시 시도</button>
            </div>
          ) : (
            <Empty loading />
          )}
        </aside>
      )}
    </div>
  )
}

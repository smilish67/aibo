/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted mention, mute and viewing checks to workspace-scoped Aibo socket events.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/notifications/messages.ts
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessagesSquare, Plus, X } from 'lucide-react'
import { type Props, type Person, root, useData, useWork } from './shared.tsx'
import { mentionsName, type Room, type Row } from './feed.ts'
import { Context, type Workspace } from './chat/context.ts'
import { useTransfers } from './chat/transfers.ts'
import { grantKey } from './chat/recovery.ts'
import { useSettings } from './chat/preferences.ts'
import { Sidebar } from './chat/sidebar.tsx'
import { Conversation } from './chat/conversation.tsx'
import { CreateRoom, Preferences, RoomOptions } from './chat/dialogs.tsx'
import { Activity } from './chat/activity.tsx'
import { useDialogBounds } from './chat/surface.ts'
import './chat/style.css'
type ChannelProps = Props & { onFocusChange?: (id?: string) => void }

type Dialog =
  | { type: 'create'; kind: string; group?: string }
  | { type: 'options'; id: string }
  | { type: 'activity' | 'search'; id?: string }
  | { type: 'settings' }
type Notification = { label: string; roomId?: string; messageId?: string; undo?: () => Promise<unknown> }
export function ChannelsView(p: ChannelProps) {
  return <Channels key={JSON.stringify([p.workspaceId, p.userId])} {...p} />
}
function Channels(p: ChannelProps) {
  const work = useWork(p)
  const [membership, refreshMembers] = useState(0)
  const profile = useData<{ role: string }>(p.client, work.path)
  const roster = useData<Person[]>(
    p.client,
    membership ? work.path + '/work-members' : undefined,
    membership
  )
  const w = { ...work, people: roster.data ?? work.people }
  const guest = profile.data?.role === 'guest'

  const settings = useSettings(p)
  const { prefs, focusing } = settings
  const [dialog, show] = useState<Dialog>()
  const [sidebar, open] = useState(false)
  const session = useTransfers(p)
  const [id, choose] = useState<string>()
  const [jump, jumpTo] = useState<{ message?: string; version: number; firstUnread?: boolean }>({
    message: p.focusId,
    version: 0
  })
  const [toast, notify] = useState<Notification>()
  const container = useRef<HTMLElement>(null)
  useDialogBounds(container)
  const [overlay, cover] = useState(false)
  // Keep focus and keyboard routing in sync with the two CSS container
  // breakpoints, including split panes that resize without a window resize.
  useLayoutEffect(() => {
    const root = container.current!
    function resize(width: number) {
      if (width > 710) open(false)
      cover(width <= 920)
    }
    resize(root.clientWidth)
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width))
    observer.observe(root)
    return () => observer.disconnect()
  }, [])
  const restoreList = useRef(false)
  function closeList() {
    restoreList.current = true
    open(false)
  }
  useLayoutEffect(() => {
    if (sidebar || !restoreList.current) return
    restoreList.current = false
    const root = container.current
    const opener = root?.querySelector<HTMLElement>('.bz-mobile[aria-label="대화 목록 열기"]')
    if (opener?.getClientRects().length) opener.focus({ preventScroll: true })
    else root?.querySelector<HTMLElement>('.bz-blank .bz-mobile')?.focus()
  }, [sidebar])
  useLayoutEffect(() => {
    if (!sidebar) return
    const focusList = () =>
      container.current?.querySelector<HTMLInputElement>('.bz-search input')?.focus()
    focusList()
    function route(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') closeList()
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') focusList()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('keydown', route)
    return () => document.removeEventListener('keydown', route)
  }, [sidebar])
  const focused = useData<Row>(
    p.client,
    jump.message ? w.path + '/messages/' + jump.message : undefined,
    jump.version
  )
  const focus = useMemo(
    () => (focused.data && jump.firstUnread ? { ...focused.data, firstUnread: true } : focused.data),
    [focused.data, jump.firstUnread]
  )
  const { data, error } = useData<Room[]>(
    p.client,
    w.path + '/channels' + (w.scope ? '?projectId=' + w.scope : ''),
    w.version
  )
  const rooms = useMemo(() => data?.filter((r) => r.viewerId === p.userId) ?? [], [data, p.userId])
  useLayoutEffect(() => {
    if (data && data.length === rooms.length) session.reconcile(p, rooms, w.scope)
  }, [data, rooms, session, w.scope])
  const resolving = !!jump.message && !focused.data && !focused.error
  const selected = id ?? session.lastRoom(rooms)
  const room = resolving
    ? undefined
    : (rooms.find((r) => r.id === (focused.data?.channelId ?? selected)) ??
      rooms.find((r) => !r.archivedAt && !prefs.hidden[r.id]) ??
      rooms[0])
  function close() {
    show(undefined)
  }
  // The host may echo an internal navigation as a prop. Only an external
  // change should resolve a link again and move the caret into the thread.
  const initial = useRef(true)
  const reported = useRef<{ id?: string }>(undefined)
  const activeFocus = useRef(p.focusId)
  function report(id?: string) {
    activeFocus.current = id
    if (!p.onFocusChange) return
    reported.current = { id }
    p.onFocusChange(id)
  }
  function changeFocus(id?: string) {
    jumpTo((prev) => ({ version: prev.version }))
    report(id)
  }
  // Changing the scope replaces the room list. Capture the previous room
  // before useData clears it, including manually opened threads for which
  // the desktop updates the URL without echoing a new focusId prop.
  const previousScope = useRef(w.scope)
  const previousProject = useRef(room?.projectId)
  useLayoutEffect(() => {
    const prior = previousProject.current
    if (room) previousProject.current = room.projectId
    if (previousScope.current === w.scope) return
    previousScope.current = w.scope
    const message = activeFocus.current
    if (!message || prior === undefined) return
    if (w.scope && prior !== w.scope) changeFocus()
    else jumpTo((prev) => (prev.message === message ? prev : { message, version: prev.version + 1 }))
  }, [room, w.scope])
  function select(next: Room, message?: string, firstUnread = false) {
    report(message)
    session.remember(next)
    choose(next.id)
    jumpTo((prev) => ({ message, firstUnread, version: prev.version + 1 }))
    open(false)
    if (sidebar && !message)
      requestAnimationFrame(() => {
        const root = container.current
        const target = root?.querySelector<HTMLElement>(
          '.aw-thread textarea, .aw-conversation:not([inert]) .aw-composer textarea'
        )
        const nextFocus = target ?? root?.querySelector<HTMLElement>('.bz-title')
        nextFocus?.focus({ preventScroll: true })
      })
  }
  function explore(view: 'activity' | 'search', id?: string) {
    show({ type: view, id })
  }
  useEffect(() => {
    const echo = reported.current
    reported.current = undefined
    if (echo && echo.id === p.focusId) return
    activeFocus.current = p.focusId
    if (p.focusId) w.setScope(undefined)
    if (initial.current) {
      initial.current = false
      return
    }
    jumpTo((prev) => ({ message: p.focusId, version: prev.version + 1 }))
  }, [p.focusId])
  useEffect(() => {
    if (!data || resolving) return
    // Retain the selected room as invitations arrive. A revoked deep link must
    // not silently reopen after a later invitation.
    if (room) {
      choose(room.id)
      session.remember(room)
    }
    if (focused.data && !rooms.some((r) => r.id === focused.data?.channelId))
      jumpTo({ message: undefined, version: 0 })
  }, [data, resolving, focused.data])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => notify(undefined), 5500)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(
    () =>
      p.client.subscribe((e) => {
        if (['channel:message', 'channel:changed', 'auth:notice', 'ws:ready'].includes(e.type))
          w.reload()
        if (
          e.type === 'ws:ready' ||
          e.type === 'auth:notice' ||
          (e.type === 'channel:changed' && !e.messageId)
        )
          refreshMembers((v) => v + 1)
        if (e.type === 'auth:notice') {
          notify(undefined)
          return
        }
        if (e.type !== 'channel:message') return
        const target = rooms.find((r) => r.id === e.channelId)
        const m = e.message as Row
        if (
          toast?.undo ||
          !target?.notifyLevel ||
          target.archivedAt ||
          m.authorId === p.userId ||
          (focusing && !target.isSolo)
        )
          return
        const me = w.people.find((person) => person.id === p.userId)
        const mentioned = me && mentionsName(m.contentMd, me.name)
        if (
          !mentioned &&
          (target.notifyLevel === 'none' ||
            (target.notifyLevel === 'mentions' && !m.parentMessageId) ||
            (m.parentMessageId && prefs.mutedThreads[m.parentMessageId]))
        )
          return
        if (!prefs.viewing && room?.id === target.id && document.visibilityState === 'visible') return
        notify({
          roomId: target.id,
          messageId: m.id,
          label:
            target.name +
            (mentioned ? ' · 나를 멘션했습니다.' : m.parentMessageId ? ' · 새 답글' : ' · 새 메시지')
        })
      }),
    [p.client, w.reload, p.userId, rooms, room?.id, prefs, w.people, focusing, toast]
  )
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open]') ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey
      )
        return
      if ((e.target as Element)?.closest?.('.xterm,[data-terminal]')) return
      switch (e.key.toLowerCase()) {
        case 'f':
          explore('search', room?.id)
          break
        case 't':
          explore('search')
          break
        case 'l': {
          if (sidebar) return
          const input =
            container.current?.querySelector<HTMLTextAreaElement>('.aw-thread .aw-composer textarea') ??
            container.current?.querySelector<HTMLTextAreaElement>('.aw-composer textarea')
          if (!input || input.closest('[inert]') || !input.getClientRects().length) return
          input.focus()
          break
        }
        default:
          return
      }
      e.preventDefault()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [room?.id, sidebar])
  const options = dialog?.type === 'options' ? rooms.find((r) => r.id === dialog.id) : undefined
  const value: Workspace = {
    ...settings,
    p,
    w,
    rooms,
    guest,
    active: room,
    select,
    explore,
    session,
    options: (r) => {
      refreshMembers((v) => v + 1)
      show({ type: 'options', id: r.id })
    },
    settings: () => show({ type: 'settings' }),
    create: (kind = 'public', group) => {
      refreshMembers((v) => v + 1)
      show({ type: 'create', kind, group })
    },
    notify: (label, undo) => notify({ label, undo })
  }
  const source = rooms.find((r) => r.id === toast?.roomId)
  return (
    <Context.Provider value={value}>
      <section
        ref={container}
        className={root(p) + ' bz'}
        aria-label="채널"
        data-density={prefs.compact ? 'compact' : prefs.narrow ? 'narrow' : 'wide'}
      >
        {!dialog && w.notice}
        {settings.unsaved && <small role="alert">설정을 저장할 수 없어 이 창에만 적용합니다.</small>}
        {focused.error && (
          <div className="aw-alert" role="alert">
            연결된 메시지를 찾을 수 없습니다.
            <button onClick={() => changeFocus()}>닫기</button>
          </div>
        )}
        <div className="aw-body bz-layout">
          <Sidebar open={sidebar} close={closeList} />
          {room ? (
            <Conversation
              key={grantKey(room)}
              room={room}
              covered={sidebar}
              overlay={overlay}
              focus={focus?.channelId === room.id ? focus : undefined}
              navigate={() => open(true)}
              changeFocus={changeFocus}
              selection={jump.version}
            />
          ) : (
            <div className="bz-blank" inert={sidebar}>
              {error ? (
                <button onClick={w.reload}>대화 목록을 불러오지 못했습니다. 다시 시도</button>
              ) : !data || resolving ? (
                <small role="status">불러오는 중…</small>
              ) : (
                <>
                  <MessagesSquare />
                  <strong>아직 대화가 없습니다.</strong>
                  {!guest && (
                    <button className="aw-primary" onClick={() => value.create()}>
                      <Plus />새 대화
                    </button>
                  )}
                  <button className="bz-mobile" onClick={() => open(true)}>
                    대화 목록 열기
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {dialog?.type === 'create' && (
          <CreateRoom initial={dialog.kind} group={dialog.group} close={close} />
        )}
        {dialog?.type === 'settings' && <Preferences close={close} />}
        {options && <RoomOptions key={options.id} room={options} close={close} />}
        {(dialog?.type === 'search' || dialog?.type === 'activity') && (
          <Activity search={dialog.type === 'search'} initial={dialog.id} close={close} />
        )}
        {toast && (!toast.roomId || source) && (
          <div className="bz-toast" role="status">
            {source ? (
              <button
                onClick={() => {
                  select(source, toast.messageId)
                  notify(undefined)
                }}
              >
                {toast.label}
              </button>
            ) : (
              toast.label
            )}
            {toast.undo && (
              <button
                onClick={() => {
                  notify(undefined)
                  void w.run(async () => {
                    await toast.undo?.()
                    w.reload()
                  })
                }}
              >
                실행 취소
              </button>
            )}
            <button onClick={() => notify(undefined)} aria-label="알림 닫기">
              <X />
            </button>
          </div>
        )}
      </section>
    </Context.Provider>
  )
}

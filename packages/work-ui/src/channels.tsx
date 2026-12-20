/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted mention, mute and viewing checks to workspace-scoped Aibo socket events.
 * 2026-12-20: Resolve direct room navigation against Core membership before showing a composer.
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
type ChannelProps = Props & {
  initialChannelId?: string
  workspaceWide?: boolean
  onChannelLink?: (id?: string, workspaceWide?: boolean) => void
  onChannelChange?: (id?: string) => void
}

type Jump = { message?: string; version: number; firstUnread?: boolean; missing?: boolean }
type FocusTarget = { id?: string; grant?: string; projectId?: string | null }
type ChannelTarget = { id: string; projectId?: string | null; grant?: string; previous?: string }

// A list refresh can keep the current conversation mounted while loading.
// A message jump always needs a new response, even for the same URL.
function useLookup<T>(client: Props['client'], path: string | undefined, version: number | Jump) {
  const [response, set] = useState<{
    path: string
    version: number | Jump
    data?: T
    error?: 'missing' | 'offline'
  }>()
  useEffect(() => {
    if (!path) {
      set(undefined)
      return
    }
    const request = new AbortController()
    void client.request<T>(path, { signal: request.signal }).then(
      (data) => {
        if (!request.signal.aborted) set({ path, version, data })
      },
      (error) => {
        if (request.signal.aborted) return
        const denied = [401, 403, 404].includes(error?.status)
        set({ path, version, error: denied ? 'missing' : 'offline' })
      }
    )
    return () => request.abort()
  }, [client, path, version])
  const current = response?.path === path ? response : undefined
  const pending = current?.version !== version
  return {
    pending,
    data: pending && typeof version !== 'number' ? undefined : current?.data,
    error: pending ? undefined : current?.error
  }
}

type Dialog =
  | { type: 'create'; kind: string; group?: string }
  | { type: 'options'; id: string }
  | { type: 'activity' | 'search'; id?: string }
  | { type: 'settings' }
type Notification = { label: string; roomId?: string; messageId?: string; undo?: () => Promise<unknown> }
export function ChannelsView(p: ChannelProps) {
  return <Channels key={JSON.stringify([p.workspaceId, p.userId, p.initialChannelId])} {...p} />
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
  const [channel, link] = useState<ChannelTarget | 'missing' | undefined>(
    p.initialChannelId && !p.focusId ? { id: p.initialChannelId } : undefined
  )
  const focusComposer = useRef(!!channel)
  const [jump, jumpTo] = useState<Jump>({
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
  const focused = useLookup<Row>(
    p.client,
    jump.message ? w.path + '/messages/' + jump.message : undefined,
    jump
  )
  const focus = useMemo(
    () => (focused.data && jump.firstUnread ? { ...focused.data, firstUnread: true } : focused.data),
    [focused.data, jump.firstUnread]
  )
  const { data, error, pending } = useLookup<Room[]>(
    p.client,
    w.path + '/channels' + (w.scope ? '?projectId=' + w.scope : ''),
    w.version
  )
  const rooms = useMemo(
    () => data?.filter((r) => r.viewerId === p.userId && r.workspaceId === p.workspaceId) ?? [],
    [data, p.userId, p.workspaceId]
  )
  useLayoutEffect(() => {
    if (data && data.length === rooms.length) session.reconcile(p, rooms, w.scope)
  }, [data, rooms, session, w.scope])
  const resolving = !!jump.message && !focused.data && !focused.error
  const selected = id ?? session.lastRoom(rooms)
  const linked =
    channel && channel !== 'missing'
      ? rooms.find((r) => r.id === channel.id && (!channel.grant || channel.grant === grantKey(r)))
      : undefined
  const narrow =
    channel &&
    channel !== 'missing' &&
    channel.projectId === undefined &&
    !p.workspaceWide &&
    linked?.projectId &&
    linked.projectId === w.current &&
    !w.scope
  const room =
    resolving || narrow
      ? undefined
      : channel
        ? linked
        : (rooms.find((r) => r.id === (focused.data?.channelId ?? selected)) ??
          rooms.find((r) => !r.archivedAt && !prefs.hidden[r.id]) ??
          rooms[0])
  useLayoutEffect(() => {
    if (!focusComposer.current || !room || sidebar || dialog) return
    focusComposer.current = false
    const root = container.current
    const active = document.activeElement
    // A slow lookup must not take the caret back from the assistant or search.
    if (active !== document.body && active !== root?.closest('main') && !active?.closest('.bz-blank'))
      return
    const target =
      root?.querySelector<HTMLElement>('.aw-conversation .aw-composer textarea') ??
      root?.querySelector<HTMLElement>('.bz-title')
    target?.focus({ preventScroll: true })
  }, [room, sidebar, dialog, channel])
  // Only the foreground conversation may open a mention reply automatically.
  const visibleRoomId = !dialog && !(overlay && sidebar) ? room?.id : undefined
  useLayoutEffect(() => {
    p.onChannelChange?.(visibleRoomId)
    return () => p.onChannelChange?.(undefined)
  }, [p.onChannelChange, visibleRoomId])
  function close() {
    show(undefined)
  }
  // The host may echo an internal navigation as a prop. Only an external
  // change should resolve a link again and move the caret into the thread.
  const initial = useRef(true)
  const reported = useRef<{ id?: string }>(undefined)
  const activeFocus = useRef<FocusTarget>({ id: p.focusId })
  function report(id?: string, target = room) {
    activeFocus.current =
      id && target ? { id, grant: grantKey(target), projectId: target.projectId } : { id }
    if (!p.onFocusChange) return
    reported.current = { id }
    p.onFocusChange(id)
  }
  function changeFocus(id?: string) {
    // A thread opened inside a linked room temporarily owns the address.
    // Losing the grant or changing project must also drop its return target.
    if (!room) link(undefined)
    jumpTo((prev) => ({ version: prev.version }))
    report(id)
    if (!id && linked) p.onChannelLink?.(linked.id, !w.scope)
  }
  const previousScope = useRef(w.scope)
  useLayoutEffect(() => {
    const switched = previousScope.current !== w.scope
    previousScope.current = w.scope
    const active = activeFocus.current
    if (switched && jump.missing) jumpTo({ version: jump.version })
    if (channel && !active.id) {
      if (switched && (channel === 'missing' || (w.scope && channel.projectId !== w.scope))) {
        link(undefined)
        focusComposer.current = false
        p.onChannelLink?.()
      } else if (channel !== 'missing') {
        if (switched) p.onChannelLink?.(channel.id, !w.scope)
        if (linked && !channel.grant) {
          link({ ...channel, projectId: linked.projectId, grant: grantKey(linked) })
          if (narrow) w.setScope(linked.projectId!)
        } else if (!linked && !pending && error !== 'offline') {
          // Only a deliberate jump from a known room has a safe return
          // address. Never substitute an arbitrary room for a direct link.
          const previous =
            channel.previous &&
            rooms.find((r) => r.id === channel.previous && !r.archivedAt && !prefs.hidden[r.id])
          if (previous) {
            choose(previous.id)
            session.remember(previous)
            link(undefined)
            notify({ label: '이전 대화로 돌아왔습니다. 방금 본 채널에 더 이상 접근할 수 없습니다.' })
            p.onChannelLink?.(previous.id, !w.scope)
          } else {
            link('missing')
            p.onChannelLink?.()
          }
          focusComposer.current = false
        }
      }
      return
    }
    if (!active.id) return
    // A deliberate project switch supersedes an unresolved initial link.
    // Never infer the link's project from the fallback room.
    if (switched && w.scope && active.projectId !== w.scope) {
      changeFocus()
      return
    }
    if (focused.error === 'missing') {
      report()
      jumpTo({ version: jump.version, missing: true })
      return
    }
    // The host may update only the address, without reflecting a manual
    // thread selection in focusId. Validate that selection's grant too.
    if (data && active.grant && !rooms.some((r) => grantKey(r) === active.grant)) {
      changeFocus()
      return
    }
    if (data && focused.data) {
      const target = rooms.find((r) => r.id === focused.data?.channelId)
      if (!target) {
        changeFocus()
        return
      }
      activeFocus.current = { id: active.id, grant: grantKey(target), projectId: target.projectId }
    }
    if (switched && active.grant && !jump.message)
      jumpTo({ message: active.id, version: jump.version + 1 })
  }, [data, rooms, w.scope, focused.data, focused.error, jump, channel, linked, pending, error])
  function select(next: Pick<Room, 'id' | 'projectId'>, message?: string, firstUnread = false) {
    const authorized = rooms.find((r) => r.id === next.id)
    report(message, authorized)
    link(
      message
        ? undefined
        : {
            id: next.id,
            projectId: next.projectId,
            previous: authorized && room && room.id !== next.id ? room.id : undefined
          }
    )
    if (!message) p.onChannelLink?.(next.id, !w.scope)
    focusComposer.current = !message && (sidebar || dialog?.type === 'create')
    if (authorized) session.remember(authorized)
    choose(next.id)
    jumpTo((prev) => ({ message, firstUnread, version: prev.version + 1 }))
    open(false)
  }
  function explore(view: 'activity' | 'search', id?: string) {
    show({ type: view, id })
  }
  useEffect(() => {
    const echo = reported.current
    reported.current = undefined
    if (echo && echo.id === p.focusId) return
    activeFocus.current = { id: p.focusId }
    if (p.focusId) w.setScope(undefined)
    if (initial.current) {
      initial.current = false
      return
    }
    link(undefined)
    focusComposer.current = false
    jumpTo((prev) => ({ message: p.focusId, version: prev.version + 1 }))
  }, [p.focusId])
  useEffect(() => {
    if (!data || resolving) return
    // Retain the selected room as invitations arrive.
    if (room) {
      choose(room.id)
      session.remember(room)
    }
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
        {jump.missing && (
          <div className="aw-alert" role="alert">
            연결된 메시지를 찾을 수 없습니다.
            <button onClick={() => jumpTo({ version: jump.version })}>닫기</button>
          </div>
        )}
        {focused.error === 'offline' && (
          <div className="aw-alert" role="alert">
            연결된 메시지를 불러오지 못했습니다.
            <button onClick={() => jumpTo({ ...jump, version: jump.version + 1 })}>다시 시도</button>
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
              {channel === 'missing' ? (
                <>
                  <strong role="alert">채널을 찾을 수 없거나 접근 권한이 없습니다.</strong>
                  <button onClick={() => link(undefined)}>다른 대화 보기</button>
                </>
              ) : error ? (
                <>
                  <strong role="alert">
                    {error === 'missing'
                      ? '대화 목록을 볼 권한이 없습니다.'
                      : '대화 목록을 불러오지 못했습니다.'}
                  </strong>
                  <button onClick={w.reload}>다시 시도</button>
                </>
              ) : !data || resolving || channel ? (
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
                </>
              )}
              <button className="bz-mobile" onClick={() => open(true)}>
                대화 목록 열기
              </button>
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

/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted exclusive placements, read toggle and hidden DM filtering to local groups and native channel cursors.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/MoveToSubmenu.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelReadMenuItem.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/ChannelInventory.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/bundled/channels/SidebarCardResize.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useState } from 'react'
import {
  Activity,
  ArrowLeft,
  BellOff,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GripHorizontal,
  ListFilter,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Star,
  X
} from 'lucide-react'
import { Overlay } from '../shared.tsx'
import { markRead, type Room } from '../feed.ts'
import { useBuzz } from './context.ts'
import { roomIcon } from './conversation.tsx'
import { draftKey, useHasDraft, type SectionFilter } from './preferences.ts'

const FAVORITES = 'starred'
const dragType = 'application/x-aibo-room'
const home = (r: Room) => (r.isSolo ? 'solo' : r.kind.endsWith('dm') ? 'dm' : 'channel')
function RoomButton({ room }: { room: Room }) {
  const { active, prefs, p, select, options, session } = useBuzz()
  const Icon = roomIcon(room)
  const transfers = session.forRoom(room)
  const draft =
    useHasDraft(draftKey(p, room)) ||
    transfers.rows.size > 0 ||
    [...transfers.trays.values()].some((tray) => tray.items.length > 0)
  return (
    <div
      className="bz-row"
      draggable
      onDragStart={(e) => e.dataTransfer.setData(dragType, room.id)}
      onContextMenu={(e) => {
        e.preventDefault()
        options(room)
      }}
    >
      <button
        className="bz-room"
        aria-pressed={active?.id === room.id}
        data-unread={!!room.unreadCount || !!prefs.manual[room.id]}
        onClick={() => select(room)}
      >
        <Icon />
        <span>{room.name}</span>
        {draft && <Pencil aria-label="초안" />}
        {room.notifyLevel === 'none' && <BellOff aria-label="알림 꺼짐" />}
        {!!room.unreadCount ? (
          <b>{room.unreadCount}</b>
        ) : (
          !!prefs.manual[room.id] && <i className="bz-dot" aria-label="미확인" />
        )}
      </button>
      <button aria-label={room.name + ' 대화 설정'} className="bz-more" onClick={() => options(room)}>
        <MoreHorizontal />
      </button>
    </div>
  )
}

function GroupForm({ close, room }: { close: () => void; room?: Room }) {
  const { prefs, update } = useBuzz()
  return (
    <Overlay title="대화 폴더 만들기" close={close}>
      <form
        className="aw-pad"
        onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name')).trim()
          if (!name) return
          const id = 'group:' + crypto.getRandomValues(new Uint32Array(3)).join('-')
          update({
            groups: [...prefs.groups, { id, name }],
            placement: room ? { ...prefs.placement, [room.id]: id } : prefs.placement
          })
          close()
        }}
      >
        <label>
          폴더 이름
          <input name="name" data-autofocus required maxLength={50} />
        </label>
        <small>이 기기에서만 보이는 폴더예요. 대화 멤버는 그대로 유지돼요.</small>
        <button className="aw-primary">만들기</button>
      </form>
    </Overlay>
  )
}

export function MoveToSubmenu({ room }: { room: Room }) {
  const { prefs, update } = useBuzz()
  const [create, show] = useState(false)
  const current = prefs.placement[room.id]
  const assign = (value: string) => update({ placement: { ...prefs.placement, [room.id]: value } })
  const hasUnread = !!prefs.manual[room.id] || room.unreadCount > 0
  const { p, w } = useBuzz()
  return (
    <>
      <div className="bz-move" aria-label="대화 이동">
        <button aria-pressed={current === FAVORITES} onClick={() => assign(FAVORITES)}>
          <Star />
          즐겨찾기
        </button>
        {prefs.groups.map((group) => (
          <button key={group.id} aria-pressed={current === group.id} onClick={() => assign(group.id)}>
            {group.name}
          </button>
        ))}
        <button onClick={() => show(true)}>
          <FolderPlus />새 대화 폴더
        </button>
        {current && <button onClick={() => assign('')}>분류 해제</button>}
      </div>
      <button
        onClick={() =>
          void w.run(async () => {
            if (hasUnread && room.latestId && room.unreadCount)
              await markRead(p, room, w.path + '/channels/' + room.id, room.latestId)
            update({
              manual: { ...prefs.manual, [room.id]: hasUnread ? '' : room.latestId || 'manual' }
            })
            w.reload()
          })
        }
      >
        {hasUnread ? '읽음 처리' : '이 기기에서 미확인으로 표시'}
      </button>
      {room.kind === 'dm' && (
        <button
          onClick={() => update({ hidden: { ...prefs.hidden, [room.id]: !prefs.hidden[room.id] } })}
        >
          {prefs.hidden[room.id] ? '목록에 다시 표시' : '읽은 대화 숨기기'}
        </button>
      )}
      {create && <GroupForm room={room} close={() => show(false)} />}
    </>
  )
}

function Group({
  id,
  name,
  all,
  expand
}: {
  id: string
  name: string
  all: Room[]
  expand: () => void
}) {
  const { prefs, update, rooms, create, guest, notify } = useBuzz()
  const [menu, show] = useState(false)
  const [over, hover] = useState(false)
  const filter = prefs.sections[id] ?? {}
  const set = (delta: SectionFilter) =>
    update({ sections: { ...prefs.sections, [id]: { ...filter, ...delta } } })
  const unread = (r: Room) => !!r.unreadCount || !!prefs.manual[r.id]
  const latest = (r: Room) => r.latestAt || r.createdAt
  const sorted = all
    .filter(
      (r) =>
        (!filter.onlyUnread || unread(r)) &&
        (!filter.days || Date.parse(latest(r)) > Date.now() - filter.days * 86400000)
    )
    .sort(
      (a, b) =>
        (filter.unreadFirst ? Number(unread(b)) - Number(unread(a)) : 0) ||
        (filter.sort === 'name'
          ? a.name.localeCompare(b.name, 'ko')
          : latest(b).localeCompare(latest(a)))
    )
  const limit = filter.collapsed ? 0 : (filter.limit ?? 8)
  const hidden = sorted.slice(limit).filter(unread)
  const custom = id.startsWith('group:')
  function remove() {
    const position = prefs.groups.findIndex((g) => g.id === id)
    if (position < 0) return
    const moved = Object.keys(prefs.placement).filter((room) => prefs.placement[room] === id)
    update({
      groups: prefs.groups.filter((g) => g.id !== id),
      sections: Object.fromEntries(Object.entries(prefs.sections).filter(([key]) => key !== id)),
      placement: Object.fromEntries(Object.entries(prefs.placement).filter(([, value]) => value !== id))
    })
    notify(name + ' 폴더를 해제했어요. 대화는 그대로 남아 있어요.', async () => {
      update((current) => {
        if (current.groups.some((g) => g.id === id)) return {}
        const groups = current.groups.slice()
        groups.splice(position, 0, { id, name })
        const placement = { ...current.placement }
        for (const room of moved) if (!Object.hasOwn(placement, room)) placement[room] = id
        return { groups, placement, sections: { ...current.sections, [id]: filter } }
      })
    })
  }
  return (
    <section
      className="bz-group"
      data-over={over}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(dragType)) {
          e.preventDefault()
          hover(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false)
      }}
      onDrop={(e) => {
        const key = e.dataTransfer.getData(dragType)
        hover(false)
        if (!rooms.some((r) => r.id === key)) return
        e.preventDefault()
        update({ placement: { ...prefs.placement, [key]: custom || id === FAVORITES ? id : '' } })
      }}
    >
      <div className="bz-group-head">
        <button onClick={() => set({ collapsed: !filter.collapsed })} aria-expanded={!filter.collapsed}>
          {filter.collapsed ? <ChevronRight /> : <ChevronDown />}
          <span>{name}</span>
        </button>
        <button aria-label={name + ' 보기 설정'} onClick={() => show(!menu)}>
          <ListFilter />
        </button>
        {!guest && (
          <button
            aria-label={name + ' 새 대화'}
            onClick={() =>
              create(
                id === 'dm' ? 'dm' : id === 'solo' ? 'solo' : 'public',
                custom || id === FAVORITES ? id : undefined
              )
            }
          >
            <Plus />
          </button>
        )}
      </div>
      {menu && (
        <div className="bz-section-options">
          {custom && (
            <label>
              폴더 이름
              <input
                key={name}
                maxLength={50}
                defaultValue={name}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    e.currentTarget.value = name
                    e.currentTarget.blur()
                  } else if (e.key === 'Enter') e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  const next = e.currentTarget.value.trim()
                  if (!next || next === name) {
                    e.currentTarget.value = name
                    return
                  }
                  update((current) => ({
                    groups: current.groups.map((g) => (g.id === id ? { ...g, name: next } : g))
                  }))
                }}
              />
            </label>
          )}
          <select
            aria-label={name + ' 정렬'}
            value={filter.sort ?? 'latest'}
            onChange={(e) => set({ sort: e.target.value as SectionFilter['sort'] })}
          >
            <option value="latest">최신순</option>
            <option value="name">이름순</option>
          </select>
          <select
            aria-label="최근 활동"
            value={filter.days ?? 0}
            onChange={(e) => set({ days: Number(e.target.value) })}
          >
            <option value="0">전체 기간</option>
            <option value="7">최근 7일</option>
            <option value="30">최근 30일</option>
          </select>
          <label>
            <input
              type="checkbox"
              checked={!!filter.unreadFirst}
              onChange={(e) => set({ unreadFirst: e.target.checked })}
            />
            미확인 우선
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!filter.onlyUnread}
              onChange={(e) => set({ onlyUnread: e.target.checked })}
            />
            미확인만
          </label>
          <button onClick={expand}>전체 목록</button>
          {custom && <button onClick={remove}>폴더 해제</button>}
        </div>
      )}
      {sorted.slice(0, limit).map((r) => (
        <RoomButton key={r.id} room={r} />
      ))}
      {hidden.length ? (
        <button
          className="bz-gap"
          onClick={(event) => {
            const section = event.currentTarget.closest('section')
            set({ collapsed: false, limit: sorted.lastIndexOf(hidden.at(-1)!) + 1 })
            if (event.detail === 0)
              requestAnimationFrame(() =>
                (
                  section?.querySelector<HTMLElement>('.bz-grip') ??
                  section?.querySelector<HTMLElement>('.bz-room')
                )?.focus()
              )
          }}
        >
          미확인 대화 {hidden.length}개
        </button>
      ) : all.length > Math.min(limit, sorted.length) && !filter.collapsed ? (
        <button className="bz-gap" onClick={expand}>
          전체 목록 · {all.length}
        </button>
      ) : null}
      {sorted.length > 1 && !filter.collapsed && (
        <div
          className="bz-grip"
          role="separator"
          aria-label={name + ' 높이'}
          tabIndex={0}
          aria-valuenow={Math.min(limit, sorted.length)}
          aria-valuemin={1}
          aria-valuemax={sorted.length}
          title="끌어서 높이 조절 · 두 번 눌러 펼치거나 접기"
          onDoubleClick={() => set({ limit: limit < sorted.length ? sorted.length : 1 })}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              set({
                limit: Math.min(
                  sorted.length,
                  Math.max(1, Math.min(limit, sorted.length) + (e.key === 'ArrowDown' ? 1 : -1))
                )
              })
            }
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            e.currentTarget.dataset.start = String(e.clientY)
            e.currentTarget.dataset.size = String(Math.min(limit, sorted.length))
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const next =
              Number(e.currentTarget.dataset.size) +
              Math.round((e.clientY - Number(e.currentTarget.dataset.start)) / 33)
            set({ limit: Math.min(sorted.length, Math.max(1, next)) })
          }}
        >
          <GripHorizontal />
        </div>
      )}
    </section>
  )
}

export function Sidebar({ open, close }: { open: boolean; close: () => void }) {
  const { rooms, w, prefs, create, guest, explore, settings, focusing, update } = useBuzz()
  const [query, find] = useState('')
  const [group, show] = useState(false)
  const [expanded, expand] = useState('')
  const sections = focusing
    ? [{ id: 'solo', name: 'Solo' }]
    : [
        { id: FAVORITES, name: '즐겨찾기' },
        ...prefs.groups,
        { id: 'channel', name: '채널' },
        { id: 'dm', name: '다이렉트 메시지' },
        { id: 'solo', name: 'Solo' }
      ]
  // An empty section is a heading with nothing under it. New conversations of any
  // kind start from one button.
  const always = (id: string) => focusing || id === 'channel' || id.startsWith('group:')
  const place = (r: Room) => (focusing ? home(r) : prefs.placement[r.id] || home(r))
  const matches = rooms.filter(
    (r) =>
      (!expanded || expanded === 'all' || place(r) === expanded) &&
      (r.name + ' ' + r.topic).toLowerCase().includes(query.toLowerCase())
  )
  const unread = rooms.filter((r) => r.unreadCount || prefs.manual[r.id]).length
  return (
    <nav
      className="bz-sidebar"
      aria-label="대화 목록"
      data-open={open}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          if (query) find('')
          else if (expanded) expand('')
          else if (open) close()
          else return
          e.stopPropagation()
          e.preventDefault()
        }
      }}
    >
      <div className="bz-side-head">
        <div>
          <strong>대화</strong>
          {!focusing && (
            <button
              className="bz-end"
              aria-label="대화 폴더 만들기"
              title="대화 폴더 만들기"
              onClick={() => show(true)}
            >
              <FolderPlus />
            </button>
          )}
          <button aria-label="대화 환경설정" title="대화 환경설정" onClick={settings}>
            <Settings2 />
          </button>
          <button className="bz-mobile" aria-label="대화 목록 닫기" onClick={close}>
            <X />
          </button>
        </div>
        {w.toggle}
        <div className="bz-search">
          <Search />
          <input
            type="search"
            aria-label="대화 찾기"
            placeholder="대화 찾기"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
        </div>
        <div>
          <button onClick={() => explore('activity')}>
            <Activity />
            활동{unread > 0 && <b>{unread}</b>}
          </button>
          {!guest && (
            <button onClick={() => create()}>
              <Plus />새 대화
            </button>
          )}
        </div>
        {focusing && (
          <button onClick={() => update({ focusUntil: 0 })}>
            집중 종료 ·{' '}
            {new Date(prefs.focusUntil).toLocaleTimeString('ko-KR', {
              hour: '2-digit',
              minute: '2-digit'
            })}
            까지
          </button>
        )}
      </div>
      <div className="bz-groups">
        {query || expanded ? (
          <>
            <button
              onClick={() => {
                find('')
                expand('')
              }}
            >
              <ArrowLeft />
              목록으로
            </button>
            {matches.map((r) => (
              <RoomButton room={r} key={r.id} />
            ))}
            {query && (
              <button onClick={() => explore('search', undefined, query)}>
                <Search />
                메시지에서 ‘{query}’ 찾기
              </button>
            )}
          </>
        ) : (
          sections.map((g) => {
            const all = rooms.filter(
              (r) => !r.archivedAt && place(r) === g.id && (!prefs.hidden[r.id] || r.unreadCount)
            )
            return all.length || always(g.id) ? (
              <Group key={g.id} {...g} all={all} expand={() => expand(g.id)} />
            ) : null
          })
        )}
      </div>
      {rooms.some((r) => r.archivedAt || prefs.hidden[r.id]) && (
        <div className="bz-side-foot">
          <button onClick={() => expand('all')}>모든 대화 · {rooms.length}</button>
        </div>
      )}
      {group && <GroupForm close={() => show(false)} />}
    </nav>
  )
}

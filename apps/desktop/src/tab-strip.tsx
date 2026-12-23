// Tab sizing, hover close and the strip's menu follow Orca v1.4.318, MIT,
// Copyright (c) 2026 Lovecast Inc. See public/ORCA-LICENSE.txt.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FileText, Globe, LayoutGrid, Monitor, Plus, X } from 'lucide-react'
import type { Tab } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Favicon } from './agent-icon'
import { carry, ofTab, type Carried } from './carry'
import { PopupMenu } from './popup-menu'
import { SessionIcon, useSession } from './sessions'
import { iconOf, useVisits } from './web-history'
import './tab-strip.css'

export function TabIcon({ tab, colour }: { tab: Tab; colour?: string }) {
  useVisits()
  const session = useSession(tab.kind === 'terminal' ? tab.id : undefined)
  const style = { color: colour }
  if (tab.kind === 'web') {
    return (
      <Favicon src={iconOf(tab.url)}>
        <Globe style={style} />
      </Favicon>
    )
  }
  if (tab.kind === 'terminal') return <SessionIcon session={session} agent={tab.launch?.agent} />
  const Icon = tab.kind === 'board' ? LayoutGrid : tab.kind === 'vm' ? Monitor : FileText
  return <Icon style={style} />
}

type Menu = { x: number; y: number; tab: Tab }
export function TabStrip({
  tabs,
  active,
  testId,
  colour,
  lit,
  hand,
  select,
  close,
  closeMany,
  move,
  rename,
  hover,
  project,
  takeOut,
  plus,
  end
}: {
  tabs: Tab[]
  active: string
  testId: string
  colour: (tab: Tab) => string | undefined
  lit: (tab: Tab) => boolean
  /** Aibo works in this one. */
  hand?: string
  select: (id: string) => void
  close: (id: string) => void
  closeMany: (ids: string[]) => void
  move: (id: string, before: string | undefined) => void
  rename: (id: string, title: string) => void
  hover: (tab?: Tab) => void
  project: string
  /** Show what is in a tab on the canvas. */
  takeOut?: (what: Carried) => void
  plus: (button: HTMLElement) => void
  end?: ReactNode
}) {
  const strip = useRef<HTMLDivElement>(null)
  const [menu, show] = useState<Menu>()
  const [editing, edit] = useState<string>()
  const [drag, dragging] = useState<string>()
  const [drop, aim] = useState<string | null>()
  useLayoutEffect(() => {
    strip.current
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])
  const after = (id: string) => tabs[tabs.findIndex((t) => t.id === id) + 1]?.id
  return (
    <div className="ts">
      <div
        className="ts-list"
        role="tablist"
        data-testid="project-tab-bar"
        ref={strip}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {tabs.map((t) => {
          const fixed = t.kind === 'board'
          return (
            <div
              className="d-tab"
              key={t.id}
              data-testid={testId}
              data-kind={t.kind}
              data-lit={lit(t) || undefined}
              data-hand={hand === t.id || undefined}
              data-drop={(drag && drop === t.id) || undefined}
              data-dragging={drag === t.id || undefined}
              style={{ '--owner': colour(t) } as React.CSSProperties}
              draggable={!fixed && editing !== t.id}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', t.title)
                if (takeOut) carry(e, project, ofTab(t))
                dragging(t.id)
              }}
              onDragOver={(e) => {
                if (!drag || fixed) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                aim(e.clientX < r.left + r.width / 2 ? t.id : (after(t.id) ?? null))
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (drag && drop !== undefined && drop !== drag) move(drag, drop ?? undefined)
              }}
              onDragEnd={() => {
                dragging(undefined)
                aim(undefined)
              }}
              onPointerEnter={() => hover(t)}
              onPointerLeave={() => hover()}
              onAuxClick={(e) => {
                if (e.button === 1) close(t.id)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                show({ x: e.clientX, y: e.clientY, tab: t })
              }}
            >
              {editing === t.id ? (
                <input
                  className="ts-rename"
                  aria-label={tr('Tab name')}
                  defaultValue={t.title}
                  maxLength={200}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    const title = e.target.value.trim()
                    if (title && title !== t.title) rename(t.id, title)
                    edit(undefined)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') e.currentTarget.value = t.title
                    if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
                    e.stopPropagation()
                  }}
                />
              ) : (
                <button
                  role="tab"
                  aria-selected={active === t.id}
                  title={t.title}
                  onClick={() => select(t.id)}
                  onDoubleClick={() => t.kind === 'terminal' && edit(t.id)}
                  onFocus={() => hover(t)}
                  onBlur={() => hover()}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                    const i =
                      (tabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
                    select(tabs[i].id)
                    strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[i]?.focus()
                  }}
                >
                  <TabIcon tab={t} colour={colour(t)} />
                  <span className="d-truncate">{t.title}</span>
                </button>
              )}
              {!fixed && (
                <button
                  className="ts-close"
                  title={tr('Close {title}', { title: t.title })}
                  onClick={() => close(t.id)}
                >
                  <X />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <button className="ts-plus" title={tr('New tab')} onClick={(e) => plus(e.currentTarget)}>
        <Plus />
      </button>
      {end}
      {menu && (
        <TabMenu
          menu={menu}
          tabs={tabs}
          close={() => show(undefined)}
          rename={() => edit(menu.tab.id)}
          closeMany={closeMany}
          takeOut={takeOut}
        />
      )}
    </div>
  )
}
function TabMenu({
  menu: { x, y, tab },
  tabs,
  close,
  rename,
  closeMany,
  takeOut
}: {
  menu: Menu
  tabs: Tab[]
  close: () => void
  rename: () => void
  closeMany: (ids: string[]) => void
  takeOut?: (what: Carried) => void
}) {
  const what = ofTab(tab)
  const closable = tabs.filter((t) => t.kind !== 'board')
  const right = closable.slice(closable.indexOf(tab) + 1)
  const rows: [string, () => void, boolean][] = [
    [tr('Take out onto the canvas'), () => takeOut!(what!), !!takeOut && !!what],
    [tr('Rename'), rename, tab.kind === 'terminal'],
    [
      tr('Copy address'),
      () => void navigator.clipboard.writeText(tab.url!),
      tab.kind === 'web' && !!tab.url
    ],
    [tr('Close'), () => closeMany([tab.id]), tab.kind !== 'board'],
    [
      tr('Close other tabs'),
      () => closeMany(closable.filter((t) => t !== tab).map((t) => t.id)),
      closable.some((t) => t !== tab)
    ],
    [
      tr('Close tabs to the right'),
      () => closeMany(right.map((t) => t.id)),
      tab.kind !== 'board' && right.length > 0
    ]
  ]
  return (
    <PopupMenu
      x={x}
      y={y}
      close={close}
      rows={rows.filter(([, , on]) => on).map(([label, act]) => [label, act])}
    />
  )
}

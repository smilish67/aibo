// The menu's structure (one search field over a list of things to create, then
// the installed agents) follows Orca v1.4.318, MIT, Copyright (c) 2026 Lovecast
// Inc. See public/ORCA-LICENSE.txt.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FilePlus2, FileText, Globe, Paperclip, Search, SquareTerminal } from 'lucide-react'
import type { AgentChoice, BoardCard, Tab } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { AgentIcon, Favicon } from './agent-icon'
import { agentLabel } from './agents'
import { usePC } from './pc'
import { useAreas } from './areas'
import { localReview, titleOf, useHost } from './shared'
import { address, matching, useVisits } from './web-history'

type Item = { id: string; label: string; hint?: string; icon: ReactNode; run: () => void }
export type Create = {
  web: (url?: string) => void
  terminal: (launch: AgentChoice, title: string) => void
  document: () => void
  file: () => void
  tab: (id: string) => void
  card: (card: BoardCard) => void
}
export function PlusMenu({
  anchor,
  tabs,
  cards,
  icon,
  create,
  close
}: {
  anchor: HTMLElement
  tabs: Tab[]
  cards: BoardCard[]
  icon: (tab: Tab) => ReactNode
  create: Create
  close: () => void
}) {
  const { writable } = useHost()
  const { current } = useAreas()
  const { status } = usePC()
  const visits = useVisits()
  const [query, search] = useState('')
  const [chosen, choose] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const machine = status?.machines.find((m) => m.id === current.host)
  const runs = writable && localReview && !!current.folder
  const items = useMemo(() => {
    const act = (id: string, label: string, icon: ReactNode, run: () => void, hint?: string): Item => ({
      id,
      label,
      icon,
      run,
      hint
    })
    // Every shell that exists here, the project's own first. Nothing is assumed.
    const shells = [...(status?.machines ?? [])]
      .sort((a, b) => Number(b.id === current.host) - Number(a.id === current.host))
      .filter((m) => m.id === current.host || /^(local|wsl:[a-zA-Z0-9._-]+)$/.test(m.id))
    const many = shells.length > 1
    const make = [
      act('web', tr('Web browser'), <Globe />, () => create.web()),
      ...(runs
        ? shells.map((m) =>
            act(
              'shell/' + m.id,
              many
                ? tr('Terminal · {note}', { note: m.id === 'local' ? 'PowerShell' : m.name })
                : tr('Terminal'),
              <SquareTerminal />,
              () =>
                create.terminal(
                  m.id === current.host ? { agent: 'shell' } : { agent: 'shell', model: m.id },
                  many ? (m.id === 'local' ? 'PowerShell' : m.name) : tr('Terminal')
                )
            )
          )
        : !localReview && writable
          ? [
              act('shell', tr('Terminal'), <SquareTerminal />, () =>
                create.terminal({ agent: 'shell' }, tr('Terminal'))
              )
            ]
          : []),
      ...(writable
        ? [
            act('document', tr('New document'), <FilePlus2 />, create.document),
            act('file', tr('Import a file'), <Paperclip />, create.file)
          ]
        : [])
    ]
    const agents = runs
      ? (machine?.agents ?? []).map((agent) =>
          act('agent/' + agent, agentLabel(agent), <AgentIcon agent={agent} />, () =>
            create.terminal(
              status?.settings.session.agent === agent ? status.settings.session : { agent },
              agentLabel(agent)
            )
          )
        )
      : []
    const text = query.trim().toLowerCase()
    if (!text) return { make, agents, found: [] as Item[] }
    const has = (value: string) => text.split(/\s+/).every((w) => value.toLowerCase().includes(w))
    const url = address(query)
    const direct = url && !url.startsWith('https://www.google.com/search?q=')
    const go =
      url &&
      act(
        'go',
        direct
          ? url.replace(/^https?:\/\//, '')
          : tr('Search the web for “{query}”', { query: query.trim() }),
        direct ? <Globe /> : <Search />,
        () => create.web(url)
      )
    const found = [
      ...(direct && go ? [go] : []),
      ...tabs
        .filter((t) => has(t.title))
        .slice(0, 5)
        .map((t) => act('tab/' + t.id, t.title, icon(t), () => create.tab(t.id), tr('Open tabs'))),
      ...[...make, ...agents].filter((i) => has(i.label)),
      ...cards
        .filter(
          (c) =>
            (c.payload.documentId || c.payload.attachmentId || c.cardType === 'artifact') &&
            has(titleOf(c))
        )
        .slice(0, 6)
        .map((c) => act('card/' + c.id, titleOf(c), <FileText />, () => create.card(c))),
      ...matching(visits, query, 5).map((v) =>
        act(
          'visit/' + v.url,
          v.title,
          <Favicon src={v.icon}>
            <Globe />
          </Favicon>,
          () => create.web(v.url),
          new URL(v.url).hostname
        )
      ),
      ...(!direct && go ? [go] : [])
    ]
    return { make: [], agents: [], found }
  }, [query, status, current, machine, runs, tabs, cards, visits, writable])
  const flat = [...items.found, ...items.make, ...items.agents]
  useEffect(() => choose(0), [query])
  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect()
    const el = box.current!
    el.style.left = Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = rect.bottom + 6 + 'px'
    el.style.maxHeight = innerHeight - rect.bottom - 18 + 'px'
    el.querySelector('input')?.focus()
  }, [anchor])
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('blur', close)
    }
  }, [anchor, close])
  const run = (item?: Item) => {
    if (!item) return
    close()
    item.run()
  }
  const row = (item: Item) => (
    <button
      key={item.id}
      aria-label={item.label}
      data-chosen={flat[chosen] === item || undefined}
      onPointerMove={() => choose(flat.indexOf(item))}
      onClick={() => run(item)}
    >
      {item.icon}
      <span className="d-truncate">{item.label}</span>
      {item.hint && <small className="d-truncate">{item.hint}</small>}
    </button>
  )
  return createPortal(
    <div
      className="desktop-menu plus-menu"
      role="dialog"
      aria-label={tr('New tab')}
      ref={box}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (step) choose((n) => (n + step + flat.length) % Math.max(1, flat.length))
        else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) run(flat[chosen])
        else if (e.key === 'Escape') {
          close()
          anchor.focus()
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <label className="plus-search">
        <Search />
        <input
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={tr('Address, tab or document')}
          aria-label={tr('Search in a new tab')}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {items.found.map(row)}
      {items.make.map(row)}
      {items.agents.length > 0 && <hr />}
      {items.agents.map(row)}
    </div>,
    document.querySelector('.desktop') ?? document.body
  )
}

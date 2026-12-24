import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AppWindow,
  CircleDot,
  File,
  FileCode,
  FileText,
  Globe,
  Image,
  Link,
  MessageSquare,
  Sparkles,
  SquareTerminal,
  Workflow
} from 'lucide-react'
import { projectPath } from '@aibo/client'
import { tr } from '@aibo/words'
import { NewProject, Quiet, since, useHost, useRead } from './host'

export type Kind = keyof typeof icons
export type Card = {
  id: string
  kind: Kind
  title: string
  excerpt: string
  status?: string
  refId?: string
  url?: string
  version?: number
  file?: string
  at: string
  x: number
  y: number
  width: number
  height: number
}
const icons = {
  page: FileText,
  research: Workflow,
  view: AppWindow,
  session: SquareTerminal,
  web: Globe,
  source: FileCode,
  picture: Image,
  file: File,
  link: Link,
  issue: CircleDot,
  thread: MessageSquare
}
export const KindIcon = ({ kind }: { kind: Kind }) => {
  const Icon = icons[kind] ?? FileText
  return <Icon aria-hidden="true" />
}

/** Where something that lies on the canvas opens on a phone. */
export function useOpen() {
  const { push, go } = useHost()
  return (project: string, c: Card) => {
    if (c.kind === 'view') push({ at: 'view', project, id: c.id })
    else if (c.kind === 'issue' && c.refId) go('issues', { at: 'issue', id: c.refId })
    else if (c.kind === 'thread' && c.refId) push({ at: 'channels', thread: c.refId })
    else if (c.kind === 'session' && c.refId)
      push({ at: 'session', id: c.refId, title: c.title, project })
    else if ((c.kind === 'web' || c.kind === 'link') && c.url)
      window.open(c.url, '_blank', 'noopener,noreferrer')
    else push({ at: 'paper', project, id: c.id })
  }
}

export function Board({ tall }: { tall: () => void }) {
  const { client, workspace, projectId, about, write, pc } = useHost()
  const [way, choose] = useState(() => localStorage.getItem('aibo:canvas') ?? 'recent')
  const path = projectId ? projectPath(workspace.id, projectId) : undefined
  const cards = useRead<Card[]>(client, path && path + '/pages', ['board:changed', 'aibo:insert_card'])
  const open = useOpen()
  useEffect(() => {
    if (way === 'map') tall()
    localStorage.setItem('aibo:canvas', way)
  }, [way])
  useEffect(() => {
    about({ label: tr('the canvas') })
    return () => about(undefined)
  }, [about])
  if (!path)
    return (
      <div className="page">
        <div className="empty">
          {workspace.role === 'guest' ? tr('No projects yet') : tr('Create your first project')}
        </div>
        {workspace.role !== 'guest' && (
          <section className="rows">
            <NewProject />
          </section>
        )}
      </div>
    )
  return (
    <div className="page board" data-way={way}>
      <div className="pick" role="radiogroup" aria-label={tr('How to view the canvas')}>
        {(
          [
            ['recent', tr('Recent')],
            ['map', tr('Map')]
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="radio" aria-checked={way === key} onClick={() => choose(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="readonly">
        <small>{tr('Read only')}</small>
        <button onClick={() => write()}>
          <Sparkles />
          {tr('Ask Aibo to change it')}
        </button>
      </div>
      <Quiet
        read={cards}
        empty={
          cards.data &&
          !cards.data.length &&
          (pc ? tr('What you ask Aibo for ends up here') : tr('Nothing here yet'))
        }
      >
        {way === 'map' ? (
          <Map cards={cards.data ?? []} open={(c) => open(projectId!, c)} />
        ) : (
          <div className="papers">
            {cards.data?.map((c) => (
              <button key={c.id} className="paper-row" onClick={() => open(projectId!, c)}>
                {c.kind === 'picture' && c.file ? (
                  <img src={path + '/files/' + c.file} alt="" loading="lazy" />
                ) : (
                  <span className="mark-of" data-kind={c.kind}>
                    <KindIcon kind={c.kind} />
                  </span>
                )}
                <span>
                  <b>{c.title}</b>
                  {(c.excerpt || c.status) && <p>{c.excerpt || c.status}</p>}
                  <small>{since(c.at)}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </Quiet>
    </div>
  )
}

/** The canvas from above. Everything lies where it lies on the PC, and a title can be read from any
 * height. Closer up the first words appear. */
function Map({ cards, open }: { cards: Card[]; open: (card: Card) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const [near, come] = useState(false)
  const view = useRef({ x: 0, y: 0, z: 1 })
  const bounds = useMemo(() => {
    const left = Math.min(...cards.map((c) => c.x))
    const top = Math.min(...cards.map((c) => c.y))
    return {
      left,
      top,
      w: Math.max(...cards.map((c) => c.x + c.width)) - left,
      h: Math.max(...cards.map((c) => c.y + c.height)) - top
    }
  }, [cards])
  const put = () => {
    const { x, y, z } = view.current
    const el = world.current
    if (!el) return
    el.style.transform = `translate(${x}px,${y}px) scale(${z})`
    el.style.setProperty('--z', String(z))
    // On the smallest cards there is room for one line and nothing else.
    cards.forEach((c, i) => {
      const card = el.children[i] as HTMLElement
      card.toggleAttribute('data-small', c.height * z < 50)
    })
    come(z > 0.55)
  }
  const least = () => {
    const { width, height } = box.current!.getBoundingClientRect()
    return Math.min((width - 32) / bounds.w, (height - 150) / bounds.h)
  }
  const settled = useRef(false)
  useLayoutEffect(() => {
    if (settled.current || !box.current || !cards.length) return
    settled.current = true
    const { width } = box.current.getBoundingClientRect()
    // The whole width at once. What does not fit goes on below, as on the canvas itself.
    const z = Math.max(least(), Math.min(0.6, (width - 32) / bounds.w))
    view.current = { z, x: (width - bounds.w * z) / 2 - bounds.left * z, y: 12 - bounds.top * z }
    put()
  }, [cards.length, bounds])
  useEffect(() => {
    const el = box.current!
    const fingers = new globalThis.Map<number, { x: number; y: number }>()
    let moved = 0
    const middle = () => {
      const all = [...fingers.values()]
      const x = all.reduce((n, p) => n + p.x, 0) / all.length
      const y = all.reduce((n, p) => n + p.y, 0) / all.length
      const spread = all.length > 1 ? Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y) : 0
      return { x, y, spread }
    }
    const zoom = (by: number, x: number, y: number) => {
      const v = view.current
      const z = Math.min(1.6, Math.max(Math.min(least(), v.z), v.z * by))
      const k = z / v.z
      view.current = { z, x: x - (x - v.x) * k, y: y - (y - v.y) * k }
    }
    const down = (e: PointerEvent) => {
      if (!fingers.size) moved = 0
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const move = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return
      const before = middle()
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const after = middle()
      const v = view.current
      view.current = { ...v, x: v.x + after.x - before.x, y: v.y + after.y - before.y }
      moved += Math.hypot(after.x - before.x, after.y - before.y)
      if (moved > 8) el.dataset.moving = ''
      if (before.spread && after.spread) {
        const { left, top } = el.getBoundingClientRect()
        zoom(after.spread / before.spread, after.x - left, after.y - top)
        moved += 9
      }
      put()
    }
    const up = (e: PointerEvent) => {
      fingers.delete(e.pointerId)
      if (!fingers.size) setTimeout(() => delete el.dataset.moving)
    }
    const click = (e: MouseEvent) => {
      // The end of a movement is not a touch on what lies there.
      if (moved > 8) {
        e.stopPropagation()
        e.preventDefault()
      }
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const { left, top } = el.getBoundingClientRect()
      zoom(Math.exp(-e.deltaY / 400), e.clientX - left, e.clientY - top)
      put()
    }
    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    el.addEventListener('click', click, true)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      el.removeEventListener('click', click, true)
      el.removeEventListener('wheel', wheel)
    }
  }, [bounds])
  return (
    <div className="map" ref={box} data-own-touch="" data-near={near || undefined}>
      <div ref={world}>
        {cards.map((c) => (
          <button
            key={c.id}
            data-kind={c.kind}
            style={{ left: c.x, top: c.y, width: c.width, height: c.height }}
            onClick={() => open(c)}
          >
            <b>
              <KindIcon kind={c.kind} />
              {c.title}
            </b>
            <p>{c.excerpt || c.status}</p>
          </button>
        ))}
      </div>
    </div>
  )
}

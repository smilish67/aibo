import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { mountBoard, windowKind, type CardLink, type WindowKind } from '@aibo/canvas-bridge'
import { Along, doing, post, underWay } from '@aibo/client'
import type { BoardCard, CanvasToAiboEvent } from '@aibo/protocol'
import { LayoutGrid, List, Maximize, Minus, NotebookPen, Paperclip, Plus } from 'lucide-react'
import { tr } from '@aibo/words'
import './board.css'
import {
  Status,
  localReview,
  string,
  titleOf,
  updated,
  useEvents,
  useHost,
  webUrl,
  type Spotlight
} from './shared'
import { matchesManifest, useCatalog } from './artifact'
import { Documents, flushDocuments } from './documents/workspace'
import { scopeKey, scopePath } from './areas'
import { carried, dropped, sizes, type Carried, type Place } from './carry'
import { useSessions } from './sessions'
import { hands } from './hands'
import { shows, stopMaking, useMakings } from './makings'
import { useEntered, Windows } from './windows'
import type { DocumentTarget } from './links'
import { isView, LargeView, useViews, viewAddress } from './views'

export type BoardCommand = { type: 'document' | 'file' | 'memo' }
type Props = {
  /** Something chosen from the new-tab menu. Each choice is a new object. */
  command?: BoardCommand
  openPage?: (url: string) => void
  /** Show a part of the app on the canvas. */
  takeOut?: (what: Carried, at?: Place) => void
  p: string
  areaId: string
  path: string
  cards: BoardCard[]
  reload: () => void
  active: boolean
  homeActivation?: number
  open: (card: BoardCard) => void
  highlight: string | null
  onHighlight: (a: string | null) => void
  closeOwned: (id: string) => void
  spot?: Spotlight
  clear: () => void
}
type Handle = Awaited<ReturnType<typeof mountBoard>>
/** How far below the top edge of a window the pointer holds it. */
const grab = 16
/** A picture lies on the board in its own shape. */
async function shapeOf(file: File) {
  if (!/^image\//.test(file.type)) return
  const picture = await createImageBitmap(file).catch(() => undefined)
  if (!picture) return
  const { width, height } = picture
  picture.close()
  const scale = Math.min(1, 460 / width, 460 / height)
  return {
    width: Math.max(210, Math.round(width * scale)),
    height: Math.max(96, Math.round(height * scale))
  }
}
const isDrive = (c: BoardCard) => c.cardType === 'live_ref' && c.payload.refType === 'drive'

export function Board({
  documentTarget,
  documentTitle,
  ...props
}: Props & { documentTarget?: DocumentTarget; documentTitle: (title?: string) => void }) {
  return (
    <Documents
      path={props.path}
      areaId={props.areaId}
      p={props.p}
      active={props.active}
      homeActivation={props.homeActivation}
      target={documentTarget}
      title={documentTitle}
      reload={props.reload}
      spot={props.spot}
      cards={props.cards}
      command={props.command}
    >
      {(tools, showing) => <Canvas {...props} active={props.active && showing} tools={tools} />}
    </Documents>
  )
}
function Canvas(props: Props & { tools: ReactNode }) {
  const { client, writable, notify, run, insert, chooseRefs, suggest, user, open, workspace } = useHost()
  const { p, areaId, path, active, reload, highlight, spot } = props
  const [removed, hide] = useState(() => new Map<string, number>())
  const cards = useMemo(
    () =>
      removed.size
        ? props.cards.filter((c) => !removed.has(c.id) || (c.revision ?? 0) > removed.get(c.id)!)
        : props.cards,
    [props.cards, removed]
  )
  useEffect(() => {
    hide((prev) => {
      if (!prev.size) return prev
      const next = new Map(prev)
      for (const [id, revision] of prev)
        if (!props.cards.some((c) => c.id === id && (c.revision ?? 0) <= revision)) next.delete(id)
      return next.size === prev.size ? prev : next
    })
  }, [props.cards])
  type Version = { id: string; revision: number }
  // The last that was written of a card. The board hears of it a moment later, and the next step may
  // come before that.
  const moving = useRef(new Map<string, Promise<BoardCard>>())
  const newest = (...cards: ({ revision?: number } | undefined)[]) =>
    Math.max(...cards.map((c) => c?.revision ?? 0))
  // What the person moved, sized or took off here, the last step at the end. Every app takes that back
  // with Ctrl+Z.
  type Step = { back: () => void; again?: () => void }
  const steps = useRef({ done: [] as Step[], undone: [] as Step[] })
  function record(step: Step) {
    steps.current = { done: [...steps.current.done, step].slice(-50), undone: [] }
  }
  function undo(again: boolean) {
    const { done, undone } = steps.current
    const step = (again ? undone : done).pop()
    if (!step) return
    if (again) {
      step.again!()
      done.push(step)
    } else {
      step.back()
      if (step.again) undone.push(step)
    }
  }
  function remove(list: BoardCard[]) {
    if (!writable || !list.length || list.some((c) => c.revision == null || removed.has(c.id))) return
    const url = scopePath(path + '/board/trash', areaId)
    hide((prev) => new Map([...prev, ...list.map((c) => [c.id, c.revision!] as const)]))
    const reveal = () =>
      hide((prev) => {
        const next = new Map(prev)
        for (const c of list) next.delete(c.id)
        return next
      })
    run(async () => {
      try {
        if (!(await flushDocuments(user.id, p, list))) {
          reveal()
          notify(tr("Not deleted, because a document isn't saved yet."))
          return
        }
        const items = await Promise.all(
          list.map(async (c) => {
            return { id: c.id, revision: newest(await moving.current.get(c.id), c) }
          })
        )
        const versions = await client.request<Version[]>(url, post({ items }))
        const label =
          list.length === 1
            ? list[0].payload.documentId
              ? tr('Moved the document to the trash.')
              : list[0].cardType === 'anchor'
                ? tr('Removed from the home only. The session goes on.')
                : windowKind(list[0])
                  ? tr('Taken off the canvas.')
                  : list[0].cardType === 'live_ref'
                    ? tr('Removed only the link from the home.')
                    : tr('Removed from the home.')
            : tr('Removed {count} {count/item/items} from the home.', { count: list.length })
        const step = {
          back: () =>
            run(async () => {
              try {
                await client.request(url, post({ items: versions, restore: true }))
                reveal()
              } finally {
                reload()
              }
            }, tr('Restored.'))
        }
        record(step)
        notify(label, () => {
          steps.current.done = steps.current.done.filter((one) => one !== step)
          step.back()
        })
      } catch (e) {
        reveal()
        throw e
      } finally {
        reload()
      }
    })
  }
  const root = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null)
  const [handle, set] = useState<Handle>()
  const [page, toggle] = useState(false)
  const [attempt, retry] = useState(0)
  const [error, fail] = useState(false)
  const [drop, drag] = useState(false)
  // The outline of a window that is being brought here.
  const [ghost, shadow] = useState<WindowKind>()
  useEffect(() => {
    if (!ghost) return
    const over = () => shadow(undefined)
    window.addEventListener('dragend', over)
    return () => window.removeEventListener('dragend', over)
  }, [ghost])
  const [busy, uploading] = useState(false)
  // Where the memo being written will lie, or anywhere there is room.
  const [memo, setMemo] = useState<boolean | (Place & { left: number; top: number })>(false)
  const pointer = useRef<{ x: number; y: number }>(undefined)
  const [draft, changeDraft] = useState('')
  const [writing, write] = useState(false)
  const hasTools = cards.some((c) => c.cardType === 'artifact' && c.payload.manifest)
  const catalog = useCatalog(writable && hasTools, p)
  const hasDrive = !localReview && cards.some(isDrive)
  const previousActive = useRef(active)
  useEffect(() => {
    const resumed = active && !previousActive.current
    previousActive.current = active
    if (!active || !hasDrive) return
    const update = () => {
      if (!document.hidden) reload()
    }
    if (resumed) update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    const timer = setInterval(update, 60000)
    return () => {
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      clearInterval(timer)
    }
  }, [hasDrive, active, reload])

  // For our own pins only, the personal recent list can still supply a title
  // when the board lookup is unavailable. Never reuse it across board reads.
  const [recent, setRecent] = useState<WeakMap<BoardCard, string>>()
  useEffect(() => {
    const unresolved = cards.filter((c) => isDrive(c) && c.payload.refId && !c.payload.url)
    if (localReview || !active || !unresolved.length) return
    const controller = new AbortController()
    client
      .request<{ id: string; name: string }[]>('/api/google/drive', { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return
        const names = new WeakMap<BoardCard, string>()
        for (const card of unresolved) {
          const file = items.find((f) => f.id === card.payload.refId)
          if (file) names.set(card, file.name)
        }
        setRecent(names)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [client, cards, active])
  const sessions = useSessions().list
  const slot = scopeKey(p, areaId)
  const makings = useMakings(slot)
  /** What has lain here as a card. Whoever takes it away gets no glass back for it. */
  const lain = useRef(new Set<string>())
  useEffect(() => {
    for (const { id } of cards) lain.current.add(id)
  }, [cards])
  const rendered = useMemo(
    () => [
      ...cards.map((c) => {
        const changing = makings.find((making) => making.card === c.id && underWay(making))
        if (changing) {
          const { state, doing } = changing
          c = { ...c, payload: { ...c.payload, making: { state, doing } } }
        }
        if (windowKind(c) === 'session') {
          const s = sessions.find((s) => s.id === c.payload.refId)
          if (!s) return c
          const title = s.agent === 'shell' && !s.named ? c.payload.title : s.title
          const status = s.alive || s.state === 'done' ? doing(s) : undefined
          return { ...c, payload: { ...c.payload, title, status } }
        }
        const { attachmentId, mimeType, summary } = c.payload
        if (attachmentId && /^image\//.test(string(mimeType) || string(summary)))
          return { ...c, payload: { ...c.payload, image: path + '/files/' + attachmentId } }
        // Keep unregistered manifests available in the file preview only.
        if (
          c.cardType === 'artifact' &&
          c.payload.manifest &&
          !catalog.data?.some((tool) => matchesManifest(tool, c.payload.manifest))
        ) {
          return { ...c, payload: { ...c.payload, manifest: undefined } }
        }
        const title = recent?.get(c)
        if (title) return { ...c, payload: { ...c.payload, title } }
        if (isView(c)) return { ...c, payload: { ...c.payload, frame: viewAddress(path, c) } }
        type Pages = { image?: string }[] | undefined
        const sources = c.payload.sources as Pages
        const map = c.payload.map as { branches: { sources: Pages }[] } | undefined
        if (!map && !sources?.some((page) => page.image)) return c
        const shown = (pages: Pages) =>
          pages?.map((s) =>
            s.image ? { ...s, image: '/api/workspaces/' + workspace.id + '/previews/' + s.image } : s
          )
        return {
          ...c,
          payload: {
            ...c.payload,
            sources: shown(sources),
            ...(map && {
              map: { ...map, branches: map.branches.map((b) => ({ ...b, sources: shown(b.sources) })) }
            })
          }
        }
      }),
      // What is being made lies there as glass, until the card with the same id takes its place.
      ...makings.flatMap((one) => {
        const { id, title, kind, place, state, doing, text, sketch, card } = one
        const lies = card ?? id
        // What is over without a card leaves nothing behind.
        if (!place || !(underWay(one) || card)) return []
        if (lain.current.has(lies) || cards.some((c) => c.id === lies)) return []
        const making = { state, doing, text, sketch }
        // Of the same type as the card that is coming, so that the pane itself turns into it.
        const view = kind === 'view'
        const cardType = view ? ('artifact' as const) : ('material' as const)
        const payload = { title, making, ...(view && { artifactType: 'view' }) }
        return [{ id, projectId: p, cardType, payload, ...place }]
      })
    ],
    [cards, recent, catalog.data, workspace.id, path, sessions, makings, p]
  )
  function emit(event: CanvasToAiboEvent) {
    if (event.projectId !== p) return
    if (event.type === 'canvas:selection_changed') {
      const summaries = [...event.summaries]
      const refs = event.blockIds.map((id, i) => {
        const card = cards.find((v) => v.id === id)
        if (card && !isDrive(card)) return { id, title: titleOf(card) }
        summaries[i] = card ? tr('Google Drive document') : tr('Board card')
        return { id, title: summaries[i] }
      })
      chooseRefs(p, refs)
      if (client.state === 'online')
        try {
          client.send({ ...event, summaries, areaId })
        } catch {
          notify(tr('What you select is only referred to in this window.'))
        }
    } else if (event.type === 'canvas:ask_amadeus') {
      // What is selected stands at the input already. Only the question is missing.
      hands.finished()
      suggest('')
    } else {
      if (client.state !== 'online') return notify(tr('Reconnect before you promote it.'))
      try {
        // The project default is implicit in the three-hook bridge.
        client.send(areaId === 'main' ? event : { ...event, areaId })
        notify(tr('Asked to make it an app for all projects.'))
      } catch {
        notify(tr('Reconnect before you promote it.'))
      }
    }
  }
  function moved(next: BoardCard[]) {
    const changed = next.filter((c) => {
      const before = cards.find((v) => v.id === c.id)
      return (
        before &&
        (before.x !== c.x || before.y !== c.y || before.width !== c.width || before.height !== c.height)
      )
    })
    if (!changed.length) return
    const before = changed.map((c) => cards.find((v) => v.id === c.id)!)
    const lay = (list: BoardCard[]) => () => live.current.place(list)
    record({ back: lay(before), again: lay(changed) })
    place(changed)
  }
  /** Lays cards where they are in this list, and as large. */
  function place(list: BoardCard[]) {
    run(async () => {
      try {
        await Promise.all(
          list.map(async (c) => {
            const before = cards.find((v) => v.id === c.id)
            if (!before) return
            const write = async (previous?: BoardCard) =>
              client.request<BoardCard>(
                scopePath(path + '/board/' + c.id, areaId),
                updated('PUT', {
                  ...before,
                  payload: isDrive(before) ? { refType: 'drive' } : before.payload,
                  x: c.x,
                  y: c.y,
                  width: c.width,
                  height: c.height,
                  revision: newest(previous, c, before)
                })
              )
            const prev = moving.current.get(c.id)
            const next = prev ? prev.then(write) : write()
            moving.current.set(c.id, next)
            try {
              await next
            } catch (e) {
              if (moving.current.get(c.id) === next) moving.current.delete(c.id)
              throw e
            }
          })
        )
      } finally {
        reload()
      }
    })
  }
  const lifting = useRef(new Set<string>())
  // A page just made, to be brought into view once it lies on the board.
  const [made, make] = useState<string>()
  function lift(card: BoardCard, branch: string) {
    const key = card.id + '/' + branch
    if (lifting.current.has(key)) return
    lifting.current.add(key)
    run(async () => {
      try {
        const page = await client.request<{ id: string; title: string }>(
          scopePath(path + '/documents/' + card.id + '/branches/' + branch, areaId),
          post()
        )
        make(page.id)
        notify(tr('Took “{title}” out as a document.', { title: page.title }), () => {
          const added = live.current.props.cards.find((c) => c.id === page.id)
          if (added) live.current.remove([added])
        })
        reload()
      } finally {
        lifting.current.delete(key)
      }
    })
  }
  const follow = (link: CardLink, card: BoardCard) => {
    if (link.kind === 'page') props.openPage?.(link.url)
    else if (link.kind === 'say')
      window.dispatchEvent(new CustomEvent('aibo:say', { detail: link.text }))
    else lift(card, link.branch)
  }
  const [scale, rescale] = useState(1)
  const [enlarged, enlarge] = useState<string>()
  const large = useRef<HTMLIFrameElement>(null)
  const whole = cards.find((c) => c.id === enlarged && isView(c))
  useViews({ path, cards, handle, large, opened: whole?.id, openPage: props.openPage })
  const inside = useEntered(handle, active && !page)
  function blank(at: Place) {
    const box = root.current!.getBoundingClientRect()
    const { x, y } = pointer.current ?? { x: box.left + 40, y: box.top + 40 }
    if (writable) setMemo({ ...at, left: x - box.left, top: y - box.top })
  }
  /** Tells which part of the canvas is in front of the person. */
  function look() {
    // What is enlarged covers all the others.
    const region = active && !page && !whole ? handle?.region() : undefined
    const card = (id: string) => {
      const { x, y, width = 280, height = 132 } = rendered.find((c) => c.id === id) ?? {}
      return x === undefined || y === undefined ? undefined : { x, y, width, height }
    }
    shows(slot, region && { region, card })
  }
  const now = { props, emit, moved, place, undo, rendered, remove, follow, inside, blank, look }
  const live = useRef(now)
  live.current = now
  useEffect(look, [active, page, handle, rendered, slot, !!whole])
  useEffect(() => {
    if (!handle) return
    const resized = new ResizeObserver(() => live.current.look())
    resized.observe(handle.host)
    return () => {
      resized.disconnect()
      shows(slot)
    }
  }, [handle, slot])
  useEffect(() => {
    let disposed = false,
      board: Handle | undefined
    fail(false)
    set(undefined)
    const el = document.createElement('div')
    el.style.height = '100%'
    root.current!.append(el)
    void mountBoard(el, {
      projectId: p,
      cards: live.current.rendered,
      mode: page ? 'page' : 'edgeless',
      readOnly: !writable,
      emit: (e) => live.current.emit(e),
      onRemove: (list) => live.current.remove(list),
      onUndo: (again) => live.current.undo(again),
      onChange: (list) => live.current.moved(list),
      onStop: (id) => stopMaking(client, scopePath(path + '/companion', areaId), id),
      onOpen: (c) => {
        if (isDrive(c) && !c.payload.url)
          return notify(
            localReview
              ? tr("This PC can't load Google Drive documents.")
              : tr(
                  'Connect your Google account again under “Today”, or check your access to the document.'
                )
          )
        if (isView(c)) enlarge(c.id)
        else live.current.props.open(c)
      },
      onGuide: (detail) => window.dispatchEvent(new CustomEvent('aibo:look', { detail })),
      onLink: (link, card) => live.current.follow(link, card),
      onEnter: (c) => void live.current.inside.enter(c),
      onMove: () => {
        live.current.inside.moved()
        live.current.look()
      },
      onBlank: (at) => live.current.blank(at),
      onZoom: rescale,
      onHighlight: (id) => live.current.props.onHighlight(id),
      onCloseTabs: (id) => live.current.props.closeOwned(id)
    }).then(
      (result) => {
        if (disposed) return result.destroy()
        board = result
        set(result)
      },
      () => {
        if (!disposed) fail(true)
      }
    )
    return () => {
      disposed = true
      board?.destroy()
      el.remove()
    }
  }, [p, writable, page, attempt])
  useEffect(() => handle?.setCards(rendered), [handle, rendered])
  useEffect(() => {
    if (!made || !handle || !cards.some((c) => c.id === made)) return
    void handle.show(made)
    make(undefined)
  }, [handle, cards, made])
  const done = useRef<BoardCommand | undefined>(undefined)
  const { command } = props
  useEffect(() => {
    if (!command || command === done.current || !active) return
    done.current = command
    if (command.type === 'file') file.current?.click()
    if (command.type === 'memo') setMemo(true)
  }, [command, active])
  useEffect(() => handle?.highlightAnchor(highlight), [handle, highlight])
  useEvents((e) => {
    // Desk reloads all inserted cards. Show artifacts only after the catalog check above.
    if (
      e.type === 'aibo:insert_card' &&
      e.projectId === p &&
      (!e.areaId || e.areaId === areaId) &&
      e.cardType !== 'artifact'
    )
      handle?.receive(e)
  })
  useEffect(() => {
    if (!active || !handle || spot?.type !== 'aibo:spotlight') return
    if (spot.blockId && !rendered.some((c) => c.id === spot.blockId)) {
      const t = setTimeout(() => {
        props.clear()
        notify(tr("Couldn't find that card on the board."))
      }, 4000)
      return () => clearTimeout(t)
    }
    const frame = requestAnimationFrame(() => {
      handle.receive(spot)
      props.clear()
    })
    return () => cancelAnimationFrame(frame)
  }, [active, handle, spot, rendered])
  /** Where the pointer is, if it is over the canvas. Otherwise a free spot in what can be seen. */
  const here = () => (pointer.current && handle?.at(pointer.current)) || { near: handle?.region() }
  async function memorize(text: string, at: ReturnType<typeof here> = { near: handle?.region() }) {
    const whole = text.trim()
    const [heading, ...body] = whole.split('\n')
    const title = heading.replace(/^#+\s*/, '').slice(0, 200) || tr('Note')
    // A short first line stands above the rest. A sentence is part of what is read.
    const rest = (heading !== title || title.length <= 28) && body.join('\n').trim()
    const shown = rest || whole
    const card = await insert(p, 'material', { title, text: shown, summary: shown.slice(0, 360) }, at)
    make(card.id)
    reload()
  }
  const pasted = useRef((_: ClipboardEvent) => {})
  pasted.current = (e) => {
    const from = e.target
    if (
      !e.clipboardData ||
      page ||
      !writable ||
      document.querySelector('dialog[open]') ||
      (from instanceof Element && from.closest('input, textarea, [contenteditable=true], .cw'))
    )
      return
    const files = Array.from(e.clipboardData.files)
    const text = e.clipboardData.getData('text/plain').trim()
    if (!files.length && !text) return
    e.preventDefault()
    if (files.length) return upload(files, here())
    const url = /^https?:\/\/\S+$/i.test(text) ? webUrl(text) : undefined
    const host = url && new URL(url).hostname
    run(async () => {
      if (!url) return memorize(text.slice(0, 32768), here())
      const card = await insert(p, 'material', { url, title: host!, summary: host! }, here())
      make(card.id)
      reload()
    })
  }
  useEffect(() => {
    if (!active) return
    const paste = (e: ClipboardEvent) => pasted.current(e)
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [active])
  function upload(files: File[], at?: ReturnType<typeof here>) {
    if (!writable || busy || page || !files.length) return
    uploading(true)
    run(async () => {
      try {
        for (const [i, f] of files.entries()) {
          const form = new FormData()
          form.set('file', f)
          const a = await client.request<{
            id: string
            filename: string
            mimeType: string
            sizeBytes: number
          }>(path + '/files', { method: 'POST', body: form })
          const card = await insert(
            p,
            'material',
            {
              title: a.filename,
              attachmentId: a.id,
              mimeType: a.mimeType,
              summary: a.mimeType + ' · ' + Math.ceil(a.sizeBytes / 1024) + ' KB'
            },
            {
              ...(at && 'x' in at ? { x: at.x + i * 28, y: at.y + i * 28 } : { near: handle?.region() }),
              ...(await shapeOf(f))
            }
          )
          make(card.id)
        }
      } finally {
        uploading(false)
        reload()
      }
    }, tr('Added the file to the board.'))
  }
  return (
    <section
      className="d-board"
      data-list={page || undefined}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerLeave={() => {
        pointer.current = undefined
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          drag(writable && !page)
        }
        const kind = !page && props.takeOut && carried(e, p)
        if (!kind) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        shadow(kind)
        const box = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - box.left - (sizes[kind].width / 2) * scale
        e.currentTarget.style.setProperty('--carried', `${x}px ${e.clientY - box.top - grab * scale}px`)
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
        drag(false)
        shadow(undefined)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        shadow(undefined)
        const what = dropped(e, p)
        const at = handle && !page ? handle.at({ x: e.clientX, y: e.clientY }) : undefined
        if (!what) return upload(Array.from(e.dataTransfer.files), at)
        const size = sizes[what.window]
        props.takeOut?.(what, at && { x: at.x - size.width / 2, y: at.y - grab, ...size })
      }}
    >
      <input
        type="file"
        multiple
        hidden
        ref={file}
        onChange={(e) => {
          upload(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {error && <Status error={true} reload={() => retry((n) => n + 1)} />}
      {!!catalog.error && hasTools && (
        <div className="d-row d-warning">
          {tr("Couldn't confirm that the tool may run.")}{' '}
          <button onClick={catalog.reload}>{tr('Try again')}</button>
        </div>
      )}
      {memo && active && writable && !page && (
        <form
          className="d-quick-memo"
          style={
            typeof memo === 'object'
              ? {
                  left: `min(${memo.left}px, 100% - 376px)`,
                  top: `min(${memo.top}px, 100% - 230px)`,
                  bottom: 'auto',
                  translate: 'none'
                }
              : undefined
          }
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft.trim() || writing) return
            write(true)
            run(async () => {
              try {
                await memorize(draft, typeof memo === 'object' ? { x: memo.x, y: memo.y } : undefined)
                changeDraft('')
                setMemo(false)
              } finally {
                write(false)
              }
            })
          }}
        >
          <textarea
            aria-label={tr('Note text')}
            autoFocus
            maxLength={32768}
            rows={3}
            placeholder={tr('Note')}
            value={draft}
            onChange={(e) => changeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                e.preventDefault()
                setMemo(false)
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div className="d-row">
            <button className="d-end" type="button" onClick={() => setMemo(false)}>
              {tr('Close')}
            </button>
            <button type="submit" disabled={writing || !draft.trim()} className="d-primary">
              {tr('Add')}
            </button>
          </div>
        </form>
      )}
      <div className="d-flex" ref={root} />
      {handle && !rendered.length && !memo && !drop && (
        <div className="b-empty">
          <LayoutGrid />
          <span>{tr('Talk to Aibo, and what it does unfolds here')}</span>
        </div>
      )}
      <div className="b-tools" role="toolbar" aria-label={tr('Board tools')}>
        {props.tools}
        {writable && !page && (
          <>
            <button
              title={tr('Upload a file')}
              aria-label={tr('Upload a file')}
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              <Paperclip />
            </button>
            <button
              title={tr('Note')}
              aria-label={tr('Note')}
              onClick={() => setMemo(!memo)}
              aria-pressed={!!memo}
            >
              <NotebookPen />
            </button>
          </>
        )}
        <hr />
        <button
          title={tr('Switch board view')}
          aria-label={page ? tr('Cards') : tr('List view')}
          onClick={() => toggle(!page)}
        >
          {page ? <LayoutGrid /> : <List />}
        </button>
        {!page && (
          <>
            <button
              className="b-step"
              title={tr('Smaller')}
              aria-label={tr('Smaller')}
              onClick={() => handle?.zoom('out')}
            >
              <Minus />
            </button>
            <button
              className="b-scale"
              title={tr('Actual size')}
              aria-label={tr('Actual size')}
              onClick={() => handle?.zoom('reset')}
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              className="b-step"
              title={tr('Larger')}
              aria-label={tr('Larger')}
              onClick={() => handle?.zoom('in')}
            >
              <Plus />
            </button>
            <button
              title={tr('Show everything')}
              aria-label={tr('Show everything')}
              onClick={() => handle?.zoom('fit')}
            >
              <Maximize />
            </button>
          </>
        )}
      </div>
      {whole && (
        <LargeView
          card={whole}
          path={path}
          frame={large}
          close={() => {
            // The small one shows what was done in the large one.
            handle?.refresh(whole.id)
            enlarge(undefined)
          }}
        />
      )}
      {drop && <div className="d-drop">{tr('Drop files onto the board')}</div>}
      {ghost && (
        <div className="cw-carry">
          <i
            style={
              {
                width: sizes[ghost].width * scale,
                height: sizes[ghost].height * scale
              } as CSSProperties
            }
          />
        </div>
      )}
      {handle && !page && (
        <Windows
          cards={rendered}
          handle={handle}
          entered={inside.entered}
          leave={inside.leave}
          p={p}
          path={path}
          scale={scale}
          active={active}
          openPage={(url) => props.openPage?.(url)}
        />
      )}
      {handle &&
        cards.map((card) => {
          // A window or a line to something elsewhere went by what that thing did.
          const { refType, refId } = card.payload
          const elsewhere = windowKind(card) === 'session' || refType === 'issue'
          const id = elsewhere ? string(refId) : card.id
          return createPortal(
            <Along
              id={id}
              project={card.projectId}
              session={windowKind(card) === 'session'}
              slot={'along-' + card.id}
            />,
            handle.host,
            card.id
          )
        })}
    </section>
  )
}

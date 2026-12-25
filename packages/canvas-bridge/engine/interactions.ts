import type { BoardCard } from '@aibo/protocol'
import { type BlockStdScope, GfxController } from '#blocksuite'
import type { BoardOptions } from '../src/index.ts'
import { details, field, windowKind, type CardLink } from '../src/cards.ts'
import { CardModel, geometry, realCards } from './models.ts'

type Drag = {
  pointer: number
  x: number
  y: number
  shift: boolean
  source?: CardModel
  moving: CardModel[]
  started: boolean
  /** The size a card had when its corner was taken. */
  size?: { w: number; h: number }
  /** Pressed on the contents of a window that nobody has entered yet. */
  glass: boolean
}
/** What happens inside a window on the board is that window's own business. */
const within = (event: Event) =>
  event
    .composedPath()
    .some((el) => el instanceof HTMLSlotElement && /^(window|tools|along)-/.test(el.name))

export function interactions(
  std: BlockStdScope,
  options: BoardOptions,
  viewport: HTMLElement,
  band: HTMLElement,
  ask: HTMLButtonElement,
  paint: () => void,
  relayout: () => void,
  scale: () => number
) {
  const { store, host } = std
  const { projectId, emit, onOpen, onCloseTabs, onHighlight } = options
  const gfx = std.get(GfxController)
  const controller = new AbortController()
  const listener = { signal: controller.signal }
  const current = () =>
    gfx.selection.selectedElements.filter((m): m is CardModel => m instanceof CardModel)
  const view = (m: CardModel) => std.view.getBlock(m.id)?.querySelector('article')
  const model = (el: EventTarget | null) => {
    const id = el instanceof Element && el.closest<HTMLElement>('aibo-card')?.dataset.blockId
    const found = id ? store.getModelById<CardModel>(id) : undefined
    // A press on glass is a press on the bare board.
    return found && !found.glass ? found : undefined
  }
  function open(card: BoardCard) {
    const url = field(card, 'url')
    if (url) {
      try {
        const parsed = new URL(url)
        if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return
      } catch {
        return
      }
    }
    onOpen?.(card)
  }
  viewport.addEventListener(
    'click',
    (event) => {
      if (within(event) || !(event.target instanceof Element)) return
      const stop = event.target.closest('[data-action="stop"]')
      if (stop) return options.onStop?.(stop.closest('article')!.dataset.cardId!)
      const m = model(event.target)
      if (!m) return
      const action = event.target.closest('button')?.dataset.action
      const card = m.card
      const link = event.target.closest<HTMLElement>('[data-link]')?.dataset.link
      if (link) {
        options.onLink?.(JSON.parse(link) as CardLink, card)
        return
      }
      if (action === 'open' || (!action && store.readonly && m.kind === 'live_ref')) open(card)
      if (store.readonly) return
      if (action === 'remove' && options.onRemove) {
        remove([m])
        return
      }
      if (action === 'promote' && m.kind === 'artifact')
        emit({ type: 'canvas:promote_artifact', projectId, blockId: card.id })
      if (action === 'close' && m.kind === 'anchor' && field(card, 'status') === 'completed')
        onCloseTabs?.(details(card).anchorId!)
    },
    listener
  )

  let hovered: string | null = null
  function highlight(id: string | null) {
    if (id === hovered) return
    hovered = id
    onHighlight?.(id)
  }
  for (const name of ['pointerover', 'focusin'] as const)
    viewport.addEventListener(
      name,
      (event) => {
        const m = model(event.target)
        highlight(m?.kind === 'anchor' ? details(m.card).anchorId : null)
      },
      listener
    )
  viewport.addEventListener('pointerleave', () => highlight(null), listener)
  viewport.addEventListener(
    'focusout',
    (event) => {
      if (!model(event.relatedTarget)) highlight(null)
    },
    listener
  )

  function select(models: CardModel[], explicit = false) {
    if (store.readonly) return
    const next = [...new Set(models)].slice(0, 256)
    const ids = gfx.selection.selectedIds
    if (next.length === ids.length && next.every((m, i) => m.id === ids[i])) {
      // Sending a question consumes its references, not the visual selection.
      // Picking the same card again must attach it to the new question.
      if (!explicit) return
    } else {
      gfx.selection.set({ elements: next.map((m) => m.id) })
      paint()
    }
    const cards = next.map((m) => m.card)
    emit({
      type: 'canvas:selection_changed',
      projectId,
      blockIds: cards.map((c) => c.id),
      summaries: cards.map((c) => {
        const { summary, title } = details(c)
        return (summary || title).slice(0, 4096)
      })
    })
  }
  function remove(items: CardModel[]) {
    if (store.readonly || !items.length || !options.onRemove) return
    const discard = new Set(items.map((m) => m.id))
    const all = realCards(store)
    const index = all.findIndex((m) => discard.has(m.id))
    const neighbor = all.slice(index + 1).find((m) => !discard.has(m.id)) ?? all[index - 1]
    cancel()
    select(current().filter((m) => !discard.has(m.id)))
    highlight(null)
    ;((neighbor && view(neighbor)) || viewport).focus({ preventScroll: true })
    options.onRemove(items.map((m) => m.card))
  }
  function choose(m: CardModel, shift: boolean) {
    if (!shift) select([m], true)
    else select(gfx.selection.has(m.id) ? current().filter((item) => item !== m) : [...current(), m])
  }
  ask.addEventListener(
    'click',
    () => {
      const blockIds = current().map((m) => m.props.cardId)
      if (!store.readonly && blockIds.length) emit({ type: 'canvas:ask_amadeus', projectId, blockIds })
    },
    listener
  )

  let drag: Drag | undefined
  function cancel() {
    if (!drag) return
    for (const m of drag.moving) {
      const { style } = view(m) ?? {}
      style?.removeProperty('translate')
      if (drag.size) {
        style?.setProperty('--w', m.w + 'px')
        style?.setProperty('--h', m.h + 'px')
      }
    }
    if (viewport.hasPointerCapture(drag.pointer)) viewport.releasePointerCapture(drag.pointer)
    drag = undefined
    band.hidden = true
    viewport.removeAttribute('data-dragging')
  }

  viewport.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && !store.readonly && (drag || current().length)) {
        event.stopPropagation()
        cancel()
        select([])
        return
      }
      const own =
        event.target instanceof HTMLElement &&
        (event.target === viewport || event.target.matches('article'))
      if (
        own &&
        !store.readonly &&
        options.onUndo &&
        !drag &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        (event.code === 'KeyZ' || event.code === 'KeyY')
      ) {
        event.preventDefault()
        event.stopPropagation()
        options.onUndo(event.shiftKey || event.code === 'KeyY')
        return
      }
      if (
        own &&
        !store.readonly &&
        options.onRemove &&
        !drag &&
        !event.metaKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.isComposing &&
        (event.key === 'Delete' || event.key === 'Backspace')
      ) {
        event.preventDefault()
        event.stopPropagation()
        if (event.repeat) return
        const target = model(event.target)
        remove(target && !gfx.selection.has(target.id) ? [target] : current())
        return
      }
      if (!(event.target instanceof HTMLElement) || !event.target.matches('article')) return
      const m = model(event.target)
      if (!m) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (options.onEnter && windowKind(m.card)) options.onEnter(m.card)
        else open(m.card)
      }
      if (event.key === ' ' && !store.readonly) {
        event.preventDefault()
        choose(m, event.shiftKey)
      }
    },
    listener
  )
  function point(event: MouseEvent) {
    const bounds = host.getBoundingClientRect()
    return {
      x: (event.clientX - bounds.left) / scale(),
      y: (event.clientY - bounds.top) / scale()
    }
  }
  viewport.addEventListener(
    'pointerdown',
    (event) => {
      if (
        store.readonly ||
        drag ||
        !event.isPrimary ||
        event.button !== 0 ||
        !(event.target instanceof Element) ||
        within(event) ||
        event.target.closest('button, summary')
      )
        return
      const source = model(event.target)
      const size = source && event.target.closest('.grip') ? { w: source.w, h: source.h } : undefined
      drag = {
        pointer: event.pointerId,
        ...point(event),
        shift: event.shiftKey,
        source,
        moving: [],
        started: false,
        size,
        glass: !!event.target.closest('.glass')
      }
      viewport.setPointerCapture(event.pointerId)
      if (source) view(source)?.focus({ preventScroll: true })
      else viewport.focus({ preventScroll: true })
    },
    listener
  )

  function preview(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return
    const { x, y } = point(event)
    const dx = x - drag.x,
      dy = y - drag.y
    if (!drag.started && Math.hypot(dx, dy) < 4) return
    if (!drag.started) {
      drag.started = true
      viewport.toggleAttribute('data-dragging', true)
      if (drag.source)
        drag.moving = !drag.size && gfx.selection.has(drag.source.id) ? current() : [drag.source]
      options.onMove?.()
    }
    if (drag.size) {
      const [least, low] = windowKind(drag.source!.card) ? [320, 200] : [210, 96]
      const w = Math.min(4096, Math.max(least, Math.round(drag.size.w + dx)))
      const h = Math.min(4096, Math.max(low, Math.round(drag.size.h + dy)))
      const { style } = view(drag.source!) ?? {}
      style?.setProperty('--w', w + 'px')
      style?.setProperty('--h', h + 'px')
      return { dx, dy, rect: { x: 0, y: 0, w, h } }
    }
    const rect = { x: Math.min(x, drag.x), y: Math.min(y, drag.y), w: Math.abs(dx), h: Math.abs(dy) }
    if (!drag.source) {
      band.hidden = false
      Object.assign(band.style, {
        left: rect.x * scale() + 'px',
        top: rect.y * scale() + 'px',
        width: rect.w * scale() + 'px',
        height: rect.h * scale() + 'px'
      })
    }
    for (const m of drag.moving) view(m)?.style.setProperty('translate', dx + 'px ' + dy + 'px')
    return { dx, dy, rect }
  }
  viewport.addEventListener(
    'dblclick',
    (event) => {
      if (within(event)) return
      // The board holds the pointer while it is down, so the event names the board and not the card.
      const root = viewport.getRootNode() as Document | ShadowRoot
      const hit = root.elementFromPoint(event.clientX, event.clientY)
      // Nor does a double click on glass make a memo behind it.
      if (hit?.closest('[data-making="glass"]')) return
      const m = model(hit)
      if (!m) {
        const { x, y } = point(event)
        const { style } = host
        options.onBlank?.({
          x: x - parseFloat(style.getPropertyValue('--left')),
          y: y - parseFloat(style.getPropertyValue('--top'))
        })
      } else if (!hit?.closest('button, summary')) open(m.card)
    },
    listener
  )
  // The middle button, or Space with the left one, drags the whole board.
  let hand = false
  let pan: { pointer: number; x: number; y: number; left: number; top: number } | undefined
  viewport.addEventListener(
    'keydown',
    (event) => {
      if (event.key === ' ' && event.target === viewport) {
        event.preventDefault()
        hand = true
        viewport.toggleAttribute('data-hand', true)
      }
    },
    listener
  )
  const drop = () => {
    hand = false
    viewport.removeAttribute('data-hand')
  }
  window.addEventListener('keyup', (event) => event.key === ' ' && drop(), listener)
  window.addEventListener('blur', drop, listener)
  viewport.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 1 && !(hand && event.button === 0)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      pan = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop
      }
      viewport.setPointerCapture(event.pointerId)
    },
    { ...listener, capture: true }
  )
  viewport.addEventListener(
    'pointermove',
    (event) => {
      if (pan?.pointer !== event.pointerId) return
      viewport.scrollTo(pan.left + pan.x - event.clientX, pan.top + pan.y - event.clientY)
    },
    listener
  )
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    viewport.addEventListener(
      name,
      (event) => pan?.pointer === event.pointerId && (pan = undefined),
      listener
    )
  viewport.addEventListener('pointermove', preview, listener)
  viewport.addEventListener('pointercancel', cancel, listener)
  viewport.addEventListener('lostpointercapture', cancel, listener)
  viewport.addEventListener(
    'pointerup',
    (event) => {
      if (!drag || drag.pointer !== event.pointerId) return
      const { source, shift, size, glass } = drag
      const result = preview(event)
      const moving = drag.moving
      cancel()
      if (!result) {
        if (source) {
          if (glass && !shift && options.onEnter) return options.onEnter(source.card)
          choose(source, shift)
          if (
            !shift &&
            ((source.kind === 'live_ref' && !windowKind(source.card)) ||
              (source.kind === 'artifact' && source.card.payload.artifactType === 'document'))
          )
            open(source.card)
        } else if (!shift) select([])
        return
      }
      const { dx, dy, rect } = result
      if (!source) {
        rect.x -= parseFloat(host.style.getPropertyValue('--left'))
        rect.y -= parseFloat(host.style.getPropertyValue('--top'))
        const hits = gfx
          .getElementsByBound(rect, { type: 'block' })
          .filter((m): m is CardModel => m instanceof CardModel && !m.glass)
        select(shift ? [...current(), ...hits] : hits)
        return
      }
      store.transact(() => {
        for (const m of moving)
          store.updateBlock(
            m,
            size
              ? {
                  xywh: geometry({ ...m.card, width: rect.w, height: rect.h }),
                  width: rect.w,
                  height: rect.h
                }
              : { xywh: geometry({ ...m.card, x: m.x + dx, y: m.y + dy }) }
          )
      })
      relayout()
      if (!size) select(moving)
      options.onChange?.(realCards(store).map((m) => m.card))
    },
    listener
  )
  return {
    cancel,
    /** Whether new contents leave the cards under the pointer where they are. */
    holds(cards: BoardCard[]) {
      return !!drag?.moving.every((m) =>
        cards.some(
          (c) =>
            c.id === m.props.cardId &&
            (c.revision ?? -1) === m.props.revision &&
            geometry(c) === m.props.xywh
        )
      )
    },
    dispose() {
      cancel()
      controller.abort()
      highlight(null)
    }
  }
}

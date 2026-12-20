import type { BoardCard } from '@aibo/protocol'
import { type BlockStdScope, GfxController } from '#blocksuite'
import type { BoardOptions } from '../src/index.ts'
import { details, field } from '../src/cards.ts'
import { CardModel, children, geometry } from './models.ts'

type Drag = {
  pointer: number
  x: number
  y: number
  shift: boolean
  source?: CardModel
  moving: CardModel[]
  started: boolean
}

export function interactions(
  std: BlockStdScope,
  options: BoardOptions,
  viewport: HTMLElement,
  band: HTMLElement,
  ask: HTMLButtonElement,
  paint: () => void,
  relayout: () => void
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
    return id ? (store.getModelById<CardModel>(id) ?? undefined) : undefined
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
      const m = model(event.target)
      if (!m || !(event.target instanceof Element)) return
      const action = event.target.closest('button')?.dataset.action
      const card = m.card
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
    const all = children(store)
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
    for (const m of drag.moving) view(m)?.style.removeProperty('translate')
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
      if (
        event.target instanceof HTMLElement &&
        (event.target === viewport || event.target.matches('article')) &&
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
        open(m.card)
      }
      if (event.key === ' ' && !store.readonly) {
        event.preventDefault()
        choose(m, event.shiftKey)
      }
    },
    listener
  )
  function point(event: PointerEvent) {
    const bounds = host.getBoundingClientRect()
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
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
        event.target.closest('button')
      )
        return
      const source = model(event.target)
      drag = {
        pointer: event.pointerId,
        ...point(event),
        shift: event.shiftKey,
        source,
        moving: [],
        started: false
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
      if (drag.source) {
        drag.moving = gfx.selection.has(drag.source.id) ? current() : [drag.source]
      }
    }
    const rect = { x: Math.min(x, drag.x), y: Math.min(y, drag.y), w: Math.abs(dx), h: Math.abs(dy) }
    if (!drag.source) {
      band.hidden = false
      Object.assign(band.style, {
        left: rect.x + 'px',
        top: rect.y + 'px',
        width: rect.w + 'px',
        height: rect.h + 'px'
      })
    }
    for (const m of drag.moving) view(m)?.style.setProperty('translate', dx + 'px ' + dy + 'px')
    return { dx, dy, rect }
  }
  viewport.addEventListener('pointermove', preview, listener)
  viewport.addEventListener('pointercancel', cancel, listener)
  viewport.addEventListener('lostpointercapture', cancel, listener)
  viewport.addEventListener(
    'pointerup',
    (event) => {
      if (!drag || drag.pointer !== event.pointerId) return
      const { source, shift } = drag
      const result = preview(event)
      const moving = drag.moving
      cancel()
      if (!result) {
        if (source) {
          choose(source, shift)
          if (
            !shift &&
            (source.kind === 'live_ref' ||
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
          .filter((m): m is CardModel => m instanceof CardModel)
        select(shift ? [...current(), ...hits] : hits)
        return
      }
      store.transact(() => {
        for (const m of moving)
          store.updateBlock(m, { xywh: geometry({ ...m.card, x: m.x + dx, y: m.y + dy }) })
      })
      relayout()
      select(moving)
      options.onChange?.(children(store).map((m) => m.card))
    },
    listener
  )
  return {
    cancel,
    dispose() {
      cancel()
      controller.abort()
      highlight(null)
    }
  }
}

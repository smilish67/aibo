import { AiboToCanvasEvent, spotlightDuration, type BoardCard } from '@aibo/protocol'
import { BlockStdScope, GfxController } from '#blocksuite'
import { tr } from '@aibo/words'
import type { mountBoard } from '../src/index.ts'
import { inserted, projectCards } from '../src/cards.ts'
import { interactions } from './interactions.ts'
import { boardDocument } from './document.ts'
import { children, extensions, reconcile, type CardModel } from './models.ts'
import { views } from './views.ts'
import css from './style.css?inline'

export const mount: typeof mountBoard = async (container, options) => {
  const { projectId } = options
  const page = options.mode === 'page'
  const readOnly = page || !!options.readOnly
  const doc = boardDocument(projectId)
  const writer = doc.getStore({ id: projectId, extensions }).load()
  writer.addBlock('aibo:board', { id: '@root' })
  reconcile(writer, projectCards(projectId, options.cards))
  const store = readOnly ? doc.getStore({ readonly: true, extensions }).load() : writer
  const std = new BlockStdScope({ store, extensions: views() })
  const editor = std.render()
  const gfx = std.get(GfxController)
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;height:100%;position:relative;overflow:hidden'
  const shadow = wrapper.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = css
  const viewport = document.createElement('section')
  viewport.className = page ? 'page' : 'edgeless'
  viewport.tabIndex = -1
  viewport.toggleAttribute('data-remove', !readOnly && !!options.onRemove)
  viewport.ariaLabel = tr('Project board')
  viewport.toggleAttribute('data-readonly', readOnly)
  viewport.toggleAttribute('data-open', !!options.onOpen)
  viewport.toggleAttribute('data-close', !!options.onCloseTabs)
  viewport.toggleAttribute('data-stop', !readOnly && !!options.onStop)
  const band = document.createElement('div')
  band.className = 'band'
  band.hidden = true
  const ask = document.createElement('button')
  ask.type = 'button'
  ask.className = 'ask'
  ask.hidden = true
  viewport.append(editor, band)
  shadow.append(style, viewport, ask)
  container.append(wrapper)
  await editor.updateComplete
  let disposed = false
  let tabAnchor: string | null = null
  let timer: number | undefined
  let scale = 1
  let extent = 1
  let entered: string | null = null
  const cards = () => children(store).map((m) => m.card)
  const find = (id: string) =>
    editor.querySelector<HTMLElement>('[data-card-id="' + CSS.escape(id) + '"]')
  function layout() {
    if (page) return
    const blocks = children(store)
    const left = blocks.reduce((v, m) => Math.min(v, m.x - 24), 0)
    const top = blocks.reduce((v, m) => Math.min(v, m.y - 24), 0)
    editor.style.setProperty('--left', -left + 'px')
    editor.style.setProperty('--top', -top + 'px')
    extent = blocks.reduce((v, m) => Math.max(v, m.x + m.w + 48 - left), 0)
    // Room to bring the last card out from behind whoever stands in front.
    editor.style.width = `calc(${extent}px + var(--aibo-cover, 0px))`
    editor.style.height = blocks.reduce((v, m) => Math.max(v, m.y + m.h + 120 - top), 0) + 'px'
  }
  // The strip on the right where Aibo stands in front of the board.
  const clear = () =>
    viewport.clientWidth - (parseFloat(getComputedStyle(viewport).getPropertyValue('--aibo-cover')) || 0)
  /** The strip at the bottom over which the tools float. */
  const low = 76
  function at({ x, y }: { x: number; y: number }) {
    const box = editor.getBoundingClientRect()
    const offset = (name: string) => parseFloat(editor.style.getPropertyValue(name)) || 0
    return {
      x: (x - box.left) / scale - offset('--left'),
      y: (y - box.top) / scale - offset('--top')
    }
  }
  function zoomTo(next: number, x = clear() / 2, y = viewport.clientHeight / 2) {
    if (page) return
    next = Math.max(0.25, Math.min(2, Math.round(next * 100) / 100))
    if (next === scale) return
    const left = ((viewport.scrollLeft + x) * next) / scale - x
    const top = ((viewport.scrollTop + y) * next) / scale - y
    scale = next
    viewport.style.setProperty('--grid', 20 * scale + 'px')
    editor.style.zoom = String(scale)
    viewport.scrollTo(left, top)
    options.onZoom?.(scale)
  }
  viewport.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      // Also over a window, whose contents would scroll or zoom by themselves.
      event.stopPropagation()
      const box = viewport.getBoundingClientRect()
      zoomTo(
        scale * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) / 400),
        event.clientX - box.left,
        event.clientY - box.top
      )
    },
    { passive: false, capture: true }
  )
  viewport.addEventListener('scroll', () => options.onMove?.(), { passive: true })
  layout()
  const gestures = interactions(std, options, viewport, band, ask, paint, layout, () => scale)
  function paint() {
    for (const el of editor.querySelectorAll<HTMLElement>('article')) {
      el.toggleAttribute('data-highlight', !!tabAnchor && el.dataset.anchor === tabAnchor)
      el.toggleAttribute(
        'data-selected',
        gfx.selection.has(el.closest<HTMLElement>('aibo-card')!.dataset.blockId!)
      )
      el.toggleAttribute('data-entered', el.dataset.cardId === entered)
    }
    const count = gfx.selection.selectedIds.length
    ask.hidden = readOnly || !count
    ask.textContent = tr('✦ Ask Aibo  ·  {count}', { count })
  }
  function setCards(next: BoardCard[]) {
    if (disposed) return
    const list = projectCards(projectId, next)
    // A map that grows elsewhere must not take a card out of the person's hand.
    if (!gestures.holds(list)) gestures.cancel()
    reconcile(writer, list)
    layout()
    const retained = gfx.selection.selectedIds.filter((id) => store.hasBlock(id))
    if (retained.length !== gfx.selection.selectedIds.length) {
      gfx.selection.set({ elements: retained })
      options.onSelectionPruned?.(
        children(store)
          .filter((m) => retained.includes(m.id))
          .map((m) => m.card)
      )
    }
    void editor.updateComplete.then(() => {
      if (!disposed) paint()
    })
  }
  function spotlight(id: string, fromReply: boolean) {
    const el = find(id)
    if (!el || disposed) return
    clearTimeout(timer)
    editor.querySelector('[data-spotlight]')?.removeAttribute('data-spotlight')
    const a = el.getBoundingClientRect(),
      b = viewport.getBoundingClientRect()
    viewport.scrollBy({
      left: a.left - b.left + (a.width - clear()) / 2,
      top: a.top - b.top + (a.height - b.height) / 2
    })
    const position = el.getBoundingClientRect()
    options.onGuide?.({ x: position.left + position.width / 2, y: position.top + position.height / 2 })
    // A delayed reply must not redirect the next Space or Enter. The document
    // sees only the shadow host when a card or one of its buttons has focus.
    const editing = document.activeElement
    if (
      !(fromReply && shadow.activeElement?.closest('article[data-card-id]')) &&
      !(fromReply && editing?.closest('[data-result], [role="log"]')) &&
      !(editing instanceof HTMLInputElement) &&
      !(
        editing instanceof HTMLTextAreaElement &&
        (editing.value || !editing.hasAttribute('data-aibo-composer'))
      ) &&
      !(editing instanceof HTMLElement && editing.isContentEditable) &&
      !editing?.closest('dialog[open], [role="dialog"]')
    )
      el.focus({ preventScroll: true })
    el.toggleAttribute('data-spotlight', true)
    timer = window.setTimeout(() => el.removeAttribute('data-spotlight'), spotlightDuration)
  }
  return {
    host: wrapper,
    enter(id) {
      const left = entered !== id && entered
      entered = id
      if (disposed) return
      paint()
      // The keyboard goes back to the card that someone leaves without going anywhere else.
      if (left && document.activeElement?.closest('[slot]')?.parentElement === wrapper)
        find(left)?.focus({ preventScroll: true })
    },
    async show(id) {
      await editor.updateComplete
      const el = find(id)
      if (!el || disposed || !viewport.clientHeight) return
      const edge = 20
      const now = el.getBoundingClientRect()
      const fits = Math.min(
        (clear() - 2 * edge) / now.width,
        (viewport.clientHeight - edge - low) / now.height
      )
      if (fits < 1) zoomTo(Math.floor(scale * fits * 100) / 100)
      const a = el.getBoundingClientRect(),
        b = viewport.getBoundingClientRect()
      const past = (from: number, to: number, first: number, last: number) =>
        from < first ? from - first : Math.max(0, Math.min(to - last, from - first))
      const left = past(a.left, a.right, b.left + edge, b.left + clear() - edge)
      const top = past(a.top, a.bottom, b.top + edge, b.bottom - low)
      const goal = [
        Math.max(0, Math.min(viewport.scrollLeft + left, viewport.scrollWidth - viewport.clientWidth)),
        Math.max(0, Math.min(viewport.scrollTop + top, viewport.scrollHeight - viewport.clientHeight))
      ]
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
      viewport.scrollTo({ left: goal[0], top: goal[1], behavior: calm ? 'auto' : 'smooth' })
      // The end of an earlier movement can still be on its way, so its event tells nothing.
      const latest = performance.now() + 900
      for (let there = 0; there < 3 && performance.now() < latest && !disposed;) {
        await new Promise(requestAnimationFrame)
        const near = (now: number, to: number) => Math.abs(now - to) < 2
        there = near(viewport.scrollLeft, goal[0]) && near(viewport.scrollTop, goal[1]) ? there + 1 : 0
      }
    },
    region() {
      if (page || disposed || !viewport.clientHeight) return
      const box = viewport.getBoundingClientRect()
      return {
        ...at({ x: box.left, y: box.top }),
        width: clear() / scale,
        height: Math.max(viewport.clientHeight - low, 0) / scale
      }
    },
    at,
    setCards,
    receive(input) {
      if (disposed || input.projectId !== projectId) return
      const event = AiboToCanvasEvent.safeParse(input).data
      if (!event) return
      if (event.type === 'aibo:insert_card') {
        const list = cards()
        const card = inserted(event, list)
        const i = list.findIndex((m) => m.id === card.id)
        if (i < 0) list.push(card)
        else list[i] = card
        setCards(list)
      } else if (event.blockId) {
        const id = event.blockId
        void editor.updateComplete.then(() => spotlight(id, !!event.requestId))
      }
    },
    highlightAnchor(id) {
      if (!disposed) {
        tabAnchor = id
        paint()
      }
    },
    reveal(id) {
      void editor.updateComplete.then(() => {
        const el = find(id)
        if (!el || disposed || !viewport.clientHeight) return
        const a = el.getBoundingClientRect()
        const b = viewport.getBoundingClientRect()
        // Keep the newest lines of a growing card above the floating controls.
        const below = a.bottom - (b.bottom - 88)
        const above = a.top - (b.top + 24)
        const top = above < 0 ? above : below > 0 ? Math.min(below, above) : 0
        const behind = a.right - (b.left + clear() - 12)
        const left =
          a.left < b.left || behind > 0 ? Math.min(Math.max(behind, 0), a.left - b.left - 24) : 0
        if (top || left)
          viewport.scrollBy({
            top,
            left,
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
          })
      })
    },
    frame(source) {
      for (const el of editor.querySelectorAll('iframe'))
        if (el.contentWindow === source) return el.closest<HTMLElement>('article')?.dataset.cardId
    },
    refresh(id) {
      const el = find(id)?.querySelector('iframe')
      if (el) el.src = el.src
    },
    pinch(source, { by, x, y }) {
      const el = [...editor.querySelectorAll('iframe')].find((f) => f.contentWindow === source)
      if (!el) return
      const a = el.getBoundingClientRect(),
        b = viewport.getBoundingClientRect()
      zoomTo(
        scale * Math.exp(-Math.max(-60, Math.min(60, by)) / 400),
        a.left - b.left + x * scale,
        a.top - b.top + y * scale
      )
    },
    zoom(action) {
      if (action === 'in') zoomTo(scale * 1.2)
      else if (action === 'out') zoomTo(scale / 1.2)
      else if (action === 'reset') zoomTo(1)
      else {
        const width = extent || 1
        const height = parseFloat(editor.style.height) || 1
        zoomTo(Math.min(1, clear() / width, viewport.clientHeight / height))
        viewport.scrollTo(0, 0)
      }
    },
    destroy() {
      if (disposed) return
      disposed = true
      clearTimeout(timer)
      gestures.dispose()
      wrapper.remove()
      store.dispose()
      if (writer !== store) writer.dispose()
      doc.dispose()
    }
  }
}

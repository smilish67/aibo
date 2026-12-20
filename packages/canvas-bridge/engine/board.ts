import { AiboToCanvasEvent, spotlightDuration, type BoardCard } from '@aibo/protocol'
import { BlockStdScope, GfxController } from '#blocksuite'
import type { mountBoard } from '../src/index.ts'
import { inserted, projectCards } from '../src/cards.ts'
import { interactions } from './interactions.ts'
import { boardDocument } from './document.ts'
import { children, extensions, reconcile } from './models.ts'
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
  viewport.ariaLabel = '프로젝트 보드'
  viewport.toggleAttribute('data-readonly', readOnly)
  viewport.toggleAttribute('data-open', !!options.onOpen)
  viewport.toggleAttribute('data-close', !!options.onCloseTabs)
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
    editor.style.width = blocks.reduce((v, m) => Math.max(v, m.x + m.w + 48 - left), 0) + 'px'
    editor.style.height = blocks.reduce((v, m) => Math.max(v, m.y + m.h + 72 - top), 0) + 'px'
  }
  layout()
  const gestures = interactions(std, options, viewport, band, ask, paint, layout)
  function paint() {
    for (const el of editor.querySelectorAll<HTMLElement>('article')) {
      el.toggleAttribute('data-highlight', !!tabAnchor && el.dataset.anchor === tabAnchor)
      el.toggleAttribute(
        'data-selected',
        gfx.selection.has(el.closest<HTMLElement>('aibo-card')!.dataset.blockId!)
      )
    }
    const count = gfx.selection.selectedIds.length
    ask.hidden = readOnly || !count
    ask.textContent = '✦ 아이보에게 묻기  ·  ' + count
  }
  function setCards(next: BoardCard[]) {
    if (disposed) return
    gestures.cancel()
    const list = projectCards(projectId, next)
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
  function spotlight(id: string) {
    const el = find(id)
    if (!el || disposed) return
    clearTimeout(timer)
    editor.querySelector('[data-spotlight]')?.removeAttribute('data-spotlight')
    const a = el.getBoundingClientRect(),
      b = viewport.getBoundingClientRect()
    viewport.scrollBy({
      left: a.left - b.left + (a.width - b.width) / 2,
      top: a.top - b.top + (a.height - b.height) / 2
    })
    const position = el.getBoundingClientRect()
    options.onGuide?.({ x: position.left + position.width / 2, y: position.top + position.height / 2 })
    // BlockSuite finishes layout asynchronously. The user may already be
    // writing their next message when the requested card becomes visible.
    const editing = document.activeElement
    if (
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
        void editor.updateComplete.then(() => spotlight(id))
      }
    },
    highlightAnchor(id) {
      if (!disposed) {
        tabAnchor = id
        paint()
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

// Adapted from AFFiNE / BlockSuite, toeverything contributors (MIT).
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/widgets/drag-handle/src/drag-handle.ts#L62-L92
// 2026-12-18: 0.22.4 lacks the add widget. Reuse the native handle's position
// and current anchor, and keep its drag and block-selection handlers intact.
import { BlockSelection, type BlockStdScope } from '@blocksuite/std'
import type { BlockModel } from '@blocksuite/store'
import type { AffineDragHandleWidget } from '@blocksuite/affine/widgets/drag-handle'
import { focusTextModel } from '@blocksuite/affine/rich-text'
import { tr } from '@aibo/words'

export async function addBlockButton(std: BlockStdScope) {
  const widget = std.host.querySelector<AffineDragHandleWidget>('affine-drag-handle-widget')
  if (!widget || std.store.readonly) return
  await widget.updateComplete
  if (!widget.isConnected) return
  const button = document.createElement('button')
  button.type = 'button'
  button.title = tr('Add a paragraph below')
  button.ariaLabel = button.title
  button.textContent = '+'
  button.style.cssText =
    'position:absolute;top:50%;transform:translateY(-50%);right:100%;width:22px;height:22px;font:20px/1 system-ui;border:0;border-radius:4px;padding:0;background:transparent;color:var(--affine-text-secondary-color);cursor:pointer'
  button.onmouseenter = () => {
    button.style.background = 'var(--affine-hover-color)'
  }
  button.onmouseleave = () => {
    button.style.background = 'transparent'
  }
  button.onpointerdown = (event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  function addAfter(model?: BlockModel) {
    const store = std.store
    if (!model || store.readonly) return
    const parent = store.getParent(model)
    if (!parent) return
    const index = parent.children.indexOf(model)
    if (index < 0) return
    store.captureSync()
    const id = store.addBlock('affine:paragraph', {}, parent, index + 1)
    widget?.hide()
    focusTextModel(std, id)
  }
  button.onclick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    addAfter(widget.anchorBlockComponent.peek()?.model)
  }
  widget.dragHandleContainer.append(button)
  // Chromium can otherwise sync an incidental text range over the block selection.
  widget.dragHandleContainer.addEventListener('click', () => window.getSelection()?.removeAllRanges())
  // https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/blocks/note/src/note-keymap.ts#L469-L547
  // The external toolbar leaves focus on editor-host, outside the note keymap.
  std.host.addEventListener(
    'keydown',
    (event) => {
      if (
        event.target !== std.host ||
        event.isComposing ||
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return
      const last = std.selection.filter(BlockSelection).at(-1)
      if (!last) return
      if (event.key === 'Escape') std.selection.clear(['block'])
      else if (event.key === 'Enter') addAfter(std.store.getModelById(last.blockId) ?? undefined)
      else return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true
  )
}

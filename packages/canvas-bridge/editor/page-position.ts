import { GfxController } from '@blocksuite/std/gfx'
import { EditPropsStore } from '@blocksuite/affine/shared/services'
import { BlockSelection, TextSelection, type BlockStdScope } from '@blocksuite/std'
import type { Store } from '@blocksuite/store'
import * as Y from 'yjs'

// BlockSuite 0.22.4 (toeverything contributors, MIT). The range manager
// converts between native ranges and text points.
// https://unpkg.com/@blocksuite/affine-block-root@0.22.4/src/edgeless/edgeless-root-block.ts
// https://unpkg.com/@blocksuite/std@0.22.4/src/inline/range/range-manager.ts
// Aibo, 2026-12-18. Keep the points relative to the shared text during suspension,
// without keeping detached nodes or serializing cursor state into the document.
type Point = TextSelection['from']
type SavedPoint = { blockId: string; start: Y.RelativePosition; end: Y.RelativePosition }
function bookmark(store: Store, point: Point): SavedPoint | undefined {
  const { blockId, index, length } = point
  const text = store.getModelById(blockId)?.text?.yText
  if (!text?.doc || index + length > text.length) return
  const start = Y.createRelativePositionFromTypeIndex(text, index)
  return {
    blockId,
    start,
    end: length ? Y.createRelativePositionFromTypeIndex(text, index + length, -1) : start
  }
}

function resolve(store: Store, saved: SavedPoint): Point | undefined {
  const text = store.getModelById(saved.blockId)?.text?.yText
  if (!text?.doc) return
  const start = Y.createAbsolutePositionFromRelativePosition(saved.start, text.doc)
  const end = Y.createAbsolutePositionFromRelativePosition(saved.end, text.doc)
  if (start?.type !== text || end?.type !== text) return
  return { blockId: saved.blockId, index: start.index, length: Math.max(0, end.index - start.index) }
}

function anotherEditorHasFocus(root: HTMLElement) {
  const focused = document.activeElement
  if (!focused || root.contains(focused)) return false
  return !!focused.closest(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="dialog"],dialog,editor-host,.aibo-document'
  )
}

export type PageBookmark = {
  top?: number
  saved?: { from: SavedPoint; to?: SavedPoint; reverse: boolean }
}
type Child = { blockId: string; target: string; position?: PageBookmark }

export function viewPosition(viewport: HTMLElement, canvas = false, position: PageBookmark = {}) {
  // The parent outlives its child editors. Retain only the active card's Yjs
  // points and scroll offset, never the detached host or the child store.
  let child: Child | undefined
  let pendingChild: Child | undefined
  function enterCard(next: Child) {
    position.saved = undefined
    pendingChild = undefined
    child = next
  }
  function isPendingChild(blockId: string, target: string) {
    return pendingChild?.blockId === blockId && pendingChild.target === target
  }
  function resumeChild(blockId: string, target: string): PageBookmark {
    if (!isPendingChild(blockId, target)) return {}
    const saved = pendingChild?.position
    pendingChild = undefined
    return saved ?? {}
  }
  let autoFit: boolean | undefined
  let cancelPending: (() => void) | undefined
  function cancelRestore() {
    pendingChild = undefined
    cancelPending?.()
  }
  function bind(std: BlockStdScope) {
    const { host, store, selection } = std
    const session = new AbortController()
    const { signal } = session
    const gfx = canvas ? std.get(GfxController) : undefined
    // Follow automatic framing as panes resize until the user takes control.
    // Never reset a manually zoomed, panned, or presenting canvas.
    if (gfx) {
      autoFit ??= !std.get(EditPropsStore).getStorage('viewport')
      const manual = () => {
        autoFit = false
      }
      for (const type of ['wheel', 'pointerdown', 'keydown'])
        viewport.addEventListener(type, manual, { signal, capture: true, once: true })
      const resize = gfx.viewport.sizeUpdated.subscribe(() => {
        if (autoFit && !gfx.viewport.locked && !document.fullscreenElement && viewport.clientWidth)
          gfx.fitToScreen()
      })
      signal.addEventListener('abort', () => resize.unsubscribe(), { once: true })
    }
    const visible = () => !signal.aborted && host.isConnected && !viewport.closest('[hidden]')
    // Removing the old host can enqueue a scroll-to-zero event that fires
    // in the next view. Ignore it until the first frame has restored position.
    let restoring = !!(position.top || position.saved)
    pendingChild = child?.position ? child : undefined
    // Card input stops bubbling at the card. Returning to the outer host
    // explicitly gives its selection ownership again.
    host.addEventListener(
      'focusin',
      () => {
        child = pendingChild = undefined
      },
      { signal }
    )
    const rememberScroll = () => {
      if (!restoring && visible() && viewport.clientHeight) position.top = viewport.scrollTop
    }
    const remember = (text?: TextSelection) => {
      if (child || !text || store.readonly) return
      const from = bookmark(store, text.from)
      const to = text.to ? bookmark(store, text.to) : undefined
      position.saved = from && (!text.to || to) ? { from, to, reverse: text.reverse } : undefined
    }
    const changes = selection.slots.changed.subscribe(() => {
      if (!visible() || restoring) return
      if (selection.find(BlockSelection) || (gfx && !gfx.selection.editing)) position.saved = undefined
      else remember(selection.find(TextSelection))
    })
    const capture = () => {
      rememberScroll()
      if (gfx && !gfx.selection.editing) return
      const native = document.getSelection()
      const belongs = (node: Node | null) =>
        (node instanceof Element ? node : node?.parentElement)?.closest('editor-host') === host
      if (!native?.rangeCount || !belongs(native.anchorNode) || !belongs(native.focusNode)) return
      const range = native.getRangeAt(0)
      const reverse =
        !range.collapsed &&
        range.startContainer === native.focusNode &&
        range.startOffset === native.focusOffset
      remember(host.range?.rangeToTextSelection(range, reverse) ?? undefined)
    }
    // A button in the shell can take focus before it hides the parent. Once
    // display:none takes effect scrollTop reads as zero, even in an observer.
    viewport.addEventListener('scroll', rememberScroll, { signal, passive: true })
    host.addEventListener('focusout', capture, { signal, capture: true })
    // A linked page can be waiting for the host long after our first frame.
    // Never take focus back if the user has already moved on.
    if (restoring || pendingChild) {
      for (const type of ['pointerdown', 'keydown', 'wheel', 'beforeinput'])
        document.addEventListener(type, cancelRestore, { signal, capture: true, once: true })
    }
    if (restoring) {
      const stop = () => {
        restoring = false
        cancelAnimationFrame(restoreFrame)
        cancelPending = undefined
      }
      cancelPending = stop
      const restore = () => {
        cancelPending = undefined
        restoring = false
        if (!visible()) return
        const { top = 0, saved } = position
        viewport.scrollTop = top
        if (!saved || store.readonly || anotherEditorHasFocus(viewport)) return
        const from = resolve(store, saved.from)
        const to = saved.to ? resolve(store, saved.to) : null
        if (!from || to === undefined) return
        const text = selection.create(TextSelection, { from, to, reverse: saved.reverse })
        const range = host.range?.textSelectionToRange(text)
        const native = document.getSelection()
        if (!range || !native) return
        const { startContainer, startOffset, endContainer, endOffset } = range
        let editing = host.querySelector<HTMLElement>('affine-page-root')
        if (gfx) {
          const note = std.view
            .getBlock(from.blockId)
            ?.closest<HTMLElement & { blockId: string }>('affine-edgeless-note')
          if (!note || !note.isConnected || !note.contains(endContainer)) return
          editing = note.querySelector<HTMLElement>('.edgeless-note-page-content')
          if (!editing) return
          gfx.selection.set({ elements: [note.blockId], editing: true })
        }
        // Set the model selection first, while its DOM binding is inactive.
        // RangeManager.set() uses addRange(), which loses backwards selection.
        if (!editing) return
        std.event.active = false
        try {
          selection.setGroup('note', [text])
          editing.focus({ preventScroll: true })
          if (text.reverse) native.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset)
          else native.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset)
          viewport.scrollTop = top
        } finally {
          std.event.active = visible()
        }
      }
      const restoreFrame = requestAnimationFrame(restore)
    }
    return () => {
      if (!restoring && visible()) capture()
      cancelRestore()
      session.abort()
      changes.unsubscribe()
    }
  }
  return { bind, cancelRestore, enterCard, isPendingChild, resumeChild }
}

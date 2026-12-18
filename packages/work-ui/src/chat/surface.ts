import { useLayoutEffect, type RefObject } from 'react'

// A modal dialog is promoted to the top layer. Container overflow and CSS
// containment no longer clip it. Intersect the work area with the visible
// viewport, including a keyboard, zoom and movement of the host split panes.
export function useDialogBounds(container: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = container.current!
    const viewport = window.visualViewport
    const resize = new ResizeObserver(place)
    const dialogs = new Set<HTMLDialogElement>()
    function place() {
      if (!dialogs.size) return
      const bounds = root.getBoundingClientRect()
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const left = Math.max(bounds.left, x) + 8
      const top = Math.max(bounds.top, y) + 8
      const right = Math.min(bounds.right, x + (viewport?.width ?? innerWidth)) - 8
      const bottom = Math.min(bounds.bottom, y + (viewport?.height ?? innerHeight)) - 8
      for (const dialog of dialogs) {
        dialog.style.maxWidth = Math.max(0, right - left) + 'px'
        dialog.style.maxHeight = Math.max(0, bottom - top) + 'px'
        const area = dialog.getBoundingClientRect()
        const anchorX = Number(dialog.dataset.x ?? (left + right - area.width) / 2)
        const anchorY = Number(dialog.dataset.y ?? (top + bottom - area.height) / 2)
        dialog.style.left = Math.max(left, Math.min(anchorX, right - area.width)) + 'px'
        dialog.style.top = Math.max(top, Math.min(anchorY, bottom - area.height)) + 'px'
      }
    }
    function sync() {
      for (const dialog of dialogs) {
        if (dialog.open && root.contains(dialog)) continue
        resize.unobserve(dialog)
        dialogs.delete(dialog)
      }
      for (const dialog of root.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
        if (dialogs.has(dialog)) continue
        dialogs.add(dialog)
        resize.observe(dialog)
      }
      place()
    }
    const observer = new MutationObserver((mutations) => {
      // Most feed updates do not touch the top layer.
      if (dialogs.size || mutations.some((m) => m.attributeName === 'open')) sync()
    })
    observer.observe(root, { subtree: true, attributeFilter: ['open'], childList: true })
    // A host can switch rails or update its split width in a React commit
    // after the viewport resize. Follow that move before the next frame,
    // even when the work surface moves without changing size.
    const host = new MutationObserver(place)
    for (let el = root.parentElement; el; el = el.parentElement)
      host.observe(el, { attributeFilter: ['class', 'style'] })
    resize.observe(root)
    sync()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      resize.disconnect()
      observer.disconnect()
      host.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [container])
}

// Suggestions stay in the composer for keyboard navigation. Limit the list
// to the space above that exact editor, including an open thread sheet.
export function useSuggestionBounds(input: RefObject<HTMLTextAreaElement | null>, open: boolean) {
  useLayoutEffect(() => {
    if (!open) return
    const composer = input.current?.closest('.aw-composer')
    const pane = composer?.closest('.bz-pane')
    const list = composer?.querySelector<HTMLElement>('.aw-suggest')
    if (!composer || !pane || !list) return
    const viewport = window.visualViewport
    const place = () => {
      const top = Math.max(viewport?.offsetTop ?? 0, pane.getBoundingClientRect().top)
      const space = Math.max(0, composer.getBoundingClientRect().top - top - 10)
      list.style.maxHeight = 'min(30dvh,' + space + 'px)'
    }
    const observer = new ResizeObserver(place)
    observer.observe(composer)
    observer.observe(pane)
    place()
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      observer.disconnect()
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [input, open])
}

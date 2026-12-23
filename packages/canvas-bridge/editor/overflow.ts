import { tr } from '@aibo/words'
// Keep the native buttons, their enabled state, and their callbacks intact.
// Adapt to the allocated pane, which can be far smaller than the window.
let toolbarId = 0
export function arrangeTools(bar: HTMLElement, host: HTMLElement) {
  const parts = Array.from(bar.children) as HTMLElement[]
  const popup = document.createElement('div')
  popup.className = 'aibo-more-tools'
  popup.id = 'aibo-tools-' + ++toolbarId
  popup.role = 'group'
  popup.ariaLabel = tr('More tools')
  popup.hidden = true
  const more = document.createElement('button')
  more.type = 'button'
  more.className = 'aibo-more'
  more.title = tr('More editing tools')
  more.ariaLabel = more.title
  more.setAttribute('aria-controls', popup.id)
  more.ariaExpanded = 'false'
  more.textContent = '•••'
  more.hidden = true
  bar.append(more, popup)
  const group = (el: HTMLElement) => (el.closest('.aibo-more-tools') ? popup : bar)
  const choices = (parent: HTMLElement) =>
    Array.from(parent.querySelectorAll<HTMLButtonElement>(':scope > button:enabled:not([hidden])'))
  const close = (returnFocus = false) => {
    popup.hidden = true
    more.ariaExpanded = 'false'
    if (returnFocus) more.focus({ preventScroll: true })
  }
  const open = (focus = false) => {
    popup.hidden = false
    more.ariaExpanded = 'true'
    if (focus) choices(popup)[0]?.focus()
  }
  more.onmousedown = (event) => event.preventDefault()
  more.onclick = (event) => (popup.hidden ? open(event.detail === 0) : close(true))
  popup.onclick = (event) => {
    if ((event.target as Element).closest('button')) close(popup.contains(document.activeElement))
  }
  const lifetime = new AbortController()
  const { signal } = lifetime
  const outside = (event: Event) => {
    if (!popup.hidden && !popup.contains(event.target as Node) && !more.contains(event.target as Node))
      close()
  }
  document.addEventListener('pointerdown', outside, { capture: true, signal })
  document.addEventListener('focusin', outside, { capture: true, signal })
  document.addEventListener(
    'keydown',
    (event) => {
      if (!popup.hidden && event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        close(true)
      }
    },
    { capture: true, signal }
  )
  host.addEventListener(
    'keydown',
    (e) => {
      if ((e.target as Element).closest('.aibo-document') !== bar.closest('.aibo-document')) return
      if (e.altKey && e.key === 'F10' && !e.isComposing) {
        e.stopPropagation()
        e.preventDefault()
        choices(bar)[0]?.focus({ preventScroll: true })
      }
    },
    { capture: true, signal }
  )
  bar.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
      // BlockSuite listens on document. During rapid Alt+F10 navigation its
      // active flag can lag behind focus. Keep Enter/Space and Tab native to
      // the button so they cannot insert a paragraph or indent a selection.
      if (e.key !== 'Escape') e.stopPropagation()
      const target = e.target as HTMLButtonElement
      if (target === more && e.key === 'ArrowDown') {
        e.preventDefault()
        open(true)
        return
      }
      const parent = group(target)
      const list = choices(parent)
      const index = list.indexOf(target)
      if (index < 0) return
      const step = parent === popup ? 2 : 1
      const next = (
        {
          ArrowRight: index + 1,
          ArrowLeft: index - 1,
          ArrowDown: index + step,
          ArrowUp: index - step,
          Home: 0,
          End: list.length - 1
        } as Record<string, number>
      )[e.key]
      if (next === undefined) return
      e.preventDefault()
      list[(next + list.length) % list.length]?.focus()
    },
    { signal }
  )
  // Leave the most frequently used actions in place on compact panes.
  const priority = [
    tr('Undo'),
    tr('Redo'),
    tr('Bold'),
    tr('Attached file'),
    tr('Bring in'),
    tr('Picture'),
    tr('Contents'),
    tr('Italic'),
    tr('Link'),
    tr('Text'),
    tr('Heading 1'),
    tr('Frame'),
    tr('Present'),
    tr('Table')
  ]
  const buttons = parts.filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement)
  const score = (button: HTMLButtonElement) => {
    const rank = priority.indexOf(button.ariaLabel ?? '')
    return rank < 0 ? priority.length : rank
  }
  const candidates = buttons.sort((a, b) => score(b) - score(a))
  let width = 0
  function layout() {
    if (!bar.clientWidth || width === bar.clientWidth) return
    width = bar.clientWidth
    const previous = bar.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null
    close()
    more.hidden = true
    for (const part of parts) bar.insertBefore(part, more)
    bar.classList.remove('condensed')
    if (bar.scrollWidth > width) bar.classList.add('condensed')
    if (bar.scrollWidth > width) {
      more.hidden = false
      for (const candidate of candidates) {
        if (bar.scrollWidth <= width) break
        popup.append(candidate)
      }
      // Use the same reading order in both layouts.
      for (const part of parts) if (popup.contains(part)) popup.append(part)
    }
    if (previous && previous !== document.activeElement) {
      const target = popup.contains(previous)
        ? more
        : previous === more && more.hidden
          ? choices(bar).at(-1)
          : previous
      target?.focus({ preventScroll: true })
    }
  }
  layout()
  const sizes = new ResizeObserver(layout)
  sizes.observe(bar)
  return () => {
    lifetime.abort()
    sizes.disconnect()
    bar.classList.remove('condensed')
  }
}

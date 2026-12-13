import {
  hasVisibleOverlay,
  hasVisibleOverlayOver,
  isModalBackdropShown
} from '@/lib/overlay-interaction/visible-overlay'
import { companionPath } from './companion-travel-path'

const noop = () => {}
let active: (() => void) | undefined

function blocked(host: HTMLElement, marker: HTMLElement, destination: DOMRect) {
  return (
    document.hidden ||
    document.fullscreenElement ||
    document.body.matches('[data-modal-overlay-open], [data-onboarding-overlay-open]') ||
    isModalBackdropShown() ||
    hasVisibleOverlay({ ignoreDismissed: true }) ||
    hasVisibleOverlayOver(destination, marker) ||
    Array.from(document.querySelectorAll('dialog[open], [aria-modal="true"], [popover]')).some(
      (layer) => layer !== host && layer.checkVisibility()
    )
  )
}

function readyFace(host: HTMLElement) {
  const media = host.querySelector<HTMLImageElement | HTMLCanvasElement>('img, canvas')
  // VrmStage attaches its canvas before the first successful render removes the spinner.
  if (
    !media ||
    host.querySelector('.animate-spin, [role="alert"]') ||
    !media.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true
    })
  ) {
    return
  }
  if (media instanceof HTMLImageElement) {
    return media.complete && media.naturalWidth && media.naturalHeight ? media : undefined
  }
  return media.width && media.height ? media : undefined
}

function moved(rect: DOMRectReadOnly, from: DOMRectReadOnly) {
  return (
    Math.abs(rect.left - from.left) > 0.5 ||
    Math.abs(rect.top - from.top) > 0.5 ||
    Math.abs(rect.width - from.width) > 0.5 ||
    Math.abs(rect.height - from.height) > 0.5
  )
}

// A sibling can move an anchor without resizing it. Observe its old bounds, not every frame.
function watchAnchor(node: HTMLElement, rect: DOMRect, stop: () => void, signal: AbortSignal) {
  const rootMargin = [
    rect.top,
    window.innerWidth - rect.right,
    window.innerHeight - rect.bottom,
    rect.left
  ]
    .map((space) => `${-Math.floor(space)}px`)
    .join(' ')
  const position = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting || moved(entry.boundingClientRect, rect)) {
        stop()
      }
    },
    { rootMargin, threshold: 1 }
  )
  signal.addEventListener('abort', () => position.disconnect())
  position.observe(node)
}

function watch(
  host: HTMLElement,
  slot: HTMLElement,
  marker: HTMLElement,
  media: HTMLElement,
  path: NonNullable<ReturnType<typeof companionPath>>,
  motion: MediaQueryList,
  stop: () => void,
  signal: AbortSignal
) {
  const { tab, pane, scroller, destination } = path
  const home = slot.getBoundingClientRect()
  const anchors = new Map<Element, DOMRect>([
    [slot, home],
    [marker, tab]
  ])
  for (const anchor of [pane, scroller]) {
    if (anchor) {
      anchors.set(anchor, anchor.getBoundingClientRect())
    }
  }
  const check = () => {
    for (const [anchor, rect] of anchors) {
      if (moved(anchor.getBoundingClientRect(), rect)) {
        stop()
        return
      }
    }
  }
  watchAnchor(slot, home, stop, signal)
  watchAnchor(marker, tab, stop, signal)
  const resize = new ResizeObserver(check)
  signal.addEventListener('abort', () => resize.disconnect())
  for (const anchor of anchors.keys()) {
    resize.observe(anchor)
  }

  const changes = new MutationObserver((records) => {
    if (
      records.some(
        (record) =>
          record.type === 'attributes' ||
          Array.from(record.removedNodes).some(
            (node) => node.contains(media) || node.contains(marker)
          )
      ) ||
      (records.some((record) => record.target === document.body) &&
        blocked(host, marker, destination))
    ) {
      stop()
    } else {
      check()
    }
  })
  signal.addEventListener('abort', () => changes.disconnect())
  // Observe only the two ancestor chains. Chat output must not drive layout reads.
  for (const anchor of [marker, media]) {
    for (let node: HTMLElement | null = anchor; node; node = node.parentElement) {
      changes.observe(node, {
        childList: true,
        attributes: true,
        attributeFilter: [
          'inert',
          'hidden',
          'aria-hidden',
          'data-active',
          'src',
          'srcset',
          'data-modal-overlay-open',
          'data-onboarding-overlay-open'
        ]
      })
    }
  }
  window.addEventListener(
    'scroll',
    ({ target }) => {
      if (
        target === document ||
        target === window ||
        (target instanceof Element && (target.contains(slot) || target.contains(marker)))
      ) {
        stop()
      }
    },
    { capture: true, passive: true, signal }
  )
  window.addEventListener('resize', stop, { signal })
  window.addEventListener('pagehide', stop, { signal })
  window.addEventListener('blur', stop, { signal })
  document.addEventListener('visibilitychange', stop, { signal })
  document.addEventListener('fullscreenchange', stop, { signal })
  document.addEventListener('beforetoggle', stop, { signal, capture: true })
  media.addEventListener('error', stop, { signal })
  media.addEventListener('webglcontextlost', stop, { signal })
  motion.addEventListener('change', stop, { signal })
}

export function guideCompanion(
  host: HTMLElement,
  marker: HTMLElement,
  durationMs: number
): () => void {
  active?.()
  try {
    const slot = host.parentElement
    const pill = marker.parentElement
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (
      !Number.isFinite(durationMs) ||
      durationMs <= 0 ||
      motion.matches ||
      window.innerWidth < 480 ||
      window.innerHeight < 320 ||
      !slot ||
      !pill ||
      !host.isConnected ||
      !marker.isConnected ||
      host.ownerDocument !== document ||
      marker.ownerDocument !== document ||
      !host.showPopover ||
      !host.hidePopover ||
      !host.animate ||
      host.hasAttribute('popover') ||
      host.hasAttribute('data-aibo-guiding') ||
      host.contains(document.activeElement) ||
      host.matches('[autofocus]') ||
      host.querySelector('[autofocus]') ||
      host.closest('[inert], [aria-hidden="true"]') ||
      pill.closest('[inert], [aria-hidden="true"]') ||
      !pill.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
      !marker.checkVisibility({ visibilityProperty: true }) ||
      document.hidden
    ) {
      return noop
    }
    const media = readyFace(host)
    if (!media) {
      return noop
    }
    const path = companionPath(host, marker, media)
    if (!path || blocked(host, marker, path.destination)) {
      return noop
    }

    const original = host.getAttribute('style')
    const controller = new AbortController()
    const { signal } = controller
    let animation: Animation | undefined
    let timer: number | undefined
    function stop() {
      if (signal.aborted) {
        return
      }
      active = undefined
      controller.abort()
      window.clearTimeout(timer)
      animation?.cancel()
      try {
        host.hidePopover()
      } catch {
        // Detaching the host or cancelling beforetoggle can already have closed it.
      }
      host.removeAttribute('popover')
      host.removeAttribute('inert')
      host.removeAttribute('data-aibo-guiding')
      if (original === null) {
        host.removeAttribute('style')
      } else {
        host.setAttribute('style', original)
      }
    }
    active = stop
    // The fixed-height slot stays in flow. Keep the live canvas and its CSS size in place.
    const { home, keyframes } = path
    Object.assign(host.style, {
      position: 'fixed',
      display: 'block',
      inset: 'auto',
      left: `${home.left}px`,
      top: `${home.top}px`,
      width: `${home.width}px`,
      height: `${home.height}px`,
      margin: '0',
      padding: '0',
      border: 'none',
      background: 'transparent',
      pointerEvents: 'none',
      overflow: 'hidden',
      transition: 'none',
      transformOrigin: 'center'
    })
    host.setAttribute('inert', '')
    host.setAttribute('popover', 'manual')
    host.showPopover()
    if (signal.aborted || !host.matches(':popover-open')) {
      stop()
      return noop
    }
    const duration = Math.min(durationMs, 1100)
    animation = host.animate(keyframes, { duration })
    void animation.finished.then(stop, stop)
    host.dataset.aiboGuiding = 'true'
    timer = window.setTimeout(stop, duration)
    watch(host, slot, marker, media, path, motion, stop, signal)
    return stop
  } catch {
    active?.()
    return noop
  }
}

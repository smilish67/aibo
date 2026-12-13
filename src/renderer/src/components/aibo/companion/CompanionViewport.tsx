import { useLayoutEffect, useRef } from 'react'
import type { CompanionBridge, Viewport } from '../../../../../shared/aibo/companion'
import { useTranslate } from '@/i18n/use-translate'

function visibleBounds(element: HTMLDivElement | null): Viewport | null {
  if (!element || document.hidden || element.closest('[inert],[aria-hidden="true"]')) {
    return null
  }
  const { x, y, width, height } = element.getBoundingClientRect()
  if (width < 1 || height < 1) {
    return null
  }
  if (
    document.querySelector(
      '[data-state="open"][role="dialog"],[data-state="open"][role="alertdialog"],[data-state="open"][role="menu"],[data-state="open"][role="listbox"]'
    )
  ) {
    return null
  }
  // Native child views sit above the renderer, including any menus or dialogs covering the well.
  for (const [left, top] of [
    [x + 1, y + 1],
    [x + width - 1, y + 1],
    [x + 1, y + height - 1],
    [x + width - 1, y + height - 1],
    [x + width / 2, y + height / 2]
  ]) {
    if (!element.contains(document.elementFromPoint(left, top))) {
      return null
    }
  }
  return { x, y, width, height }
}

export function CompanionViewport({
  bridge,
  attached,
  studio
}: {
  bridge: CompanionBridge
  attached: boolean
  studio?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const well = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = well.current
    let frame = 0
    let previous = ''
    const dark = () => document.documentElement.classList.contains('dark')
    const measure = () => {
      frame = 0
      const bounds = visibleBounds(element)
      const theme = dark()
      const key = JSON.stringify([bounds, theme, window.devicePixelRatio])
      if (previous !== key) {
        previous = key
        bridge.fit(bounds, theme)
      }
    }
    const schedule = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(measure)
      }
    }
    const resize = new ResizeObserver(schedule)
    const changes = new MutationObserver(schedule)
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    if (element) {
      for (let node: HTMLElement | null = element; node; node = node.parentElement) {
        resize.observe(node)
        changes.observe(node, {
          childList: true,
          attributes: true,
          attributeFilter: ['inert', 'aria-hidden', 'hidden', 'style', 'class']
        })
      }
      changes.observe(document.body, {
        childList: true,
        subtree: false,
        attributes: true,
        attributeFilter: ['data-state', 'aria-hidden', 'inert']
      })
      window.addEventListener('resize', schedule)
      window.addEventListener('scroll', schedule, true)
      document.addEventListener('transitionend', schedule, true)
      document.addEventListener('visibilitychange', schedule)
    }
    measure()
    return () => {
      window.cancelAnimationFrame(frame)
      resize.disconnect()
      changes.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      document.removeEventListener('transitionend', schedule, true)
      document.removeEventListener('visibilitychange', schedule)
      bridge.fit(null, dark())
    }
  }, [attached, bridge])
  return attached ? (
    <div
      ref={well}
      role="region"
      aria-label={t('aibo.amadeus_view_ad4ca2', 'Amadeus view')}
      className={
        studio
          ? 'h-[clamp(13rem,55vh,36rem)] w-full max-w-[560px] mx-auto bg-sidebar'
          : 'h-[min(36vh,22rem)] w-full bg-sidebar'
      }
    />
  ) : null
}

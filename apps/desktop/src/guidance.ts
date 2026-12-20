import { useEffect, useRef, useState } from 'react'
import type { AssistantLink } from '@aibo/protocol'

// A result belongs to the desk where the user started it. Don't grab
// navigation from someone typing, working on another task or another device.
export function useAttention() {
  const generation = useRef(0)
  const handled = useRef(new Set<string>())
  const started = useRef(new Map<string, number>())
  useEffect(() => {
    const advance = () => {
      generation.current++
    }
    const events = ['pointerdown', 'keydown', 'input', 'wheel', 'visibilitychange'] as const
    for (const name of events) document.addEventListener(name, advance, { capture: true, passive: true })
    return () => {
      for (const name of events) document.removeEventListener(name, advance, true)
    }
  }, [])
  return {
    begin(id: string) {
      if (started.current.size >= 100) started.current.delete(started.current.keys().next().value!)
      started.current.set(id, ++generation.current)
    },
    first(id: string) {
      if (handled.current.has(id)) return false
      if (handled.current.size >= 150) handled.current.delete(handled.current.values().next().value!)
      handled.current.add(id)
      return true
    },
    follows(id: string) {
      return !document.hidden && started.current.get(id) === generation.current
    }
  }
}

export type ReportTarget = Extract<AssistantLink, { kind: 'report' }>
export function guideTo(target: Element) {
  if (!target.getClientRects().length) return
  const r = target.getBoundingClientRect()
  window.dispatchEvent(
    new CustomEvent('aibo:look', {
      detail: { x: r.left + r.width / 2, y: r.top + Math.min(64, r.height / 2) }
    })
  )
  target.setAttribute('data-aibo-guide', '')
  window.setTimeout(() => target.removeAttribute('data-aibo-guide'), 2500)
}

// An existing view may be opening asynchronously. Wait only for that
// element, without taking focus or starting a global polling timer.
export function whenVisible(
  find: () => HTMLElement | null | undefined,
  callback: (el: HTMLElement) => void,
  timeout = 3600
) {
  let ended = false
  const observer = new MutationObserver(check)
  const timer = window.setTimeout(stop, timeout)
  function stop() {
    ended = true
    observer.disconnect()
    clearTimeout(timer)
  }
  function check() {
    if (ended) return
    const item = find()
    if (!item || !item.getClientRects().length) return
    stop()
    callback(item)
  }
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden', 'aria-selected', 'aria-current', 'data-report']
  })
  check()
  return stop
}

export function useGaze() {
  const [look, set] = useState<{ x: number; y: number }>()
  useEffect(() => {
    let t: number | undefined
    function guide(event: Event) {
      const rect = document.querySelector('.d-assistant .d-portrait')?.getBoundingClientRect()
      if (!rect) return
      const point = (event as CustomEvent).detail
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return
      const axis = (distance: number, span: number) =>
        Math.min(1, Math.max(-1, distance / Math.max(60, span)))
      set({
        x: axis(point.x - rect.left - rect.width / 2, rect.width * 1.5),
        y: axis(point.y - rect.top - rect.height / 2, innerHeight / 2)
      })
      window.clearTimeout(t)
      t = window.setTimeout(() => set(undefined), 2450)
    }
    window.addEventListener('aibo:look', guide)
    return () => {
      clearTimeout(t)
      window.removeEventListener('aibo:look', guide)
    }
  }, [])
  return look
}

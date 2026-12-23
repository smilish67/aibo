import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { tr } from '@aibo/words'

const level = (el: HTMLElement) => el.scrollTop <= 0
/** Slides up in front of her. Half way she stays in view, all the way there is room to read. It
 * follows the finger like the sheets of the phone itself. */
export function Sheet({
  title,
  back,
  close,
  action,
  tall,
  onTall,
  scrollKey,
  children
}: {
  title: string
  back?: () => void
  close: () => void
  action?: ReactNode
  tall: boolean
  onTall: (tall: boolean) => void
  /** Another page starts at its top, and coming back finds the old place. */
  scrollKey: string
  children: ReactNode
}) {
  const sheet = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const latest = useRef({ tall, onTall, close })
  latest.current = { tall, onTall, close }
  const places = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const el = body.current!
    el.scrollTop = places.current.get(scrollKey) ?? 0
    const keep = () => void places.current.set(scrollKey, el.scrollTop)
    el.addEventListener('scroll', keep, { passive: true })
    return () => el.removeEventListener('scroll', keep)
  }, [scrollKey])
  useEffect(() => {
    const el = sheet.current!
    let from: { x: number; y: number; at: number; mode?: 'move' | 'leave'; head: boolean } | undefined
    let trail: { y: number; at: number }[] = []
    const set = (px: number) => el.style.setProperty('--pull', px + 'px')
    const start = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0]!
      const target = e.target as HTMLElement
      // A field one is writing in keeps its finger, for the cursor.
      const own =
        target.closest('[data-own-touch]') || (target === document.activeElement && 'value' in target)
      from =
        e.touches.length === 1 && !own
          ? { x, y, at: e.timeStamp, head: !!target.closest('.sheet-head') }
          : undefined
      trail = [{ y, at: e.timeStamp }]
    }
    const move = (e: TouchEvent) => {
      if (!from || from.mode === 'leave') return
      const { clientX, clientY } = e.touches[0]!
      const dx = clientX - from.x
      const dy = clientY - from.y
      if (!from.mode) {
        // The first movement decides. After it the browser has taken the finger for scrolling.
        const { tall } = latest.current
        const inside = (e.target as HTMLElement).closest('[data-scroll]')
        const free = from.head || (!inside && (!tall || (dy > 0 && level(body.current!))))
        from.mode = Math.abs(dy) >= Math.abs(dx) && free ? 'move' : 'leave'
        if (from.mode === 'leave') return
        el.dataset.held = ''
      }
      if (e.cancelable) e.preventDefault()
      trail = [...trail.slice(-5), { y: clientY, at: e.timeStamp }]
      set(latest.current.tall && dy < 0 ? dy / 6 : dy)
    }
    const end = (e: TouchEvent) => {
      if (from?.mode !== 'move') return
      const first = trail[0]!
      const last = trail.at(-1)!
      const speed = (last.y - first.y) / Math.max(1, e.timeStamp - first.at)
      const { tall, onTall, close } = latest.current
      const room = el.parentElement!.getBoundingClientRect()
      const top = el.getBoundingClientRect().top - room.top + speed * 180
      from = undefined
      delete el.dataset.held
      set(0)
      // To the nearest of the three: all the way, half way, out.
      const half = room.height * 0.28
      if (top > half + (room.height - half) * 0.3) close()
      else if (tall !== top < half * 0.55) onTall(!tall)
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [])
  return (
    <section ref={sheet} className="sheet" aria-label={title} data-tall={tall || undefined}>
      <header className="sheet-head">
        <button
          className="grip"
          aria-label={tall ? tr('Show smaller') : tr('Show larger')}
          onClick={() => onTall(!tall)}
        />
        <div>
          {back && (
            <button className="icon" aria-label={tr('Back')} onClick={back}>
              <ChevronLeft />
            </button>
          )}
          <h1>{title}</h1>
          {action}
        </div>
      </header>
      <div className="sheet-body" ref={body}>
        {children}
      </div>
    </section>
  )
}

/** Keeps something on screen for the moment it takes to leave. */
export function useLeaving<T>(value: T | undefined, ms: number) {
  const [kept, keep] = useState(value)
  useEffect(() => {
    if (value !== undefined) return keep(value)
    const timer = setTimeout(() => keep(undefined), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return value ?? kept
}

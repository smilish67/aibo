import { useSyncExternalStore } from 'react'

// Where Aibo stands and how large. The person's own choice on this PC.
export type Seat = { width: number; at: 'bottom' | 'top' }
export const sizes = { small: 200, medium: 250, large: 330 }
export type Size = keyof typeof sizes
const key = 'aibo-seat'
const limit = (n: number) => Math.round(Math.max(180, Math.min(440, n)))
function load(): Seat {
  try {
    const { width, at } = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      width: Number.isFinite(width) ? limit(width) : sizes.medium,
      at: at === 'top' ? 'top' : 'bottom'
    }
  } catch {
    return { width: sizes.medium, at: 'bottom' }
  }
}
let seat = load()
const watchers = new Set<() => void>()
export function sit(next: Partial<Seat>) {
  seat = { ...seat, ...next }
  seat.width = limit(seat.width)
  localStorage.setItem(key, JSON.stringify(seat))
  for (const f of watchers) f()
}
export const useSeat = () =>
  useSyncExternalStore(
    (f) => {
      watchers.add(f)
      return () => watchers.delete(f)
    },
    () => seat
  )
/** The named size nearest to a width set by dragging. */
export const sizeOf = (width: number) =>
  (Object.keys(sizes) as Size[]).reduce((a, b) =>
    Math.abs(sizes[b] - width) < Math.abs(sizes[a] - width) ? b : a
  )

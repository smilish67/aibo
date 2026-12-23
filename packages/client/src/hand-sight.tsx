// How the page or program looks that Aibo has in hand, for whoever does not have it in front of them.
import { useEffect, useRef, useState } from 'react'

export type HandNow = { title: string; tabId?: string }
type Sight = {
  ratio: number
  at?: { x: number; y: number }
  /** How much of its height there is room for. */
  room: number
}

/** Near enough to read what the hand is at, and never past the edge of the picture. */
function near({ at, room }: Sight, zoom: number) {
  const shift = (n: number, room: number) =>
    Math.min(0, Math.max(100 * room - 100 * zoom, 50 * room - (n / 10) * zoom))
  return at && zoom > 1
    ? `translate(${shift(at.x, 1)}%, ${shift(at.y, room)}%) scale(${zoom})`
    : undefined
}

/** `path` is the address of the picture. The next one is asked for `pause` after the last came, as
 * wide as it is drawn, within `least` and `most`. */
export function HandSight({
  path,
  pause,
  zoom = 1,
  least = 320,
  most = 1280
}: {
  path: string
  pause: number
  zoom?: number
  least?: number
  most?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sight, see] = useState<Sight>()
  useEffect(() => {
    const life = new AbortController()
    // It may be drawn in another window than the one this runs in.
    const view = canvas.current?.ownerDocument.defaultView ?? window
    let timer: number | undefined
    let last = ''
    async function next() {
      try {
        if (!view.document.hidden) {
          const wide = (canvas.current?.clientWidth || 300) * zoom * view.devicePixelRatio
          const width = Math.min(most, Math.max(least, Math.ceil(wide / 40) * 40))
          const query = 'width=' + width + '&last=' + last
          const url = path + (path.includes('?') ? '&' : '?') + query
          const response = await fetch(url, { signal: life.signal, cache: 'no-store' })
          if (response.status === 200) {
            const bitmap = await createImageBitmap(await response.blob())
            const el = canvas.current
            if (!el || life.signal.aborted) return
            last = response.headers.get('x-aibo-sight') ?? ''
            const ratio = bitmap.width / bitmap.height
            el.width = bitmap.width
            el.height = bitmap.height
            el.getContext('bitmaprenderer')?.transferFromImageBitmap(bitmap)
            const [x, y] = (response.headers.get('x-aibo-hand') ?? '').split(',').map(Number)
            const room = (el.parentElement?.clientHeight ?? 0) / (el.clientWidth / ratio) || 1
            see({ ratio, at: y >= 0 ? { x, y } : undefined, room: Math.min(1, room) })
          }
        }
      } catch {
        // The next one may come through.
      }
      if (!life.signal.aborted) timer = view.setTimeout(() => void next(), pause)
    }
    void next()
    return () => {
      life.abort()
      view.clearTimeout(timer)
    }
  }, [path, pause, zoom, least, most])
  return (
    <span className="hand-sight" style={{ aspectRatio: sight?.ratio ?? 1.49 }}>
      <canvas
        ref={canvas}
        data-seen={sight ? '' : undefined}
        style={{ transform: sight && near(sight, zoom) }}
        aria-hidden="true"
      />
    </span>
  )
}

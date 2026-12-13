function frames(x: number, y: number, scale: number): Keyframe[] {
  // Follow a shallow arc. The companion stays small and translucent in transit.
  const lift = Math.min(48, Math.abs(x) * 0.07, Math.abs(y) * 0.35)
  const pose = (offset: number, progress: number, size: number, opacity: number, dy = 0) => ({
    offset,
    transform: `translate(${x * progress}px, ${y * progress - lift * 4 * progress * (1 - progress) + dy}px) scale(${size})`,
    opacity
  })
  return [
    pose(0, 0, 1, 1),
    pose(0.08, 0.08, scale, 0.75),
    pose(0.17, 0.48, scale * 0.8, 0.58),
    pose(0.26, 0.88, scale * 0.9, 0.75),
    pose(0.34, 1, scale, 1),
    { ...pose(0.43, 1, scale, 1, -4), easing: 'ease-out' },
    pose(0.52, 1, scale, 1),
    pose(0.68, 1, scale, 1),
    pose(0.75, 0.88, scale * 0.9, 0.75),
    pose(0.84, 0.48, scale * 0.8, 0.58),
    pose(0.93, 0.08, scale, 0.75),
    pose(1, 0, 1, 1)
  ]
}

export function companionPath(
  host: HTMLElement,
  marker: HTMLElement,
  media: HTMLImageElement | HTMLCanvasElement
) {
  const home = host.getBoundingClientRect()
  const face = media.getBoundingClientRect()
  const tab = marker.getBoundingClientRect()
  const pane = marker.closest('[data-tab-group-strip-id]')?.parentElement
  const scroller = marker.closest('[data-tab-strip-scroller]')
  const group = pane?.getBoundingClientRect()
  const strip = scroller?.getBoundingClientRect()
  const start = Math.max(0, group?.left ?? 0)
  const end = Math.min(window.innerWidth, group?.right ?? window.innerWidth)
  const bottom = Math.min(window.innerHeight, group?.bottom ?? window.innerHeight)
  const left = Math.max(start, tab.left, strip?.left ?? start)
  const right = Math.min(end, tab.right, strip?.right ?? end)
  const top = tab.bottom + 9
  const cx = home.left + home.width / 2
  const cy = home.top + home.height / 2
  if (
    home.width <= 0 ||
    home.height <= 0 ||
    face.width <= 0 ||
    face.height <= 0 ||
    tab.height <= 0 ||
    tab.top < 0 ||
    right - left < 24 ||
    !host.contains(document.elementFromPoint(cx, cy))
  ) {
    return
  }

  // Picture uses object-contain. VrmStage frames the bust by height on a transparent canvas.
  const aspect = media instanceof HTMLImageElement ? media.naturalWidth / media.naturalHeight : 1
  const width = Math.min(face.width, face.height * aspect)
  const height = Math.min(face.height, face.width / aspect)
  const extent = Math.max(width, height)
  const room = Math.min((end - start) / 2, right - start, end - left)
  const scale = Math.min(
    1,
    88 / extent,
    ((room - 6) * 2) / home.width,
    (bottom - top - 12) / home.height
  )
  const halfWidth = (home.width * scale) / 2
  const inset = halfWidth + 6
  const x = Math.max(start + inset, Math.min(end - inset, (left + right) / 2))
  const y = top + (home.height * scale) / 2
  // The flash itself ignores pointer events. Its parent is the actual pill.
  if (
    scale * extent < 72 ||
    x < left ||
    x > right ||
    !marker.parentElement?.contains(document.elementFromPoint(x, tab.top + tab.height / 2))
  ) {
    return
  }
  const destination = new DOMRect(
    x - halfWidth,
    top - 4,
    home.width * scale,
    home.height * scale + 14
  )
  return { home, tab, pane, scroller, destination, keyframes: frames(x - cx, y - cy, scale) }
}

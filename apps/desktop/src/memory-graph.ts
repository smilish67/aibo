export type Dot = {
  id: string
  label: string
  colour: string
  size: number
  hub?: boolean
  hollow?: boolean
}
type Box = [x: number, y: number, width: number, height: number]
export type Line = [string, string]
type Body = Dot & { x: number; y: number; vx: number; vy: number }
type Handlers = { open: (id: string) => void; hover?: (id?: string) => void }

// A small force layout on one canvas. Notes that link to each other settle next
// to each other. It stops drawing as soon as it is still.
export function memoryGraph(canvas: HTMLCanvasElement, on: Handlers) {
  const pen = canvas.getContext('2d')!
  let dots: Body[] = []
  let lines: [Body, Body][] = []
  let near = new Map<string, Set<string>>()
  let heat = 0
  let frame = 0
  let scale = 1
  let left = 0
  let right = 0
  let below = 0
  /** Someone moved the map themselves. From then on it stays where they put it. */
  let theirs = false
  /** The dot that was just opened. The map brings it to the middle and keeps its size. */
  let aim: Body | undefined
  let panX = 0
  let panY = 0
  let hovered: Body | undefined
  let chosen: string | undefined
  let match: ((id: string) => boolean) | undefined
  let held: { dot?: Body; x: number; y: number; moved: boolean } | undefined
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  // Panels float over the map. Its centre is the middle of what can be seen.
  const middle = () => (left + canvas.clientWidth - right) / 2
  const height = () => (canvas.clientHeight - below) / 2
  /** Names keep their size and stick out at the sides, so they need room of their own. */
  const space = () => ({
    wide: Math.max(80, canvas.clientWidth - left - right - 210),
    tall: Math.max(80, canvas.clientHeight - below - 130)
  })
  const family = getComputedStyle(canvas).fontFamily
  /** Brings everything into view, a little nearer with every picture. Says whether more is to come. */
  function fit(atOnce = still) {
    if ((theirs && !aim) || !dots.length) return false
    let goal = scale
    let [x, y] = aim ? [aim.x, aim.y] : [0, 0]
    if (!aim) {
      const xs = dots.map((d) => d.x)
      const ys = dots.map((d) => d.y)
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      const { wide, tall } = space()
      goal = Math.max(0.45, Math.min(1.7, wide / (x1 - x0 || 1), tall / (y1 - y0 || 1)))
      x = (x0 + x1) / 2
      y = (y0 + y1) / 2
    }
    const by = atOnce ? 1 : 0.14
    const next = scale + (goal - scale) * by
    const toX = -x * next
    const toY = -y * next
    const rest = Math.abs(goal - scale) + (Math.abs(toX - panX) + Math.abs(toY - panY)) / 200
    scale = next
    panX += (toX - panX) * (atOnce ? 1 : 0.3)
    panY += (toY - panY) * (atOnce ? 1 : 0.3)
    return rest > 0.004
  }
  function step() {
    // Where there is more height than width, it grows upwards.
    const { wide, tall } = space()
    const lean = Math.max(0.6, Math.min(1.7, Math.sqrt(tall / wide)))
    for (let i = 0; i < dots.length; i++) {
      const a = dots[i]
      a.vx -= a.x * 0.0075 * lean * heat
      a.vy -= (a.y * 0.0075 * heat) / lean
      for (let j = i + 1; j < dots.length; j++) {
        const b = dots[j]
        let dx = b.x - a.x
        let dy = b.y - a.y
        // Names are wide, so dots need more room beside each other than above each other.
        const far = 0.3 * dx * dx + dy * dy
        if (far > 90000) continue
        if (far < 1) {
          dx = Math.sin(i * 7 + j)
          dy = Math.cos(i + j * 5)
        }
        const push = (heat * 3000) / Math.max(60, far)
        const d = Math.sqrt(Math.max(1, far))
        a.vx -= (dx / d) * push
        a.vy -= (dy / d) * push
        b.vx += (dx / d) * push
        b.vy += (dy / d) * push
      }
    }
    for (const [a, b] of lines) {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d = Math.sqrt(dx * dx + dy * dy) || 1
      const pull = ((d - 120) / d) * 0.05 * heat
      a.vx += dx * pull
      a.vy += dy * pull
      b.vx -= dx * pull
      b.vy -= dy * pull
    }
    for (const a of dots) {
      if (a !== held?.dot) {
        a.x += a.vx
        a.y += a.vy
      }
      a.vx *= 0.82
      a.vy *= 0.82
    }
    heat *= 0.985
  }
  const at = (e: PointerEvent | WheelEvent) => {
    const box = canvas.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const world = (p: { x: number; y: number }) => ({
    x: (p.x - middle() - panX) / scale,
    y: (p.y - height() - panY) / scale
  })
  function pick(p: { x: number; y: number }) {
    const w = world(p)
    return dots.findLast((d) => Math.hypot(d.x - w.x, d.y - w.y) < d.size + 7 / scale)
  }
  function draw() {
    const ratio = devicePixelRatio || 1
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0)
    pen.clearRect(0, 0, w, h)
    pen.translate(middle() + panX, height() + panY)
    pen.scale(scale, scale)
    const focus = hovered?.id ?? chosen
    const lit = (id: string) =>
      (!match || match(id)) && (!focus || id === focus || !!near.get(focus)?.has(id))
    pen.lineWidth = 1 / scale
    for (const [a, b] of lines) {
      const on = !!focus && (a.id === focus || b.id === focus)
      pen.strokeStyle = on ? '#ffffff8c' : focus || match ? '#ffffff0f' : '#ffffff26'
      pen.beginPath()
      pen.moveTo(a.x, a.y)
      pen.lineTo(b.x, b.y)
      pen.stroke()
    }
    for (const d of dots) {
      pen.globalAlpha = lit(d.id) ? 1 : 0.16
      pen.fillStyle = d.colour
      pen.beginPath()
      // A project looks like its mark in the menu.
      if (d.hub) pen.roundRect(d.x - d.size, d.y - d.size, d.size * 2, d.size * 2, d.size * 0.56)
      else pen.arc(d.x, d.y, d.size, 0, 7)
      if (d.hollow) {
        pen.fillStyle = '#17171d'
        pen.lineWidth = 1.6
        pen.strokeStyle = d.colour
        pen.stroke()
      }
      pen.fill()
      if (d.id === chosen) {
        pen.lineWidth = 2 / scale
        pen.strokeStyle = '#f2f2f5'
        pen.stroke()
      }
      if (d.hub) {
        pen.textAlign = 'center'
        pen.textBaseline = 'middle'
        pen.font = `650 ${d.size}px ${family}`
        pen.fillStyle = '#f2f2f5'
        pen.fillText(Array.from(d.label)[0] ?? '', d.x, d.y + d.size * 0.06)
      }
    }
    names(lit)
    pen.globalAlpha = 1
  }
  /** Names never lie on each other, nor under a panel. One without room waits until someone points
   * at its dot. */
  function names(lit: (id: string) => boolean) {
    const k = 1 / scale
    const x0 = (left + 10 - middle() - panX) * k
    const x1 = (canvas.clientWidth - right - 10 - middle() - panX) * k
    const taken: Box[] = dots.map((d) => [d.x - d.size, d.y - d.size, d.size * 2, d.size * 2])
    const free = ([x, y, w, h]: Box, own: number) =>
      taken.every(
        ([tx, ty, tw, th], i) => i === own || x >= tx + tw || x + w <= tx || y >= ty + th || y + h <= ty
      )
    const weight = (d: Body) =>
      (d === hovered ? 1000 : 0) +
      (d.id === chosen ? 900 : 0) +
      (lit(d.id) ? 100 : 0) +
      (d.hub ? 50 : 0) +
      d.size
    pen.textBaseline = 'middle'
    for (const [i, d] of [...dots.entries()].sort((a, b) => weight(b[1]) - weight(a[1]))) {
      const sure = d === hovered || d.id === chosen
      if (scale < 0.4 && !d.hub && !sure) continue
      pen.font = `${d.hub ? 620 : 450} ${(d.hub ? 13 : 12) * k}px ${family}`
      const text = sure || d.label.length < 21 ? d.label : d.label.slice(0, 19) + '…'
      const w = pen.measureText(text).width
      const h = 17 * k
      const gap = d.size + 4 * k
      const seen = d.x > x0 && d.x < x1
      const x = seen ? Math.max(x0, Math.min(x1 - w, d.x - w / 2)) : d.x - w / 2
      const spots: Box[] = [
        [x, d.y + gap, w, h],
        [x, d.y - gap - h, w, h],
        [d.x + gap + 3 * k, d.y - h / 2, w, h],
        [d.x - gap - 3 * k - w, d.y - h / 2, w, h]
      ]
      const spot =
        spots.find((box) => free(box, i) && (!seen || (box[0] >= x0 && box[0] + w <= x1 + 1))) ??
        (sure ? spots[0] : undefined)
      if (!spot) continue
      taken.push(spot)
      pen.globalAlpha = lit(d.id) ? 1 : 0.16
      pen.textAlign = 'left'
      pen.fillStyle = d.hub || sure ? '#f2f2f5' : '#c3c3ca'
      pen.fillText(text, spot[0], spot[1] + h / 2)
    }
  }
  function tick() {
    frame = 0
    if (heat > 0.02) step()
    const nearer = fit()
    draw()
    if (heat > 0.02 || nearer) paint()
  }
  function paint() {
    if (!frame) frame = requestAnimationFrame(tick)
  }
  const stop = new AbortController()
  const signal = { signal: stop.signal }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      const p = at(e)
      held = { dot: pick(p), ...p, moved: false }
      canvas.setPointerCapture(e.pointerId)
    },
    signal
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const p = at(e)
      if (held) {
        if (!held.moved && Math.hypot(p.x - held.x, p.y - held.y) < 4) return
        held.moved = true
        if (held.dot) {
          Object.assign(held.dot, world(p), { vx: 0, vy: 0 })
          heat = Math.max(heat, 0.35)
        } else {
          theirs = true
          aim = undefined
          panX += p.x - held.x
          panY += p.y - held.y
          held.x = p.x
          held.y = p.y
        }
        return paint()
      }
      const next = pick(p)
      if (next === hovered) return
      hovered = next
      canvas.style.cursor = next ? 'pointer' : ''
      on.hover?.(next?.id)
      paint()
    },
    signal
  )
  canvas.addEventListener(
    'pointerup',
    () => {
      if (held?.dot && !held.moved && !held.dot.hub) on.open(held.dot.id)
      held = undefined
    },
    signal
  )
  canvas.addEventListener(
    'pointerleave',
    () => {
      hovered = undefined
      paint()
    },
    signal
  )
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const p = at(e)
      const before = world(p)
      theirs = true
      aim = undefined
      scale = Math.max(0.25, Math.min(3, scale * Math.exp(-e.deltaY / 700)))
      panX = p.x - middle() - before.x * scale
      panY = p.y - height() - before.y * scale
      paint()
    },
    { ...signal, passive: false }
  )
  const size = new ResizeObserver(paint)
  size.observe(canvas)
  return {
    show(next: Dot[], links: Line[]) {
      const known = new Map(dots.map((d) => [d.id, d]))
      const same = next.length === dots.length && next.every((d) => known.has(d.id))
      dots = next.map((d, i) => {
        const old = known.get(d.id)
        const turn = i * 2.4
        const far = 34 * Math.sqrt(i + 0.5)
        return old
          ? Object.assign(old, d)
          : { ...d, x: Math.cos(turn) * far, y: Math.sin(turn) * far, vx: 0, vy: 0 }
      })
      const byId = new Map(dots.map((d) => [d.id, d]))
      lines = links.flatMap(([a, b]): [Body, Body][] => {
        const from = byId.get(a)
        const to = byId.get(b)
        return from && to ? [[from, to]] : []
      })
      near = new Map(dots.map((d) => [d.id, new Set<string>()]))
      for (const [a, b] of lines) {
        near.get(a.id)!.add(b.id)
        near.get(b.id)!.add(a.id)
      }
      if (!same) heat = 1
      // The first picture shows where things are, not how they got there. Later ones move into place.
      if (still || !known.size || dots.length > 400) {
        for (let i = 0; i < (known.size ? 400 : 160) && heat > 0.05; i++) step()
        if (!known.size) fit(true)
      }
      paint()
    },
    room(from: number, to: number, under = 0) {
      left = from
      right = to
      below = under
      paint()
    },
    choose(id?: string) {
      chosen = id
      aim = dots.find((d) => d.id === id)
      paint()
    },
    filter(test?: (id: string) => boolean) {
      match = test
      paint()
    },
    destroy() {
      stop.abort()
      size.disconnect()
      cancelAnimationFrame(frame)
    }
  }
}

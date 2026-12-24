// One page of the browser runs once, whoever shows it: its tab, a window on the canvas, or both.
// It ends when nobody shows it any more.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { plain, visited } from './web-history'

export type Bounds = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>
export type Size = { width: number; height: number }
/** The size a page is laid out at, how large that is drawn, and with what corners. */
export type Layout = Size & { scale: number; radius: number }
export type Command =
  | 'back'
  | 'forward'
  | 'stop'
  | 'reload'
  | 'hardReload'
  | 'focus'
  | 'cover'
  | 'inspect'
  | 'external'
  | 'print'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'fetch'
export type PageState = {
  type: 'state'
  url: string
  back: boolean
  forward: boolean
  loading: boolean
  error: '' | 'load' | 'blocked'
  /** The person uses it on a phone right now. */
  afar?: boolean
  title?: string
  icon?: string
  zoom?: number
}
export type Shortcut = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
export type Message =
  | PageState
  | { type: 'rejected' }
  | { type: 'open'; url: string }
  | { type: 'found'; at: number; of: number }
  | ({ type: 'key' } & Shortcut)
type Picture = { type: 'picture'; image: Uint8Array<ArrayBuffer> }
type Touched = { type: 'touched' }
declare global {
  interface Window {
    aiboWeb?: {
      listen(id: string, callback: (message: Message | Picture | Touched) => void): () => void
      /** `key` names the tab. A page that already runs for it is taken over as it is. */
      navigate(id: string, url: string, key: string): void
      command(id: string, action: Command): void
      place(id: string, rect: (Bounds & { page?: Layout }) | null): void
      show(id: string, size: Size | null): void
      find(id: string, query: string, back: boolean): void
      close(id: string): void
    }
  }
}

const nameOf = ({ title, url }: PageState) => (title || new URL(url).hostname).slice(0, 200)

type Holder = { receive: (message: Message) => void }
type Running = {
  id: string
  state?: PageState
  asked?: boolean
  picture?: Picture['image']
  holders: Set<Holder>
  draws: Set<(image: Picture['image']) => void>
  /** Who shows the page itself, or did so last. */
  front?: Holder
  stop: () => void
  ending?: ReturnType<typeof setTimeout>
}
const running = new Map<string, Running>()
function join(key: string, me: Holder) {
  const api = window.aiboWeb!
  let page = running.get(key)
  if (!page) {
    const made: Running = {
      id: crypto.randomUUID(),
      holders: new Set(),
      draws: new Set(),
      stop: () => {}
    }
    made.stop = api.listen(made.id, (m) => {
      if (m.type === 'touched') return void document.dispatchEvent(new Event('aibo:touched'))
      if (m.type === 'picture') {
        made.picture = m.image
        for (const draw of made.draws) draw(m.image)
        return
      }
      if (m.type === 'state') {
        made.state = m
        if (!m.loading && !m.error) visited(m.url, nameOf(m), m.icon)
      }
      // What a page wants from the person at it is not for someone who only sees its picture.
      const all = m.type === 'state' || m.type === 'rejected'
      for (const holder of [...made.holders]) if (all || holder === made.front) holder.receive(m)
    })
    running.set(key, (page = made))
  }
  clearTimeout(page.ending)
  page.holders.add(me)
  return page
}
function leave(key: string, me: Holder, linger: number) {
  const page = running.get(key)
  if (!page?.holders.delete(me)) return
  if (page.front === me) page.front = undefined
  if (page.holders.size) return
  page.ending = setTimeout(() => {
    running.delete(key)
    page.stop()
    window.aiboWeb!.close(page.id)
  }, linger)
}

/** `linger` keeps a page for a moment after its last place is gone, in case that comes back. */
export function usePage(key: string, receive: (message: Message) => void, linger = 0) {
  const api = window.aiboWeb
  const told = useRef(receive)
  told.current = receive
  const [state, set] = useState<PageState>()
  const [me] = useState<Holder>(() => ({
    receive(message) {
      if (message.type === 'state') set(message)
      told.current(message)
    }
  }))
  useLayoutEffect(() => {
    if (!api) return
    const page = join(key, me)
    if (page.state) me.receive(page.state)
    return () => leave(key, me, linger)
  }, [api, key, me])
  const page = useMemo(() => {
    const at = () => running.get(key)
    return {
      /** Open its address, unless the page runs already. */
      start(url: string) {
        const now = at()
        if (now && !now.asked) this.navigate(url)
      },
      navigate(url: string) {
        const now = at()
        if (!now) return
        now.asked = true
        api?.navigate(now.id, url, key)
      },
      command: (action: Command) => at() && api?.command(at()!.id, action),
      find: (query: string, back: boolean) => at() && api?.find(at()!.id, query, back),
      /** Lay the page itself over this place in the window, or take it away. */
      place(rect: Bounds | null, layout?: Layout) {
        const now = at()
        if (!now || (!rect && now.front !== me)) return
        now.front = me
        api?.place(now.id, rect && { ...rect, page: layout })
      },
      /** Let it run out of sight at this size and send pictures of itself. */
      show: (size: Size | null) => at() && api?.show(at()!.id, size),
      watch(draw: (image: Picture['image']) => void) {
        const now = at()
        if (!now) return () => {}
        now.draws.add(draw)
        if (now.picture) draw(now.picture)
        return () => void now.draws.delete(draw)
      }
    }
  }, [api, key, me])
  return { state, page }
}
export type RunningPage = ReturnType<typeof usePage>['page']

/** The last picture of a page, wherever the page itself is not. */
export function PagePicture({ page }: { page: RunningPage }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let next: Picture['image'] | undefined
    let busy = false
    async function draw(image: Picture['image']) {
      next = image
      if (busy) return
      busy = true
      while (next) {
        const blob = new Blob([next], { type: 'image/jpeg' })
        next = undefined
        const bitmap = await createImageBitmap(blob).catch(() => undefined)
        const el = canvas.current
        if (!el || !bitmap) continue
        el.width = bitmap.width
        el.height = bitmap.height
        el.getContext('bitmaprenderer')?.transferFromImageBitmap(bitmap)
      }
      busy = false
    }
    return page.watch((image) => void draw(image))
  }, [page])
  return <canvas ref={canvas} className="d-web-picture" aria-hidden="true" />
}

/**
 * Where to find a page again after a restart. An address with a query can be one step of a
 * sign-in, so it only counts in full once the page has stayed there.
 */
export function useAddress(
  state: PageState | undefined,
  saved: { url?: string; title: string },
  save: (to: { url: string; title: string }) => void
) {
  const latest = useRef({ saved, save })
  latest.current = { saved, save }
  const url = state && !state.loading && !state.error ? state.url : undefined
  const title = url && nameOf(state!)
  useEffect(() => {
    if (!url || !title) return
    const known = () => latest.current.saved
    const keep = (to: string) => {
      if (known().url !== to || known().title !== title) latest.current.save({ url: to, title })
    }
    const short = plain(url)
    if (short === url || known().url === url) return keep(url)
    keep(short)
    const timer = setTimeout(() => keep(url), 4000)
    return () => clearTimeout(timer)
  }, [url, title])
}

const overlays = [
  'dialog[open]',
  ':popover-open',
  '[aria-modal=true]',
  '[role=dialog]',
  '[role=menu]',
  '[role=listbox]',
  '[data-aibo-web-overlay]',
  '.aibo-gate',
  '.d-global',
  '.d-finder'
].join(',')

export function obscured(slot?: Element) {
  const area = slot?.getBoundingClientRect()
  return Array.from(document.querySelectorAll(overlays)).some((el) =>
    Array.from(el.getClientRects()).some(
      (r) =>
        r.width > 0 &&
        // A menu elsewhere, such as one over Aibo, leaves the page alone.
        (!area ||
          el.matches('dialog[open]') ||
          (r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom))
    )
  )
}

// Native child views paint above the entire renderer. Reserve resize handles and
// the bottom of the pane for messages, and detach entirely for transient UI.
// `corner` is how much of each corner of the place may be missing.
export function track(
  slot: HTMLElement,
  place: (rect: Bounds | null, covered?: boolean) => void,
  corner = 0
) {
  let dragging = false
  let captured = false
  let previous = ''
  let frame = 0
  function measure(): Bounds | null {
    if (
      dragging ||
      captured ||
      slot.closest('[inert],[hidden]') ||
      obscured(slot) ||
      !slot.checkVisibility()
    )
      return null
    const box = slot.getBoundingClientRect()
    const x = Math.max(0, box.left),
      y = Math.max(0, box.top)
    let right = Math.min(innerWidth, box.right),
      bottom = Math.min(innerHeight, box.bottom)
    for (const el of document.querySelectorAll('.d-resize,.d-toast,[role=separator],[role=tooltip]')) {
      const r = el.getBoundingClientRect()
      if (r.right <= x || r.left >= right || r.bottom <= y || r.top >= bottom) continue
      if (r.height > r.width) {
        if (r.left > x) right = r.left
        else return null
      } else bottom = r.top
    }
    if (right - x < 2 || bottom - y < 2) return null
    const edge = corner + 1
    for (const px of [x + edge, (x + right) / 2, right - edge])
      for (const py of [y + edge, (y + bottom) / 2, bottom - edge])
        if (document.elementFromPoint(px, py) !== slot) return null
    return { x, y, width: right - x, height: bottom - y }
  }
  function update() {
    const rect = measure()
    const key = JSON.stringify(rect)
    if (key === previous) return
    previous = key
    // A menu or a drag only covers the page. Anything else really hides it.
    place(rect, !rect && slot.checkVisibility() && !slot.closest('[inert],[hidden]') && innerWidth > 0)
  }
  function schedule() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
  }
  function interaction(event: Event) {
    if (event.type === 'gotpointercapture') captured = true
    if (event.type === 'lostpointercapture') captured = false
    if (event.type.startsWith('drag') || event.type === 'drop') {
      if (event.type === 'dragleave' && (event as DragEvent).relatedTarget) return
      dragging = ['dragstart', 'dragenter', 'dragover'].includes(event.type)
    }
    update()
  }
  const events = [
    'gotpointercapture',
    'lostpointercapture',
    'dragstart',
    'dragenter',
    'dragover',
    'dragleave',
    'dragend',
    'drop',
    'toggle'
  ]
  const resize = new ResizeObserver(update)
  resize.observe(slot)
  const mutations = new MutationObserver(schedule)
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'hidden',
      'open',
      'inert',
      'class',
      'style',
      'aria-expanded',
      'data-aibo-web-overlay'
    ]
  })
  for (const name of events) document.addEventListener(name, interaction, true)
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  update()
  return () => {
    cancelAnimationFrame(frame)
    mutations.disconnect()
    resize.disconnect()
    for (const name of events) document.removeEventListener(name, interaction, true)
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    place(null)
  }
}

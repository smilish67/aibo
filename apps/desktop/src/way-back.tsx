// Where the person was before Aibo moved the screen, and the one press that leads back there.
import { useEffect, useRef, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { tr } from '@aibo/words'
import { around, atAibo, focused, origin } from './hands'

const keeping = 'aibo:keep'
type Keep = () => (() => void) | undefined

/** For what holds a place of its own: `keep` notes it and says how to come back to it. */
export function useKept(keep: Keep) {
  const latest = useRef(keep)
  latest.current = keep
  useEffect(() => {
    const note = (event: Event) => {
      const back = latest.current()
      if (back) (event as CustomEvent<(() => void)[]>).detail.push(back)
    }
    window.addEventListener(keeping, note)
    return () => window.removeEventListener(keeping, note)
  }, [])
}

/** Every element below, also inside shadow roots. */
function all(root: ParentNode): Element[] {
  return [...root.querySelectorAll('*')].flatMap((element) =>
    element.shadowRoot ? [element, ...all(element.shadowRoot)] : [element]
  )
}
const view = () => document.querySelector('.d-global') ?? document.querySelector('.d-desk:not([hidden])')
const within = (root: Element, element: Element): boolean => {
  const host = (element.getRootNode() as ShadowRoot).host
  return root.contains(element) || (!!host && within(root, host))
}

/** Finds an element again, also after it was built anew. */
function locate(element: Element) {
  const block = around(element, '[data-block-id], [data-card-id]')
  const name = ['data-block-id', 'data-card-id', 'aria-label'].find(
    (name) => block?.hasAttribute(name) || element.hasAttribute(name)
  )
  const value = name && (block?.getAttribute(name) ?? element.getAttribute(name))
  const selector =
    element.localName + [...element.classList].map((part) => '.' + CSS.escape(part)).join('')
  const alike = (root: Element) =>
    all(root).filter(
      (one) =>
        one.matches(selector) && (!name || around(one, '[' + name + '="' + CSS.escape(value!) + '"]'))
    )
  const root = view()!
  const index = alike(root).indexOf(element)
  return (now: Element) =>
    element.isConnected && within(now, element) ? element : (alike(now)[index] as Element | undefined)
}

// Where somebody who is typing to Aibo left the cursor in their own work.
type Point = [node: Node, at: number]
let cursor: { element: Element; points?: [Point, Point] } | undefined
/** How many letters of `host` come before a point of a selection. */
function offset(host: Element, node: Node, at: number) {
  const range = document.createRange()
  range.selectNodeContents(host)
  range.setEnd(node, at)
  return range.toString().length
}
function point(host: Element, at: number): [Node, number] {
  const texts = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    const { length } = text.textContent!
    if (at <= length) return [text, at]
    at -= length
  }
  return [host, host.childNodes.length]
}
function note() {
  const element = focused()
  if (!element || element === document.body || atAibo(element)) return
  cursor = { element }
  const selection = getSelection()
  if (!(element as HTMLElement).isContentEditable || !selection?.anchorNode) return
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  cursor.points = [
    [anchorNode, anchorOffset],
    [focusNode!, focusOffset]
  ]
}
document.addEventListener('focusin', note, true)
document.addEventListener('selectionchange', note, true)
// Whoever presses where nothing takes the cursor has left the field. The press moves it only now.
document.addEventListener(
  'pointerdown',
  (event) => {
    if (atAibo(origin(event))) return
    setTimeout(() => (focused() === document.body ? (cursor = undefined) : note()))
  },
  true
)

function keepCursor() {
  const root = view()
  if (!root || !cursor || !within(root, cursor.element)) return
  const { element, points } = cursor
  // Letters are counted now and not at every one that somebody writes.
  const range = points?.every(([node]) => element.contains(node))
    ? points.map((point) => offset(element, ...point))
    : undefined
  const find = locate(element)
  const field = element as HTMLInputElement
  const chosen =
    typeof field.selectionStart === 'number'
      ? ([field.selectionStart, field.selectionEnd!, field.selectionDirection!] as const)
      : undefined
  return (now: Element) => {
    const target = find(now) as HTMLInputElement | undefined
    if (!target?.getClientRects().length) return false
    target.focus({ preventScroll: true })
    if (chosen) target.setSelectionRange(...chosen)
    else if (range) {
      const [from, to] = range.map((at) => point(target, at))
      getSelection()!.setBaseAndExtent(...from, ...to)
    }
    return focused() === target
  }
}

/** Takes the place down as it is, and returns what brings it back. */
function keepPlace() {
  const restores: (() => void)[] = []
  window.dispatchEvent(new CustomEvent(keeping, { detail: restores }))
  const root = view()
  const scrolls = (root ? [root, ...all(root)] : [])
    .filter((element) => element.scrollTop || element.scrollLeft)
    .map((element) => {
      const { scrollTop, scrollLeft } = element
      const find = element === root ? (now: Element) => now : locate(element)
      return (now: Element) => {
        const target = find(now)
        if (!target?.getClientRects().length) return false
        target.scrollTo(scrollLeft, scrollTop)
        return Math.abs(target.scrollTop - scrollTop) < 2 && Math.abs(target.scrollLeft - scrollLeft) < 2
      }
    })
  const place = keepCursor()
  return () => {
    let pending = [...scrolls, ...(place ? [place] : [])]
    const until = performance.now() + 3000
    const acted = new AbortController()
    for (const name of ['pointerdown', 'keydown'])
      document.addEventListener(name, () => acted.abort(), { capture: true, signal: acted.signal })
    let first = true
    const step = () => {
      if (acted.signal.aborted) return
      if (first) for (const restore of restores) restore()
      first = false
      const now = view()
      if (now) pending = pending.filter((apply) => !apply(now))
      if (pending.length && performance.now() < until) requestAnimationFrame(step)
      else acted.abort()
    }
    // The screen it belongs to has to be there again first.
    requestAnimationFrame(step)
  }
}

const shortcut = (event: KeyboardEvent) => event.altKey && event.key === 'ArrowLeft'

/** Holds what `where` says together with the place on screen, from a move until the person goes on. */
export function useWayBack<T>(go: (where: T) => void) {
  const [kept, set] = useState<{ request: string; where: T; restore: () => void }>()
  const held = useRef(kept)
  const hold = (next: typeof kept) => set((held.current = next))
  const drop = () => hold(undefined)
  function back() {
    const way = held.current
    if (!way) return
    drop()
    go(way.where)
    way.restore()
  }
  const latest = useRef(back)
  latest.current = back
  useEffect(() => {
    if (!kept) return
    const goesOn = (event: Event) => {
      if (atAibo(origin(event))) return
      if (event instanceof KeyboardEvent) {
        if (shortcut(event)) {
          event.preventDefault()
          return latest.current()
        }
        // The keys on the way to the button are no work in the new place.
        if (['Alt', 'Control', 'Shift', 'Meta', 'Tab'].includes(event.key)) return
      }
      drop()
    }
    const names = ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove'] as const
    for (const name of names) document.addEventListener(name, goesOn, true)
    return () => {
      for (const name of names) document.removeEventListener(name, goesOn, true)
    }
  }, [kept])
  return {
    kept: kept?.where,
    /** Several moves of one request lead back to where the person was before the first. */
    keep(request: string, where: T) {
      if (held.current?.request !== request) hold({ request, where, restore: keepPlace() })
    },
    drop,
    button: kept && (
      <div className="d-assistant-results st-back" role="status">
        <button onClick={back} aria-keyshortcuts="Alt+ArrowLeft">
          <Undo2 />
          {tr('Return')}
        </button>
      </div>
    )
  }
}

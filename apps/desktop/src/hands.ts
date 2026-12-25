// What the person's hands are doing, told from facts of the app alone.
export const justNow = 5000

declare global {
  interface DocumentEventMap {
    /** The person pressed, typed or scrolled in a web page inside the app, which tells it. */
    'aibo:touched': Event
  }
}

type Field = HTMLInputElement | HTMLTextAreaElement
/** The element that really has the keyboard, also inside a shadow root. */
export function focused() {
  let element = document.activeElement
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
  return element
}
/** `closest` that does not stop at a shadow root. */
export function around(element: Element | null | undefined, selector: string): Element | null {
  if (!element) return null
  return element.closest(selector) ?? around((element.getRootNode() as ShadowRoot).host, selector)
}
export const origin = (event: Event) => {
  const [target] = event.composedPath()
  return target instanceof Element ? target : document.body
}
/** Asking Aibo for something is no work that a move could disturb. */
export const atAibo = (element: Element | null | undefined) => !!around(element, '.d-assistant')

let last = { at: -Infinity, on: undefined as Element | undefined }
let compositions = 0
let composing: { number: number; own: boolean } | undefined
let press: { x: number; y: number } | undefined
let dragging = false
const written = new WeakSet<Element>()
/** Fields that held words after the person's last letter in them. */
const filled = new WeakSet<Element>()
const touched = (on: Element) => {
  if (!atAibo(on)) last = { at: performance.now(), on }
}

function typed(event: Event) {
  const on = origin(event)
  touched(on)
  if (event.type === 'beforeinput') written.add(on)
  if (!(event instanceof KeyboardEvent) || !around(on, '.xterm')) return
  // A terminal holds the line until it is sent or given up.
  if (event.key === 'Enter' || (event.ctrlKey && ['c', 'u'].includes(event.key))) written.delete(on)
  else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) written.add(on)
}
function released(event: PointerEvent) {
  if (!press) return
  const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4
  if (moved || getSelection()?.toString()) touched(origin(event))
  press = undefined
}
const listen = <K extends keyof DocumentEventMap>(name: K, hear: (event: DocumentEventMap[K]) => void) =>
  document.addEventListener(name, hear, { capture: true, passive: true })
// An editor that writes by itself takes `beforeinput` and lets no `input` follow.
for (const name of ['keydown', 'beforeinput', 'paste', 'wheel', 'touchmove', 'aibo:touched'] as const)
  listen(name, typed)
listen('input', (event) => {
  const on = origin(event)
  if ((on as Field).value && !around(on, '.xterm')) filled.add(on)
  else filled.delete(on)
})
listen('compositionstart', (event) => {
  composing = { number: ++compositions, own: atAibo(origin(event)) }
})
listen('compositionend', (event) => {
  touched(origin(event))
  composing = undefined
})
listen('pointerdown', (event) => {
  if (!atAibo(origin(event))) press = { x: event.clientX, y: event.clientY }
})
listen('pointerup', released)
listen('pointercancel', () => (press = undefined))
listen('dragstart', () => (dragging = true))
for (const name of ['dragend', 'drop'] as const)
  listen(name, (event) => {
    dragging = false
    press = undefined
    touched(origin(event))
  })
const finished = () => (last = { at: -Infinity, on: undefined })
// Words that a form has taken are no longer being written.
listen('submit', finished)
window.addEventListener('blur', () => {
  press = undefined
  dragging = false
})

function unsaved(element: Element | null) {
  if (!element || atAibo(element) || !written.has(element) || around(element, '[data-saved]'))
    return false
  if (around(element, '.xterm')) return true
  return !!((element as Field).value ?? element.textContent)?.trim()
}
/** A message that was sent has left its field empty. Whoever erases it is still writing. */
const sent = (on?: Element) => !!on && filled.has(on) && !(on as Field).value
/** The letter or the drag that has to end before the screen may change. */
const held = () => !!composing || !!press || dragging

export const hands = {
  held,
  /** What was chosen has been handed to Aibo, so choosing it is over. */
  finished,
  /** A number for the composition under way. */
  composing: () => composing?.number,
  /** Nothing that a change of the screen could get in the way of. */
  off() {
    const element = focused()
    // Another window is in front, or a page in a frame has the keyboard and tells nothing of it.
    if (document.hidden || !document.hasFocus()) return false
    // They have to do with the dialog, and it would lie over something else then.
    if (document.querySelector('dialog[open]')) return false
    if (element?.matches('iframe, webview') && !atAibo(element)) return false
    if (press || dragging || (composing && !composing.own) || unsaved(element)) return false
    // What was typed into a field that has been closed since is finished.
    return performance.now() - last.at > justNow || !last.on?.getClientRects().length || sent(last.on)
  },
  /** Calls back once the letter or the drag is over. */
  whenFree(then: () => void) {
    const names = ['compositionend', 'pointerup', 'pointercancel', 'dragend', 'drop']
    const check = () =>
      // What was just composed or dropped has to arrive first.
      setTimeout(() => {
        if (held()) return
        for (const name of names) document.removeEventListener(name, check, true)
        then()
      })
    for (const name of names) document.addEventListener(name, check, true)
    check()
  }
}

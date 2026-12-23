// Her mouth follows her voice and her subtitles follow each other. That must go on while the page of
// the app cannot be seen and she stands in a window of her own: a hidden page draws nothing, and its
// timers are held back. So every window she is in keeps the beat.
const windows = new Set([globalThis as unknown as Window])
const due = new Set<() => void>()
const running = new WeakSet<Window>()
function run(view: Window) {
  if (running.has(view)) return
  running.add(view)
  view.requestAnimationFrame(function beat() {
    for (const act of [...due]) act()
    if (due.size && windows.has(view)) view.requestAnimationFrame(beat)
    else running.delete(view)
  })
}
/** Calls `act` with every picture that is drawn, until the returned function is called. */
export function everyFrame(act: () => void) {
  due.add(act)
  for (const view of windows) run(view)
  return () => void due.delete(act)
}
/** Like setTimeout. Returns what takes it back. */
export function after(ms: number, act: () => void) {
  const timers = [...windows].map((view) => [view, view.setTimeout(once, ms)] as const)
  const cancel = () => timers.forEach(([view, timer]) => view.clearTimeout(timer))
  function once() {
    cancel()
    act()
  }
  return cancel
}
/** One more window keeps the beat, until the returned function is called. */
export function keepBeat(view: Window) {
  windows.add(view)
  if (due.size) run(view)
  return () => void windows.delete(view)
}

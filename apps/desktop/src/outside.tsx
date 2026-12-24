// Aibo outside her window. While the person works in another program and she is busy, asks or listens,
// she comes along and stands in a corner of the screen. It is the same Aibo: her words, her questions
// and the talk bar are those of stage.tsx, drawn in a window of their own (native/outside.cjs). That
// one lets every press through where nothing of hers is.
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { keepBeat } from '@aibo/client'
import './outside.css'

type Told = 'show' | 'hide' | 'touch' | 'hold' | 'carry' | 'leave' | 'write' | 'still' | 'front'
declare global {
  interface Window {
    aiboOutside?: {
      tell: (what: Told, on?: boolean) => void
      listen: (listener: (now: Now) => void) => () => void
    }
  }
}
/** Whether the person is in the window of the app, whether it is put away, and whether she is out. */
type Now = { front: boolean; gone: boolean; out: boolean }
const tell = (what: Told, on?: boolean) => window.aiboOutside?.tell(what, on)

/** When she comes out. */
export type Comes = 'work' | 'always' | 'never'
const key = 'aibo-outside'
const saved = (): Comes => {
  const comes = localStorage.getItem(key)
  return comes === 'always' || comes === 'never' ? comes : 'work'
}

type Room = { view: Window; place: HTMLElement }
const hers =
  'button, textarea, .st-hold, .st-bar, .st-subtitle, .st-ask, .st-fault, .st-doing, .st-making, .d-read-prompt'
/** Opens the window, still out of sight, with the styles of this page in it. */
async function furnish(): Promise<Room | undefined> {
  const view = window.open('about:blank', 'aibo-outside')
  if (!view) return
  const page = view.document
  page.documentElement.lang = document.documentElement.lang
  page.documentElement.className = 'd-outside'
  const loaded = [...document.querySelectorAll('link[rel=stylesheet], style')].map((from) => {
    const sheet = page.importNode(from, true)
    page.head.append(sheet)
    if (!('href' in from)) return
    return new Promise((done) => {
      sheet.addEventListener('load', done)
      sheet.addEventListener('error', done)
      ;(sheet as HTMLLinkElement).href = String(from.href)
    })
  })
  const place = page.createElement('div')
  place.className = 'desktop d-out'
  page.body.append(place)
  // The window takes a press only while the pointer is over something of hers.
  let on = false
  const touch = (next: boolean) => {
    if (next !== on) tell('touch', (on = next))
  }
  page.addEventListener('pointermove', (e) =>
    touch(!!e.buttons || !!(e.target as Element).closest?.(hers))
  )
  page.documentElement.addEventListener('pointerleave', () => touch(false))
  view.addEventListener('blur', () => tell('still'))
  await Promise.race([Promise.all(loaded), new Promise((done) => view.setTimeout(done, 3000))])
  return { view, place }
}

export function useOutside({ busy, asks, news }: { busy: boolean; asks: boolean; news: boolean }) {
  const [comes, choose] = useState(saved)
  const [covered, cover] = useState(document.hidden)
  const [{ front, gone, out }, know] = useState<Now>({ front: true, gone: false, out: false })
  const hidden = covered || gone
  useEffect(() => {
    const change = () => cover(document.hidden)
    document.addEventListener('visibilitychange', change)
    const stop = window.aiboOutside?.listen(know)
    return () => {
      document.removeEventListener('visibilitychange', change)
      stop?.()
    }
  }, [])
  // For a question she comes out after a while even when a corner of her window can still be seen.
  const away = hidden || (!front && asks)
  const [left, go] = useState(false)
  useEffect(() => {
    if (!away) return go(false)
    // Not on every glance at something else.
    const timer = setTimeout(() => go(true), hidden ? 400 : 8000)
    return () => clearTimeout(timer)
  }, [away, hidden])

  const [room, setRoom] = useState<Room>()
  // Her last words stay a moment.
  const [lingers, linger] = useState(false)
  useEffect(() => {
    if (busy) return linger(true)
    if (!lingers) return
    const view = room?.view ?? window
    let timer = view.setTimeout(function over() {
      if (room?.place.matches(':hover')) timer = view.setTimeout(over, 2000)
      else linger(false)
    }, 8000)
    return () => view.clearTimeout(timer)
  }, [busy, lingers, room])
  // Sent back in, she stays there until there is something new.
  const [sent, send] = useState(false)
  useEffect(() => {
    if (asks || news || !away) send(false)
  }, [asks, news, away])

  // While she is out here her own window can be seen, that of the app cannot.
  useEffect(() => room && keepBeat(room.view), [room])

  const able = !!window.aiboOutside && comes !== 'never'
  const wanted = able && left && !sent && (busy || lingers || comes === 'always')
  const opened = useRef<Promise<Room | undefined>>(undefined)
  const now = useRef(false)
  now.current = wanted
  useEffect(() => {
    if (!wanted) return
    let over = false
    void (async () => {
      let next = await opened.current
      if (!next || next.view.closed) next = await (opened.current = furnish())
      if (over || !next) return
      setRoom(next)
      tell('show')
    })()
    return () => {
      over = true
      // First she fades (outside.css).
      setTimeout(() => !now.current && tell('hide'), 200)
    }
  }, [wanted])
  // An empty window costs memory, a new one takes a second.
  const close = useCallback(() => {
    void opened.current?.then((old) => old?.view.close())
    opened.current = undefined
    setRoom(undefined)
  }, [])
  useEffect(() => {
    if (wanted || !room) return
    const timer = setTimeout(close, 60_000)
    return () => clearTimeout(timer)
  }, [wanted, room, close])
  useEffect(() => close, [close])

  return {
    place: room?.place,
    shown: wanted && out,
    /** The window of the app is covered or folded away. */
    hidden,
    /** She comes out when there is something to see or hear. */
    able,
    comes,
    choose(next: Comes) {
      localStorage.setItem(key, next)
      choose(next)
    },
    dismiss: () => send(true),
    front: () => tell('front')
  }
}

/** Where the person takes her to put her somewhere else. */
export function Hold() {
  const [held, hold] = useState(false)
  const end = (e: PointerEvent) => {
    if (!held) return
    e.currentTarget.releasePointerCapture(e.pointerId)
    hold(false)
    tell('leave')
  }
  return (
    <i
      className="st-hold"
      data-held={held || undefined}
      onPointerDown={(e) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        hold(true)
        tell('hold')
      }}
      onPointerMove={() => held && tell('carry')}
      onPointerUp={end}
      onPointerCancel={end}
    />
  )
}
/** She takes the keyboard only when somebody wants to write to her. */
export const writes = () => tell('write')

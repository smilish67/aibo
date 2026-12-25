import { useEffect, useRef, useState } from 'react'
import type { AssistantLink } from '@aibo/protocol'
import { hands } from './hands'
import { standsAt, type Lead, type Spotlight } from './shared'

type Spot = Extract<Spotlight, { type: 'aibo:spotlight' }>
type Destination = Lead | Spot

// Labels can change between progress and the receipt. Match the actual route,
// including the part of a document or report the user asked to see.
function destination(target: Destination) {
  if ('tabId' in target) {
    const { tabId, blockId, channelId, projectId, areaId } = target
    if (tabId === 'issues' && blockId) return ['issue', blockId]
    if (tabId === 'channels' && blockId) return ['thread', blockId]
    if (tabId === 'channels' && channelId) return ['channel', channelId]
    if (tabId === 'board') return ['board', projectId, blockId]
    return ['tab', projectId, areaId ?? 'main', tabId]
  }
  switch (target.kind) {
    case 'section':
      return [target.kind, standsAt(target.section)]
    case 'settings':
      return [target.kind, target.page]
    case 'project':
      return [target.kind, target.projectId]
    case 'area':
      return [target.kind, target.projectId, target.areaId]
    case 'document':
      return [target.kind, target.projectId, target.id, target.mode ?? 'page']
    case 'report':
      return [target.kind, target.projectId, target.id, target.heading]
    case 'board':
      return [target.kind, target.projectId, target.id]
    default:
      return [target.kind, target.id]
  }
}
const same = (a: Destination, b: Destination) =>
  JSON.stringify(destination(a)) === JSON.stringify(destination(b))
/** One thing can be reached in several ways: a document as its card on the canvas and as a page. */
const leadsTo = (a: Lead, b: Lead) => same(a, b) || ('id' in a && 'id' in b && !!a.id && a.id === b.id)

function selector(link?: Lead) {
  const stage = '.d-desk:not([hidden]) .d-surface:not([hidden]) '
  const attr = (name: string, id: string) => '[' + name + '="' + CSS.escape(id) + '"]'
  switch (link?.kind) {
    case 'issue':
      return '.d-global .pl-detail' + attr('data-aibo-issue', link.id)
    case 'thread':
      return '.d-global ' + attr('data-aibo-thread', link.id)
    case 'channel':
      return '.d-global ' + attr('data-aibo-room', link.id)
    case 'report':
      return stage + 'article' + attr('data-report', link.id)
    case 'document':
      return stage + attr('data-active-document', link.id)
    case 'board':
      return link.id ? stage + attr('data-card-id', link.id) : '.d-stage'
    case 'section':
      return '.d-global' + attr('data-section', standsAt(link.section))
    default:
      return '.d-stage'
  }
}

export function visibleDestination(link: Lead) {
  const item = document.querySelector<HTMLElement>(selector(link))
  if (!item?.getClientRects().length) return
  switch (link.kind) {
    case 'issue':
    case 'thread':
      return item
    case 'channel':
      if (!document.querySelector('.d-global .aw-thread')) return item
      break
    case 'section':
      if (!item.querySelector('.pl-detail, .aw-thread')) return item
      break
    case 'document':
    case 'report':
      if (item.closest<HTMLElement>('.d-desk')?.dataset.project !== link.projectId) return
      if (
        link.kind === 'document' &&
        item.querySelector<HTMLElement>('.dp-page')?.dataset.mode !== (link.mode ?? 'page')
      )
        return
      return item
  }
}

function highlight(link?: Lead) {
  const query = selector(link)
  let visible: HTMLElement | undefined
  const update = () => {
    const next = document.querySelector<HTMLElement>(query)
    if (next === visible && next?.getClientRects().length) return
    visible?.removeAttribute('data-aibo-working')
    visible = undefined
    if (!next?.getClientRects().length) return
    visible = next
    next.setAttribute('data-aibo-working', '')
    const r = next.getBoundingClientRect()
    window.dispatchEvent(
      new CustomEvent('aibo:look', {
        detail: { x: r.left + r.width / 2, y: r.top + Math.min(72, r.height / 2), held: true }
      })
    )
  }
  const watch = new MutationObserver(update)
  watch.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'hidden',
      'data-active-document',
      'data-report',
      'data-aibo-room',
      'data-aibo-thread',
      'data-aibo-issue',
      'data-card-id'
    ]
  })
  update()
  return (keepGuide: boolean) => {
    watch.disconnect()
    visible?.removeAttribute('data-aibo-working')
    if (!keepGuide) visible?.removeAttribute('data-aibo-guide')
    window.dispatchEvent(new Event('aibo:look-away'))
  }
}

type Turn = {
  shown?: Destination
  moved?: Destination
  /** What comes up once the letter or the drag is over. */
  next?: Destination
  /** Nobody was at anything when this was asked for. */
  off: boolean
}

// Only the latest local turn can steer, and only as long as the person leaves the lead to it. What
// it would have shown to somebody who went on to something else is kept for them.
export function useAttention(cancelTab: (id: string) => void) {
  const current = useRef<string | undefined>(undefined)
  const active = useRef<ReturnType<typeof highlight> | undefined>(undefined)
  const turns = useRef(new Map<string, Turn>())
  /** The letter that was being composed when the request with the lead was made. */
  const underWay = useRef<number | undefined>(undefined)
  function stop(keepGuide = false) {
    active.current?.(keepGuide)
    active.current = undefined
    if (!keepGuide && current.current) window.dispatchEvent(new Event('aibo:cancel-guide'))
  }
  function interrupt(event?: Event) {
    // Finishing the letter that was begun before the request is nothing new.
    const unfinished = underWay.current && underWay.current === hands.composing()
    if (unfinished && ['keydown', 'beforeinput', 'input'].includes(event?.type ?? '')) return
    // An answer to this turn's own access prompt continues its work.
    // A click in a different turn, any editing or a navigation still wins.
    if (current.current && event?.target instanceof Element) {
      const prompt = event.target.closest('[data-aibo-consent]')
      const own = (el: Element) => el.getAttribute('data-aibo-consent') === current.current
      if (
        prompt &&
        own(prompt) &&
        (event.type === 'pointerdown' ||
          (event instanceof KeyboardEvent && ['Enter', ' '].includes(event.key)))
      )
        return
      // Shift and Tab arrive on the composer and any controls between it and
      // the prompt. Preserve only navigation towards this turn's decision.
      if (
        event instanceof KeyboardEvent &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key === 'Tab' || event.key === 'Shift')
      ) {
        const panel = event.target.closest('.d-assistant')
        if (
          prompt
            ? own(prompt)
            : panel && Array.from(panel.querySelectorAll('[data-aibo-consent]')).some(own)
        )
          return
      }
    }
    if (current.current) cancelTab(current.current)
    stop()
    current.current = undefined
  }
  const follows = (id: string) => !document.hidden && current.current === id
  function lead(id: string) {
    interrupt()
    current.current = document.hidden ? undefined : id
    underWay.current = hands.composing()
  }
  useEffect(() => {
    // Observe scroll gestures, not scroll events caused by revealing a card,
    // focusing a heading or appending a line to the conversation.
    // Letters can come without a key, and an editor that writes by itself lets no `input` follow.
    const events = [
      'pointerdown',
      'keydown',
      'beforeinput',
      'input',
      'wheel',
      'touchmove',
      'aibo:touched',
      'visibilitychange'
    ] as const
    // Pasting can begin with input alone. Let React commit the new controlled
    // value before interrupting a reveal, which can synchronously re-render
    // the workspace and restore the old draft during capture.
    for (const name of events)
      document.addEventListener(name, interrupt, { capture: name !== 'input', passive: true })
    window.addEventListener('pagehide', interrupt)
    return () => {
      interrupt()
      for (const name of events) document.removeEventListener(name, interrupt, name !== 'input')
      window.removeEventListener('pagehide', interrupt)
    }
  }, [])
  function move(id: string, turn: Turn, target: Destination, open: () => void) {
    const there = !!turn.moved && same(turn.moved, target)
    if (there && active.current) return
    turn.moved = target
    stop()
    if (!there) open()
    active.current = highlight('kind' in target ? target : undefined)
    // A letter or a drag can last longer than the answer. Nothing is left to mark then.
    if (!turns.current.has(id)) stop(true)
  }
  return {
    follows,
    /** The request that may still move the screen. */
    leading: () => current.current,
    /** Without the lead it changes nothing on screen, and only its answer is announced. */
    begin(id: string, leads = true, off = hands.off()) {
      if (leads) lead(id)
      if (turns.current.size >= 150) turns.current.delete(turns.current.keys().next().value!)
      turns.current.set(id, { off })
    },
    /** `made` is what Aibo made of its own work, not what the person asked to see. What they had
     * asked to see as soon as it is there comes with a request that has no lead. It takes it once,
     * from nobody who is at something and from no other request. What has a line of its own `beside`
     * Aibo, which goes with it, needs none in the answer. */
    progress(
      id: string,
      target: Destination,
      open: () => void,
      { made, awaited, beside }: { made?: boolean; awaited?: boolean; beside?: boolean } = {}
    ) {
      const turn = turns.current.get(id)
      if (!turn) return
      if (!beside) turn.shown = target
      const off = turn.off && hands.off()
      if (awaited && off && !turns.current.has(current.current ?? '')) lead(id)
      if (!follows(id) || (made && !off)) return
      turn.next = target
      if (!hands.held()) return move(id, turn, target, open)
      hands.whenFree(() => {
        if (follows(id) && turn.next === target) move(id, turn, target, open)
      })
    },
    /** The work is over. What points at its last place fades by itself, also when the place is
     * still loading. */
    release(id: string) {
      if (current.current === id) stop(true)
    },
    /** What an answer leads to. What the person asked to see and did not, because they had gone on
     * to something else by then, is part of it. */
    withMissed(id: string, links: Lead[] = []) {
      const { shown, moved } = turns.current.get(id) ?? {}
      const missed = shown && 'kind' in shown && !(moved && same(moved, shown)) && shown
      return missed && !links.some((link) => leadsTo(link, missed)) ? [missed, ...links] : links
    },
    /** The answer to something that was asked here, once, with what it showed last. */
    answered(id: string) {
      const turn = turns.current.get(id)
      turns.current.delete(id)
      return turn
    }
  }
}

export type ReportTarget = Extract<AssistantLink, { kind: 'report' }>
export function guideTo(target: Element) {
  if (!target.getClientRects().length) return
  const r = target.getBoundingClientRect()
  window.dispatchEvent(
    new CustomEvent('aibo:look', {
      detail: { x: r.left + r.width / 2, y: r.top + Math.min(64, r.height / 2) }
    })
  )
  target.setAttribute('data-aibo-guide', '')
  window.setTimeout(() => target.removeAttribute('data-aibo-guide'), 2500)
}

// The route effect owns this wait. A slow lookup can outlive the stream,
// but navigation, user input and explicit release supersede the reveal.
export function whenVisible(
  find: () => HTMLElement | null | undefined,
  callback: (el: HTMLElement) => void
) {
  let ended = false
  const observer = new MutationObserver(check)
  window.addEventListener('aibo:cancel-guide', stop)
  function stop() {
    ended = true
    observer.disconnect()
    window.removeEventListener('aibo:cancel-guide', stop)
  }
  function check() {
    if (ended) return
    const item = find()
    if (!item || !item.getClientRects().length) return
    stop()
    callback(item)
  }
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'hidden',
      'aria-selected',
      'aria-current',
      'data-report',
      'data-aibo-issue',
      'data-aibo-room'
    ]
  })
  check()
  return stop
}

export function useGaze() {
  const [look, set] = useState<{ x: number; y: number }>()
  useEffect(() => {
    let t: number | undefined
    let held = false
    const away = () => {
      held = false
      window.clearTimeout(t)
      set(undefined)
    }
    function guide(event: Event) {
      const rect = document.querySelector('.d-assistant .d-portrait')?.getBoundingClientRect()
      if (!rect) return
      const point = (event as CustomEvent).detail
      if (held && !point.held) return
      held = !!point.held
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return
      const axis = (distance: number, span: number) =>
        Math.min(1, Math.max(-1, distance / Math.max(60, span)))
      set({
        x: axis(point.x - rect.left - rect.width / 2, rect.width * 1.5),
        y: axis(point.y - rect.top - rect.height / 2, innerHeight / 2)
      })
      window.clearTimeout(t)
      if (!held) t = window.setTimeout(() => set(undefined), 2450)
    }
    window.addEventListener('aibo:look-away', away)
    window.addEventListener('aibo:look', guide)
    return () => {
      clearTimeout(t)
      window.removeEventListener('aibo:look-away', away)
      window.removeEventListener('aibo:look', guide)
    }
  }, [])
  return look
}

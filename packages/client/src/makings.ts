import { AssistantLink, Id } from '@aibo/protocol'
import type { HandNow } from './hand-sight.tsx'
import type { Region } from './transport.ts'
import { frame, type InstructionProgress } from './instruction-stream.ts'

type Ask = Extract<InstructionProgress, { type: 'ask' }>
const kinds = ['document', 'view', 'issues', 'research', 'code', 'other'] as const
const states = ['waiting', 'working', 'done', 'failed', 'stopped'] as const
const one = <T extends string>(all: readonly T[], value: unknown) => {
  const found = all.find((one) => one === value)
  if (!found) throw Error('invalid_making')
  return found
}

/** Something Aibo makes beside the talk, as everybody sees it who has the project open. */
export type Making = {
  id: string
  title: string
  kind: (typeof kinds)[number]
  /** `waiting`: enough is being made already, and it comes next. */
  state: (typeof states)[number]
  since: string
  /** The request that had the last word on it. */
  turn: string
  /** That request came from this device. */
  mine: boolean
  /** Where it will lie on the canvas, if it has a place there. */
  place?: Region
  /** The card that is there: what was made, or what is being changed. */
  card?: string
  doing?: string
  links?: AssistantLink[]
  /** It has something to say that the person has not heard yet. */
  news?: true
  /** What it is going to be, as far as that is drawn, and what is written of the real one. */
  sketch: string
  text: string
  /** What it needs to know from the person, and what it has in hand. */
  asks: Ask[]
  hand?: HandNow
}
/** It is being made, or it will be. */
export const underWay = ({ state }: Pick<Making, 'state'>) => state === 'working' || state === 'waiting'

/** Reads what Core says of it. What was written, asked and taken in hand before stays. */
function read(raw: Record<string, unknown>, before?: Making): Making {
  const { id, title, kind, state, since, turn, mine, place, card, doing, links, news } = raw
  const region = place as Region | undefined
  if (region && !(['x', 'y', 'width', 'height'] as const).every((k) => Number.isFinite(region[k])))
    throw Error('invalid_making')
  // What lies there comes a moment after the word that it does. Until then its place is known.
  const at = region ?? (card ? before?.place : undefined)
  const going = underWay({ state: state as Making['state'] })
  return {
    id: Id.parse(id),
    title: String(title).slice(0, 200),
    kind: one(kinds, kind),
    state: one(states, state),
    since: String(since),
    turn: Id.parse(turn),
    mine: mine === true,
    ...(at && { place: { x: at.x, y: at.y, width: at.width, height: at.height } }),
    ...(card !== undefined && { card: Id.parse(card) }),
    ...(doing !== undefined && { doing: String(doing).slice(0, 200) }),
    ...(Array.isArray(links) && { links: links.map((link) => AssistantLink.parse(link)) }),
    ...(news === true && { news }),
    sketch: before?.sketch ?? '',
    text: before?.text ?? '',
    asks: (going && before?.asks) || [],
    ...(going && before?.hand && { hand: before.hand })
  }
}

/** Puts together what is heard of the things Aibo makes in one conversation. */
export class Makings {
  #all = new Map<string, Making>()
  /** What was told since the line is up. Of everything else nobody knows any more how it went on. */
  #told = new Set<string>()
  #list: readonly Making[] = []
  #listeners = new Set<() => void>()
  #soon: ReturnType<typeof setTimeout> | undefined

  list = () => this.#list
  watch = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
  #show = () => {
    clearTimeout(this.#soon)
    this.#soon = undefined
    this.#list = [...this.#all.values()]
    for (const listener of this.#listeners) listener()
  }
  #put(next: Making, soon = false) {
    this.#all.set(next.id, next)
    if (!soon) this.#show()
    // Letters come by the dozen a second. Nobody reads that fast.
    else this.#soon ??= setTimeout(this.#show, 80)
  }

  /** Says what it was about, if it was about one of these: which one, and what is left to do for the
   * app, such as a request to read something. */
  hear(raw: unknown): { id: string; event?: InstructionProgress } | undefined {
    const said = raw as Record<string, unknown>
    if (said.type === 'making') {
      const making = said.making as Record<string, unknown>
      const next = read(making, this.#all.get(String(making.id)))
      // What it asks and holds is told again after the line was down, as far as that still stands.
      if (!this.#told.has(next.id)) Object.assign(next, { asks: [], hand: undefined })
      this.#told.add(next.id)
      // It is over, and the person knows how it went. What was made lies in its place.
      if (!underWay(next) && !next.news) this.forget(next.id)
      else this.#put(next)
      return { id: next.id }
    }
    if (said.type === 'laid') {
      const { from, text } = said
      const what = said.sketch === true ? 'sketch' : 'text'
      const making = this.#all.get(String(said.id))
      // Until there is something of the new one, the one before stays.
      if (making && typeof text === 'string' && text)
        this.#put({ ...making, [what]: making[what].slice(0, Number(from)) + text }, true)
      return { id: String(said.id) }
    }
    if (said.making === undefined) return
    const id = String(said.making)
    const event = frame(raw)
    const making = this.#all.get(id)
    if (making && event.type === 'ask')
      this.#put({ ...making, asks: [...making.asks.filter((ask) => ask.id !== event.id), event] })
    else if (making && event.type === 'answered') this.settle(event.id)
    else if (making && event.type === 'hand') {
      const { hand: _, ...rest } = making
      this.#put(event.on ? { ...rest, hand: { title: event.title, tabId: event.tabId } } : rest)
    }
    return { id, event }
  }
  /** A question was answered, here or elsewhere. */
  settle(ask: string) {
    for (const making of this.#all.values())
      if (making.asks.some(({ id }) => id === ask))
        this.#put({ ...making, asks: making.asks.filter(({ id }) => id !== ask) })
  }
  /** The line broke, or is back and has told everything that is going on. */
  link(up: boolean) {
    if (!up) return this.#told.clear()
    for (const { id } of this.#list) if (!this.#told.has(id)) this.#all.delete(id)
    this.#show()
  }
  /** The person has seen what became of it, or does not want to see it here any more. */
  forget(id: string) {
    if (this.#all.delete(id)) this.#show()
  }
}

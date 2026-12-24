// What Aibo makes beside the talk, for the canvas where it will lie and for the place where Aibo
// stands. How it is put together is in the client, because the phone shows it as well.
import { useRef, useSyncExternalStore } from 'react'
import { underWay, type Making, type Region } from '@aibo/client'
import { visibleDestination } from './guidance'
import { useHost } from './shared'

/** Everything that is being made in one conversation, or has something to say still. */
export function useMakings(slot: string) {
  const { makings } = useHost()
  const all = makings(slot)
  return useSyncExternalStore(all.watch, all.list)
}

// Whether something is in front of the person changes with every step they scroll. Only who asks for
// it is told, and only when the answer is another one.
type Canvas = { region: Region; card: (id: string) => Region | undefined }
const canvases = new Map<string, Canvas>()
const watching = new Set<() => void>()
/** The canvas of a conversation says which part of it can be seen, or that none can. */
export function shows(slot: string, canvas?: Canvas) {
  if (canvas) canvases.set(slot, canvas)
  else if (!canvases.delete(slot)) return
  for (const look of watching) look()
}
export const inView = (slot: string) => canvases.get(slot)?.region

/** Half of it is enough, and so is whatever fills half of the screen. */
export function inSight(slot: string, { place, card }: Pick<Making, 'place' | 'card'>) {
  const canvas = canvases.get(slot)
  const at = (card && canvas?.card(card)) || place
  if (!canvas || !at) return false
  const { region } = canvas
  const along = (from: 'x' | 'y', size: 'width' | 'height') => {
    const shared =
      Math.min(at[from] + at[size], region[from] + region[size]) - Math.max(at[from], region[from])
    return shared / Math.min(at[size], region[size])
  }
  return along('x', 'width') > 0.5 && along('y', 'height') > 0.5
}
/** The person sees it, on the canvas or as the document they have open. */
const seen = (slot: string, project: string, making: Making) =>
  inSight(slot, making) ||
  (!!making.card &&
    making.kind === 'document' &&
    !!visibleDestination({ kind: 'document', projectId: project, id: making.card, label: making.title }))

/** What is being made where the person can't see it, or is there and was not told yet. */
export function useAside(slot: string, project: string) {
  const all = useMakings(slot)
  const last = useRef<readonly Making[]>([])
  const pick = () => {
    const next = all.filter((making) => (underWay(making) ? !seen(slot, project, making) : making.news))
    const same = next.length === last.current.length && next.every((one, i) => one === last.current[i])
    return same ? last.current : (last.current = next)
  }
  return useSyncExternalStore((look) => {
    watching.add(look)
    return () => {
      watching.delete(look)
    }
  }, pick)
}

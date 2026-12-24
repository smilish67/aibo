// Where Aibo's hand is and what the person has in front of them. The tab it works in carries a mark,
// and while the person is somewhere else, a small picture of it stands beside Aibo.
import { useEffect, useSyncExternalStore } from 'react'
import { HandSight, post, projectPath, type HandNow } from '@aibo/client'
import { tr } from '@aibo/words'
import { scopeKey, scopePath } from './areas'
import { useHost } from './shared'

type Places = { hands: Record<string, HandNow>; front: Record<string, string> }
let places: Places = { hands: {}, front: {} }
const listeners = new Set<() => void>()
function set(next: Partial<Places>) {
  places = { ...places, ...next }
  for (const listener of listeners) listener()
}
const listen = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const usePlaces = () => useSyncExternalStore(listen, () => places)

/** Says what Aibo has in hand in this project and folder. */
export function useHolding(slot: string, hand?: HandNow) {
  useEffect(() => {
    if (!slot || !hand) return
    set({ hands: { ...places.hands, [slot]: hand } })
    return () => {
      const { [slot]: _, ...hands } = places.hands
      set({ hands })
    }
  }, [slot, hand])
}
/** Says which tab the person looks at. */
export function useFront(slot: string, tab: string | undefined) {
  useEffect(() => {
    if (!tab) return
    set({ front: { [slot]: tab } })
    return () => {
      if (places.front[slot] === tab) set({ front: {} })
    }
  }, [slot, tab])
}
export const isFront = (slot: string, tab: string) => places.front[slot] === tab
/** The tab Aibo works in. */
export const useHandTab = (slot: string) => usePlaces().hands[slot]?.tabId

/** Nothing while the person has the page itself in front of them. `front` brings the window of the app
 * there first, for somebody who sees this outside of it. */
export function HandCard({
  workspaceId,
  project,
  area,
  hand,
  front: come
}: {
  workspaceId: string
  project: string
  area: string
  hand: HandNow
  front?: () => void
}) {
  const { client } = useHost()
  const { front } = usePlaces()
  const { tabId, title } = hand
  if (!come && tabId && front[scopeKey(project, area)] === tabId) return null
  const at = (path: string) => scopePath(projectPath(workspaceId, project) + '/companion' + path, area)
  function visit() {
    // A program of the PC has a window of its own.
    if (!tabId) return void client.request(at('/hand'), post({ do: 'show' })).catch(() => {})
    come?.()
    window.dispatchEvent(
      new CustomEvent('aibo:hand-tab', { detail: { projectId: project, areaId: area, tabId } })
    )
  }
  return (
    <button
      className="st-sight"
      title={tabId ? tr('Go to this tab') : tr('See {title}', { title })}
      onClick={visit}
    >
      <HandSight path={at('/sight')} pause={300} zoom={2.1} />
    </button>
  )
}

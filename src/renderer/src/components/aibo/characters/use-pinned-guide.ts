import { useCallback, useRef } from 'react'
import { EDITOR_REVEAL_FLASH_MS } from '@/components/tab-group/editor-reveal/editor-reveal-flash'
import type { WorkspaceLink } from '../area-catalog'
import { useNavigation, workspaceArea } from '../area-navigation'
import { useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import type { Dispatch } from '../sessions/delegation'
import type { OnChatFlash } from '../sessions/flash-opened-chat'
import { observeDispatchMarker, useDispatchTabFlash } from '../tabs/DispatchTabFlash'
import { guideCompanion } from './companion-travel'

export function usePinnedGuide(area: Area, person: Colleague) {
  const host = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  const bindHost = useCallback((node: HTMLDivElement | null) => {
    cancel.current?.()
    host.current = node
  }, [])

  function guide(workspace: WorkspaceLink, row: Dispatch): OnChatFlash | undefined {
    const model = area.files.find((f) => f.id === person.character?.modelId)
    if (!host.current || !model || !row.directLabel || area.guideMotion === false) {
      return
    }
    const node = host.current
    const { id: modelId } = model
    return (flash) => {
      function current() {
        const { selected, dialog } = useNavigation.getState()
        const pinned = workspaceArea(
          useAreas.getState().areas,
          workspace,
          undefined,
          selected[workspace.key]
        )
        return (
          !dialog &&
          host.current === node &&
          node.isConnected &&
          node.ownerDocument === document &&
          pinned?.id === area.id &&
          pinned.guideMotion !== false &&
          pinned.companionId === person.id &&
          pinned.people.includes(person) &&
          pinned.files.find((f) => f.id === modelId) === model &&
          pinned.dispatches.find((d) => d.personId === person.id) === row
        )
      }
      if (
        !current() ||
        typeof requestAnimationFrame !== 'function' ||
        typeof cancelAnimationFrame !== 'function'
      ) {
        return
      }

      const expires = performance.now() + EDITOR_REVEAL_FLASH_MS
      let target: HTMLSpanElement | undefined
      let mounted = false
      let frame: number | undefined
      let restore: (() => void) | undefined

      function stop() {
        if (cancel.current !== stop) {
          return
        }
        cancel.current = undefined
        stopAreas()
        stopNavigation()
        detach()
        if (frame !== undefined) {
          cancelAnimationFrame(frame)
        }
        try {
          restore?.()
        } catch {
          // A detached popover must not interrupt the next chat activation.
        }
      }

      function mount(marker: HTMLSpanElement) {
        if (mounted || (target && target !== marker)) {
          stop()
          return
        }
        target = marker
        mounted = true
        // React may detach and reattach the same ref before the first paint.
        if (frame === undefined) {
          frame = requestAnimationFrame(() => {
            frame = undefined
            const duration = Math.min(1_100, Math.floor(expires - performance.now()))
            if (
              !mounted ||
              cancel.current !== stop ||
              !marker.isConnected ||
              marker.ownerDocument !== document ||
              useDispatchTabFlash.getState() !== flash ||
              !current() ||
              duration < 800
            ) {
              stop()
              return
            }
            try {
              restore = guideCompanion(node, marker, duration)
              // Opening a popover can trigger synchronous navigation before its cleanup is returned.
              if (cancel.current !== stop) {
                restore()
              }
            } catch {
              stop()
            }
          })
        }
        return () => {
          mounted = false
          if (frame === undefined) {
            stop()
          }
        }
      }

      const stopAreas = useAreas.subscribe(() => {
        if (!current()) {
          stop()
        }
      })
      const stopNavigation = useNavigation.subscribe(stop)
      const detach = observeDispatchMarker(flash, mount)
      cancel.current = stop
      return stop
    }
  }
  return { bindHost, guide }
}

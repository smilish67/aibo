import { useCallback } from 'react'
import { create } from 'zustand'

type Target = { worktreeId: string; groupId: string; tabId: string; sessionId: string }

export type DispatchFlash = Target & { key: number }
export const useDispatchTabFlash = create<DispatchFlash | null>(() => null)

type Mount = (marker: HTMLSpanElement) => (() => void) | undefined
// Keep DOM references out of the store. Reopening even the same tab creates a new flash.
const mounts = new WeakMap<DispatchFlash, Mount>()

export function observeDispatchMarker(flash: DispatchFlash, mount: Mount) {
  mounts.set(flash, mount)
  return () => {
    mounts.delete(flash)
  }
}

// Only selected chat pills subscribe, including when a workspace's strip mounts after activation.
export function DispatchTabFlash({ worktreeId, groupId, tabId, sessionId }: Target) {
  const flash = useDispatchTabFlash((flash) =>
    flash?.worktreeId === worktreeId &&
    flash.groupId === groupId &&
    flash.tabId === tabId &&
    flash.sessionId === sessionId
      ? flash
      : null
  )
  const bindMarker = useCallback(
    (marker: HTMLSpanElement | null) => {
      if (
        marker &&
        flash &&
        marker.ownerDocument === document &&
        useDispatchTabFlash.getState() === flash
      ) {
        return mounts.get(flash)?.(marker)
      }
      return undefined
    },
    [flash]
  )
  return flash === null ? null : (
    <span
      key={flash.key}
      ref={bindMarker}
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[calc(var(--radius-md)-1px)] border-2 border-(--terminal-pane-locate)/75 motion-safe:animate-[editor-reveal-flash_1.2s_ease-out_forwards] forced-colors:border-[Highlight]"
    />
  )
}

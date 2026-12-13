import { create } from 'zustand'

type Target = { worktreeId: string; groupId: string; tabId: string; sessionId: string }

export const useDispatchTabFlash = create<(Target & { key: number }) | null>(() => null)

// Only selected chat pills subscribe, including when a workspace's strip mounts after activation.
export function DispatchTabFlash({ worktreeId, groupId, tabId, sessionId }: Target) {
  const key = useDispatchTabFlash((flash) =>
    flash?.worktreeId === worktreeId &&
    flash.groupId === groupId &&
    flash.tabId === tabId &&
    flash.sessionId === sessionId
      ? flash.key
      : null
  )
  return key === null ? null : (
    <span
      key={key}
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[calc(var(--radius-md)-1px)] border-2 border-(--terminal-pane-locate)/75 motion-safe:animate-[editor-reveal-flash_1.2s_ease-out_forwards] forced-colors:border-[Highlight]"
    />
  )
}

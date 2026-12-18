import type { AppManifest } from '@aibo/protocol'
import { useHost, useResource } from './shared'

export function useCatalog(enabled: boolean, projectId: string) {
  const { root } = useHost()
  return useResource<AppManifest[]>(
    enabled ? root + '/apps/catalog?projectId=' + encodeURIComponent(projectId) : undefined,
    ['aibo:insert_card', 'board:changed']
  )
}

// Compare JSON against the trusted shape without relying on object key order.
// Core repeats the check against the stored card at promotion time.
export function matchesManifest(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false
  return (
    Array.isArray(expected) === Array.isArray(actual) &&
    Object.keys(expected).length === Object.keys(actual).length &&
    Object.entries(expected).every(([key, value]) =>
      matchesManifest(value, (actual as Record<string, unknown>)[key])
    )
  )
}

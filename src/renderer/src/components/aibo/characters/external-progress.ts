import { create } from 'zustand'
import type { BrainEntry } from '../../../../../shared/aibo/brain-actions'
import { newId } from '../records/model'
import { askExternal, type ExternalTarget } from './external-request'

const pending = create<Map<string, AbortController>>(() => new Map())

function address({ profileId, area, person }: ExternalTarget) {
  return JSON.stringify([profileId, area.id, person.id])
}

export function useExternalProgress(target: ExternalTarget) {
  const key = address(target)
  return pending((state) => state.get(key))
}

// A request outlives its editor. Revocation, an identity change or explicit stop cancels it.
export async function startExternal(target: ExternalTarget, entry: BrainEntry, input: string) {
  const key = address(target)
  if (pending.getState().has(key)) {
    return 'busy'
  }
  const stop = new AbortController()
  pending.setState((state) => new Map(state).set(key, stop), true)
  try {
    return await askExternal(target, entry, input, newId(), stop)
  } finally {
    const next = new Map(pending.getState())
    next.delete(key)
    pending.setState(next, true)
  }
}

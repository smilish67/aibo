import { create } from 'zustand'
import type { BrainEntry } from '../../../../../shared/aibo/brain-actions'
import { newId } from '../records/model'
import { askExternal, type ExternalTarget, type AskOutcome } from './external-request'

export type Interrupted = {
  input: string
  requestId: string
  program: string
  status: Exclude<AskOutcome, 'saved'>
}
type Progress =
  | { running: AbortController; interrupted?: never }
  | { running?: never; interrupted: Interrupted }
const pending = create<Map<string, Progress>>(() => new Map())

function address({ profileId, area, person }: ExternalTarget) {
  return JSON.stringify([profileId, area.id, person.id])
}

export function useExternalProgress(target: ExternalTarget) {
  const key = address(target)
  return pending((state) => state.get(key))
}

export function acknowledge(target: ExternalTarget, item: Interrupted) {
  const key = address(target)
  const next = new Map(pending.getState())
  if (next.get(key)?.interrupted !== item) {
    return false
  }
  next.delete(key)
  pending.setState(next, true)
  return true
}

// A request outlives its editor. Revocation, an identity change or explicit stop cancels it.
export async function startExternal(target: ExternalTarget, entry: BrainEntry, input: string) {
  const key = address(target)
  if (pending.getState().has(key)) {
    return 'busy'
  }
  const stop = new AbortController()
  const requestId = newId()
  pending.setState((state) => new Map(state).set(key, { running: stop }), true)
  let result: AskOutcome
  try {
    result = await askExternal(target, entry, input, requestId, stop)
  } catch {
    result = 'uncertain'
  }
  const next = new Map(pending.getState())
  if (result === 'saved') {
    next.delete(key)
  } else {
    next.set(key, { interrupted: { requestId, input, status: result, program: entry.name } })
  }
  pending.setState(next, true)
  return result
}

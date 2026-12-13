import { useRef, useState } from 'react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { useAppStore } from '@/store'
import type { BrainRequest, BrainResult } from '../../../../../shared/aibo/brain-actions'

export type Status = BrainResult['status'] | 'list-unavailable'
const success = {
  inspect: 'ok',
  discover: 'ok',
  register: 'registered',
  review: 'registered',
  revoke: 'revoked'
} as const
type SettingsRequest = BrainRequest & { action: keyof typeof success }

export function useBrainRegistration(profileId: string) {
  const busy = useRef(false)
  const [entries, setEntries] = useState<BrainResult['entries']>()
  const [proposals, setProposals] = useState<BrainResult['proposals']>()
  const [stale, setStale] = useState<string>()
  const [status, setStatus] = useState<Status>()
  const [pending, setPending] = useState<SettingsRequest['action']>()
  const showPending = useDeferredPending(!!pending)

  function current() {
    const state = useAppStore.getState()
    return !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
  }

  async function run(request: SettingsRequest) {
    const bridge = window.aiboWorkspace
    if (busy.current || !current() || !bridge?.brains) {
      return
    }
    const loading = request.action === 'discover'
    if (!loading && !entries) {
      return
    }
    busy.current = true
    setPending(request.action)
    setStatus(undefined)
    if (loading) {
      setProposals(undefined)
      setStale(undefined)
      setEntries(undefined)
    }
    // Invoke while the native click is still active. The response never contains a path.
    const result: BrainResult = await bridge
      .brains(request)
      .catch(() => ({ status: 'unavailable' as const }))
    busy.current = false
    setPending(undefined)
    if (!current()) {
      return
    }
    const { status: resultStatus, entries: list } = result
    if (resultStatus === 'stale-proposal' && request.action === 'review') {
      setStale(proposals?.items.find((row) => row.digest === request.digest)?.id)
      return
    }
    if (resultStatus === success[request.action] && Array.isArray(list)) {
      if (loading) {
        setProposals(result.proposals)
      }
      setEntries(list)
      setStatus(resultStatus)
      return
    }
    if (
      !loading &&
      (resultStatus === 'cancelled' ||
        resultStatus === 'invalid-proposal' ||
        resultStatus === 'invalid-binary' ||
        resultStatus === 'probe-failed')
    ) {
      setStatus(resultStatus)
      return
    }
    setEntries(undefined)
    const failure = loading ? 'list-unavailable' : 'unavailable'
    setStatus(resultStatus === 'background' || resultStatus === 'busy' ? resultStatus : failure)
  }

  const refresh = () => void run({ profileId, action: 'discover' })
  return { entries, status, pending, showPending, proposals, stale, run, refresh }
}

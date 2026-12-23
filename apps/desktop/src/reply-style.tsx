import { useEffect, useState } from 'react'
import { post, projectPath } from '@aibo/client'
import { tr } from '@aibo/words'
import { useEvents, useHost } from './shared'

const labels = { concise: tr('briefly'), detailed: tr('in detail'), default: tr('as usual') }
type Style = keyof typeof labels
type Preference = { current: Style; pending?: Style; revision: string }

/** A new way of answering is Aibo's suggestion and the person's decision. */
export function StyleProposal() {
  const { client, workspace, projectId, root, deviceId, writable, notify } = useHost()
  const path = (projectId ? projectPath(workspace.id, projectId) : root) + '/reply-style'
  const [found, set] = useState<{ path: string; data: Preference }>()
  const [version, bump] = useState(0)
  const [busy, mark] = useState(false)
  useEvents((e) => {
    if (e.type === 'ws:ready' || (e.type === 'aibo:reply' && e.projectId === projectId))
      bump((v) => v + 1)
  })
  useEffect(() => {
    if (!writable || busy) return
    const controller = new AbortController()
    client
      .request<Preference>(path, {
        headers: { 'X-Aibo-Device': deviceId },
        signal: controller.signal
      })
      .then(
        (data) => !controller.signal.aborted && set({ path, data }),
        () => {}
      )
    return () => controller.abort()
  }, [client, deviceId, path, version, busy, writable])
  const pending = found?.path === path ? found.data.pending : undefined
  if (!pending) return null
  async function choose(decision: 'accept' | 'decline') {
    mark(true)
    try {
      await client.request(path, {
        ...post({ decision, revision: found!.data.revision }),
        headers: { 'X-Aibo-Device': deviceId }
      })
    } catch {
      notify(tr("Couldn't save it. Please choose again."))
    } finally {
      mark(false)
    }
  }
  return (
    <div className="st-ask" role="group" aria-label={tr('How it answers')} aria-busy={busy}>
      <b>{tr('Answer {labels} from now on?', { labels: labels[pending] })}</b>
      <div>
        <button disabled={busy} onClick={() => void choose('accept')}>
          {tr('Yes')}
        </button>
        <button disabled={busy} onClick={() => void choose('decline')}>
          {tr('No')}
        </button>
      </div>
    </div>
  )
}

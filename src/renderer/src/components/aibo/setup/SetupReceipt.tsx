import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useCatalog } from '../area-catalog'
import { useAreas, type Area } from '../area-store'
import { useStatusLabel, visitChat } from '../guide/GuideHistory'
import { matchesDispatch, type Dispatch } from '../sessions/delegation'
import { dispatchStatus, latestInChat } from '../sessions/open-dispatch'
import { teamChatTab, teamWorkspace } from '../sessions/team-routing'
import { readDelegatedReply } from '../sessions/delegated-reply'
import { parseSuggestion, type Suggestion } from './proposal'

type Props = {
  available: boolean
  area: Area
  row: Dispatch
  onReview: (draft: Suggestion) => void
}

export function SetupReceipt({ available, area, row, onReview }: Props) {
  const t = useTranslate()
  const labels = useStatusLabel()
  const { links } = useCatalog()
  const areas = useAreas((s) => s.areas)
  const profile = useAreas((s) => s.profileId)
  const status = useAppStore((s) => dispatchStatus(s, links, areas, area, row))
  const unavailable = status === 'closed' || status === 'stale'
  const [reading, setReading] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  function source() {
    const app = useAppStore.getState()
    const store = useAreas.getState()
    const current = store.areas.find((a) => a.id === area.id)
    if (
      !profile ||
      store.profileId !== profile ||
      app.activeOrcaProfileId !== profile ||
      app.orcaProfileSwitching ||
      current?.binding !== area.binding ||
      current.instance !== area.instance ||
      current.projectId !== area.projectId ||
      !row.clientMessageId ||
      !latestInChat(current, row) ||
      current.dispatches.find((d) => d.setup) !== row
    ) {
      return
    }
    const workspace = teamWorkspace(app, current)
    const tab = workspace && teamChatTab(app, workspace, current, store.areas, row.tabId)
    return matchesDispatch(row, tab) ? tab : undefined
  }

  async function read() {
    if (active.current) {
      return
    }
    const signal = new AbortController()
    active.current = signal
    setReading(true)
    setFailed(false)
    try {
      const tab = source()
      if (tab) {
        const text = await readDelegatedReply(tab, row.token, signal.signal, row.clientMessageId)
        const draft = parseSuggestion(text)
        if (draft && !signal.signal.aborted && source()) {
          onReview(draft)
        } else {
          setFailed(true)
        }
      } else {
        setFailed(true)
      }
    } catch {
      if (!signal.signal.aborted) {
        setFailed(true)
      }
    }
    active.current = null
    setReading(false)
  }
  return (
    <section className="space-y-2 py-4 border-t">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="mr-auto text-xs font-medium">
          {t('aibo.setup_request', 'Setup request')} · {row.sender} · {labels[status]}
        </span>
        {profile && !unavailable && (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() =>
              visitChat(
                { area, row, profile },
                () => {},
                t('aibo.setup_chat_error', 'Check the original chat.')
              )
            }
          >
            {t('aibo.setup_view', 'Open chat')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            !available ||
            !profile ||
            reading ||
            unavailable ||
            status === 'working' ||
            !row.clientMessageId
          }
          onClick={() => void read()}
        >
          {t('aibo.setup_import', 'Review colleague draft')}
        </Button>
      </div>
      {(failed || !row.clientMessageId) && (
        <p className="text-xs text-muted-foreground" role="status">
          {t(
            'aibo.setup_draft_error',
            'Could not verify a completed profile for this request. Check the original response. You can also enter the profile yourself.'
          )}
        </p>
      )}
    </section>
  )
}

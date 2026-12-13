import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, AudioLines, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { useCatalog } from '../area-catalog'
import { useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { readDelegatedReply } from '../sessions/delegated-reply'
import { dispatchStatus } from '../sessions/open-dispatch'
import { guideChat } from '../sessions/guide-routing'
import { receiptStatus, useStatusLabel, visitChat } from '../guide/GuideHistory'
import { useVoice } from './voice'

export function useActivity(area: Area, person: Colleague) {
  const { links } = useCatalog()
  const areas = useAreas((s) => s.areas)
  const row = area.dispatches.find((d) => d.personId === person.id)
  const status = useAppStore((s) => (row ? dispatchStatus(s, links, areas, area, row) : undefined))
  return { row, status } as const
}

type Props = {
  area: Area
  person: Colleague
  onSpeech: (speaking: boolean, intensity: number) => void
}

export function CharacterReply({ area, person, onSpeech }: Props) {
  const t = useTranslate()
  const profile = useAreas((s) => s.profileId)
  const { row, status } = useActivity(area, person)
  const labels = useStatusLabel()
  const [reading, setReading] = useState(false)
  const [reply, setReply] = useState<string>()
  const [failed, setFailed] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const { speak, stop, speaking, intensity, error } = useVoice()
  const voice = person.character?.voice
  const token = row?.token
  useEffect(() => {
    onSpeech(speaking, intensity)
  }, [onSpeech, speaking, intensity])
  useEffect(
    () => () => {
      pending.current?.abort()
      stop()
      onSpeech(false, 0)
    },
    [stop, onSpeech, token]
  )
  if (!row || !status || !profile) {
    return null
  }
  const read = () => {
    if (pending.current || !row.clientMessageId) {
      return
    }
    const transition = new AbortController()
    pending.current = transition
    setReading(true)
    setFailed(false)
    const current = () => {
      const data = useAreas.getState()
      const source = data.areas.find((a) => a.id === area.id)
      if (
        !source ||
        data.profileId !== profile ||
        source.archived ||
        source.binding !== area.binding
      ) {
        return
      }
      return guideChat(useAppStore.getState(), source, data.areas, person, row.token)
    }
    const fetchReply = async () => {
      const target = current()
      if (!target) {
        throw new Error('Missing chat')
      }
      const text = await readDelegatedReply(
        target.tab,
        row.token,
        transition.signal,
        row.clientMessageId
      )
      if (!current()) {
        throw new Error('Chat changed')
      }
      if (!transition.signal.aborted) {
        setReply(text)
      }
    }
    void fetchReply()
      .catch(() => {
        if (!transition.signal.aborted) {
          setFailed(true)
        }
      })
      .finally(() => {
        pending.current = null
        if (!transition.signal.aborted) {
          setReading(false)
        }
      })
  }
  const canRead =
    row.acceptance !== 'rejected' &&
    row.directLabel &&
    row.clientMessageId &&
    (status === 'done' || status === 'open')
  const canOpen = status !== 'closed' && status !== 'stale'
  const check = t(
    'aibo.cast_reply_error',
    'Check the original chat to see whether there is a complete reply for this request.'
  )
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-sm">{t('aibo.cast_last', 'Latest request')}</h3>
        <span className="text-xs text-muted-foreground">{labels[receiptStatus(row, status)]}</span>
      </div>
      <p className="text-sm break-words">{row.directLabel ?? row.origin?.title}</p>
      <div className="flex flex-wrap gap-2">
        {canOpen && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => visitChat({ area, row, profile }, () => {}, check)}
          >
            <ArrowUpRight />
            {t('aibo.guide_visit', 'Open chat')}
          </Button>
        )}
        {canRead && !reply && (
          <Button type="button" size="sm" variant="secondary" disabled={reading} onClick={read}>
            {t('aibo.cast_read', 'Show reply')}
          </Button>
        )}
        {reply && voice?.uri && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => (speaking ? stop() : speak(voice, reply))}
          >
            {speaking ? <Square /> : <AudioLines />}
            {speaking
              ? t('aibo.cast_silence', 'Stop reading')
              : t('aibo.cast_listen', 'Read reply aloud')}
          </Button>
        )}
      </div>
      {failed && (
        <p className="text-xs text-muted-foreground" role="alert">
          {check}
        </p>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      {reply && <p className="whitespace-pre-wrap break-words select-text text-sm">{reply}</p>}
    </div>
  )
}

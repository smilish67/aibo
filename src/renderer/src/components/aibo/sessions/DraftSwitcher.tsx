import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import { changeQueuedDraft, useDraftQueue } from './draft-buffer'

function shortTitle(title: string) {
  const clean = title.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ').trim()
  const characters = Array.from(clean)
  return characters.length > 44 ? `${characters.slice(0, 44).join('')}…` : clean
}

export function DraftSwitcher({ area, disabled }: { area: Area; disabled: boolean }) {
  const t = useTranslate()
  const queue = useDraftQueue(area)
  const [discarding, confirm] = useState<string>()
  if (!queue.length) {
    return null
  }
  return (
    <details className="min-w-0 rounded-md border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">
        {t('aibo.buffer_pending', 'Unsent requests · {{total}}', { total: queue.length })}
      </summary>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {t(
          'aibo.buffer_local',
          'Switching keeps your current text here. Queued requests and your edits are only available in this window until you close or reload it.'
        )}
      </p>
      <ul className="scrollbar-sleek mt-1 max-h-48 divide-y overflow-y-auto">
        {queue.map(({ key, incoming, origin }, index) => {
          const title =
            origin?.kind === 'channels'
              ? shortTitle(origin.title.split(' · ')[0])
              : shortTitle(origin?.title ?? '')
          const kind =
            origin?.kind === 'channels'
              ? t('aibo.buffer_channel', 'Channel')
              : origin
                ? t('aibo.buffer_ticket', 'Ticket')
                : incoming
                  ? t('aibo.buffer_handoff', 'Incoming draft')
                  : t('aibo.buffer_direct', 'Written here')
          return (
            <li key={key} className="flex min-w-0 flex-wrap items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate text-xs">
                {index + 1}. {kind}
                {title && ' · '}
                {title}
              </span>
              {discarding === key ? (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-inset"
                    disabled={disabled}
                    onClick={() => confirm(undefined)}
                  >
                    {t('aibo.buffer_cancel', 'Cancel')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={disabled}
                    onClick={() => {
                      confirm(undefined)
                      changeQueuedDraft(area, key, 'discard')
                    }}
                  >
                    {t('aibo.buffer_confirm', 'Discard permanently')}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => {
                      confirm(undefined)
                      changeQueuedDraft(area, key, 'restore')
                    }}
                  >
                    {t('aibo.buffer_open', 'Resume')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted-destructive"
                    disabled={disabled}
                    onClick={() => confirm(key)}
                  >
                    {t('aibo.buffer_discard', 'Discard')}
                  </Button>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
